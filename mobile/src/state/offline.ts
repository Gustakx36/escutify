import AsyncStorage from '@react-native-async-storage/async-storage';
import {Alert} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

import {authHeaders, streamUrl} from '../api/client';
import type {Track} from '../api/types';
import {network} from './network';
import {createStore, useStore} from './store';
import {toast} from './ui';

/**
 * Músicas baixadas NO CELULAR para ouvir offline (áudio + capa na pasta privada
 * do app). O download usa a mesma rota do stream: se a música ainda não está no
 * servidor, o servidor baixa antes (e ela fica salva lá também).
 */
export interface OfflineItem {
  track: Track;
  file: string;
  cover: string | null;
  size: number;
  downloadedAt: number;
}

const DIR = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/offline`;
const KEY = 'escutify.offline';
const PARALLEL = 2;

const items = createStore<Record<string, OfflineItem>>({});
/** baixando agora: 0..1, ou null enquanto espera/sem tamanho */
const progress = createStore<Record<string, number | null>>({});

const queue: Track[] = [];
const tasks = new Map<string, {cancel: () => void}>();
const cancelled = new Set<string>();
let running = 0;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export async function loadOffline() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      items.set(JSON.parse(raw));
    }
  } catch {
    // índice corrompido: começa vazio (os arquivos órfãos não atrapalham)
  }
}

function persist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    AsyncStorage.setItem(KEY, JSON.stringify(items.get())).catch(() => undefined);
  }, 400);
}

export function getOfflineItem(trackId: string): OfflineItem | undefined {
  return items.get()[trackId];
}

export function useOfflineState(trackId: string): {downloaded: boolean; downloading: boolean; progress: number | null} {
  const downloaded = useStore(items, s => !!s[trackId]);
  const value = useStore(progress, s => (trackId in s ? s[trackId] : undefined));
  return {downloaded, downloading: value !== undefined, progress: value ?? null};
}

/** Capa salva no celular (offline), ou null. */
export function useOfflineCover(trackId: string): string | null {
  const cover = useStore(items, s => s[trackId]?.cover ?? null);
  return cover ? `file://${cover}` : null;
}

/** Quantas destas estão no celular (texto estável: só re-renderiza quando muda). */
export function useOfflineCount(trackIds: string[]): number {
  return useStore(items, s => trackIds.reduce((n, id) => n + (s[id] ? 1 : 0), 0));
}

export function useAnyDownloading(trackIds: string[]): boolean {
  return useStore(progress, s => trackIds.some(id => id in s));
}

export function useOfflineItems(): Record<string, OfflineItem> {
  return useStore(items, s => s);
}

export function offlineBytes(): number {
  return Object.values(items.get()).reduce((sum, item) => sum + item.size, 0);
}

/** Pergunta se pode usar os dados móveis (só libera este download, não muda o ajuste). */
function confirmMobileData(count: number): Promise<boolean> {
  return new Promise(resolve =>
    Alert.alert(
      'Você está nos dados móveis',
      count === 1 ? 'Baixar esta música mesmo assim?' : `Baixar ${count} músicas mesmo assim?`,
      [
        {text: 'Cancelar', style: 'cancel', onPress: () => resolve(false)},
        {text: 'Baixar mesmo assim', onPress: () => resolve(true)},
      ],
      {cancelable: true, onDismiss: () => resolve(false)},
    ),
  );
}

/** Baixa no celular. Devolve quantas entraram na fila. */
export async function downloadToPhone(tracks: Track[], allowMobileData: boolean): Promise<number> {
  const pending = tracks.filter(
    t => t.status !== 'unavailable' && !items.get()[t.id] && !(t.id in progress.get()),
  );
  if (pending.length === 0) {
    return 0;
  }
  if (!network.get().online) {
    toast('Sem internet para baixar agora.', 'error');
    return 0;
  }
  if (network.get().cellular && !allowMobileData && !(await confirmMobileData(pending.length))) {
    return 0;
  }
  progress.set(s => {
    const next = {...s};
    pending.forEach(t => (next[t.id] = null));
    return next;
  });
  queue.push(...pending);
  pump();
  return pending.length;
}

function pump() {
  while (running < PARALLEL && queue.length > 0) {
    const track = queue.shift()!;
    running += 1;
    download(track).finally(() => {
      running -= 1;
      pump();
    });
  }
}

function setProgress(trackId: string, value: number | null) {
  if (trackId in progress.get() && progress.get()[trackId] !== value) {
    progress.set(s => ({...s, [trackId]: value}));
  }
}

function clearProgress(trackId: string) {
  progress.set(s => {
    if (!(trackId in s)) {
      return s;
    }
    const next = {...s};
    delete next[trackId];
    return next;
  });
}

const safeName = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');

async function download(track: Track) {
  if (cancelled.delete(track.id)) {
    clearProgress(track.id);
    return;
  }
  const file = `${DIR}/${safeName(track.id)}.audio`;
  const partial = `${file}.part`;
  try {
    if (!(await ReactNativeBlobUtil.fs.isDir(DIR))) {
      await ReactNativeBlobUtil.fs.mkdir(DIR);
    }
    const task = ReactNativeBlobUtil.config({path: partial, timeout: 180000}).fetch(
      'GET',
      streamUrl(track.id),
      authHeaders(),
    );
    tasks.set(track.id, task);
    task.progress({interval: 300}, (received, total) =>
      setProgress(track.id, total > 0 ? Math.min(1, received / total) : null),
    );
    const response = await task;
    const status = response.info().status;
    if (status < 200 || status >= 300) {
      throw new Error(`HTTP ${status}`);
    }
    if (await ReactNativeBlobUtil.fs.exists(file)) {
      await ReactNativeBlobUtil.fs.unlink(file);
    }
    await ReactNativeBlobUtil.fs.mv(partial, file);
    const stat = await ReactNativeBlobUtil.fs.stat(file);
    const cover = await saveCover(track);
    items.set(s => ({
      ...s,
      [track.id]: {track, file, cover, size: Number(stat.size), downloadedAt: Date.now()},
    }));
    persist();
  } catch (err: any) {
    ReactNativeBlobUtil.fs.unlink(partial).catch(() => undefined);
    if (!cancelled.delete(track.id)) {
      toast(`Não baixou “${track.title}” no celular.`, 'error');
    }
  } finally {
    tasks.delete(track.id);
    clearProgress(track.id);
  }
}

/** A capa vai junto: offline a música continua com imagem. */
async function saveCover(track: Track): Promise<string | null> {
  const url = track.image_large ?? track.image ?? track.image_small;
  if (!url) {
    return null;
  }
  const path = `${DIR}/${safeName(track.id)}.cover`;
  try {
    const response = await ReactNativeBlobUtil.config({path, timeout: 30000}).fetch('GET', url);
    return response.info().status === 200 ? path : null;
  } catch {
    return null;
  }
}

/** Remove do celular (cancela se ainda estiver baixando). */
export async function removeFromPhone(trackIds: string[]) {
  for (const id of trackIds) {
    const queued = queue.findIndex(t => t.id === id);
    if (queued >= 0) {
      queue.splice(queued, 1);
      clearProgress(id);
    }
    const task = tasks.get(id);
    if (task) {
      cancelled.add(id);
      task.cancel();
    }
  }
  const current = items.get();
  const removed = trackIds.filter(id => current[id]);
  await Promise.all(
    removed.flatMap(id => [current[id].file, current[id].cover].filter((p): p is string => !!p))
      .map(path => ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined)),
  );
  if (removed.length) {
    items.set(s => {
      const next = {...s};
      removed.forEach(id => delete next[id]);
      return next;
    });
    persist();
  }
}
