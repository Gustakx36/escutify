import {AppState} from 'react-native';
import {useMemo} from 'react';

import {api} from '../api/client';
import type {Playlist, Track, TrackStatus} from '../api/types';
import {createStore, useStore} from './store';

/**
 * Tempo real, por partícula: cada faixa e cada playlist têm a própria entrada.
 * Um componente lê só a entrada dele (useLive / usePlaylistLive), então quando
 * uma música termina de baixar só aquela linha e o contador da playlist mudam.
 *
 * A sincronização é um único GET /api/live: a cada 1,5 s com download rolando,
 * a cada 5 s parado, pausado com o app em segundo plano.
 */
export interface Live {
  status: TrackStatus;
  progress: number | null;
  liked: boolean;
}

export interface PlaylistLive {
  cached: number;
  queued: number;
  /** você tocou em "parar": ao sair da fila não mostra ✓ de concluído */
  stopped?: boolean;
}

const tracks = createStore<Record<string, Partial<Live>>>({});
const playlists = createStore<Record<string, PlaylistLive>>({});

function sameTrack(a: Partial<Live> | undefined, b: Partial<Live>): boolean {
  return !!a && a.status === b.status && a.progress === b.progress && a.liked === b.liked;
}

/** Aplica só o que mudou (o resto mantém a mesma referência e não re-renderiza). */
function applyTracks(updates: Array<[string, Partial<Live>]>, onlyMissing = false) {
  tracks.set(state => {
    let next: Record<string, Partial<Live>> | null = null;
    for (const [id, value] of updates) {
      const current = state[id];
      if (onlyMissing && current) {
        continue;
      }
      const merged = {...current, ...value};
      if (sameTrack(current, merged)) {
        continue;
      }
      next = next ?? {...state};
      next[id] = merged;
    }
    return next ?? state;
  });
}

/**
 * Dados vindos de uma tela (playlist, busca…). Por padrão só preenche o que o app
 * ainda não sabe — o tempo real é mais novo que um cache de tela.
 */
export function seedTracks(list: Track[], options: {override?: boolean} = {}) {
  if (options.override) {
    applyTracks(list.map(t => [t.id, {status: t.status, progress: t.progress, liked: t.liked}]));
    return;
  }
  applyTracks(
    list.filter(t => t.status !== 'cached').map(t => [t.id, {status: t.status, progress: t.progress, liked: t.liked}]),
    true,
  );
  // "salva no servidor" vinda do servidor sempre vale: corrige um status velho do app
  // (ex.: versão trocada que ficou salva sem o app ver o aviso do tempo real)
  applyTracks(list.filter(t => t.status === 'cached').map(t => [t.id, {status: 'cached', progress: 1}]));
}

export function useLive(track: Track): Live {
  const entry = useStore(tracks, state => state[track.id]);
  return useMemo(
    () => ({
      status: entry?.status ?? track.status,
      progress: entry?.progress !== undefined ? entry.progress : track.progress,
      liked: entry?.liked ?? track.liked,
    }),
    [entry, track.status, track.progress, track.liked],
  );
}

/**
 * Ids das faixas cujo status (ao vivo) passa no filtro, como texto: a tela só
 * re-renderiza quando o conjunto muda, não a cada progresso de download.
 */
export function useFilteredIds(list: Track[], keep: (status: TrackStatus) => boolean): string {
  return useStore(tracks, state =>
    list
      .filter(t => keep(state[t.id]?.status ?? t.status))
      .map(t => t.id)
      .join(','),
  );
}

export function getLive(trackId: string): Partial<Live> | undefined {
  return tracks.get()[trackId];
}

export async function setLiked(track: Track, liked: boolean) {
  const previous = tracks.get()[track.id];
  applyTracks([[track.id, {liked}]]);
  try {
    await api.like(track.id, liked);
  } catch (err) {
    applyTracks([[track.id, {liked: previous?.liked ?? track.liked}]]);
    throw err;
  }
}

export function seedPlaylists(list: Playlist[]) {
  playlists.set(state => {
    let next: Record<string, PlaylistLive> | null = null;
    for (const p of list) {
      if (!state[p.id]) {
        next = next ?? {...state};
        next[p.id] = {cached: p.cached_count, queued: 0};
      }
    }
    return next ?? state;
  });
}

const IDLE: PlaylistLive = {cached: 0, queued: 0};

export function usePlaylistLive(playlist: Pick<Playlist, 'id' | 'cached_count'>): PlaylistLive {
  const entry = useStore(playlists, state => state[playlist.id]);
  return entry ?? (playlist.cached_count ? {cached: playlist.cached_count, queued: 0} : IDLE);
}

/** Você parou o "salvar tudo": a fila some sem o ✓ de concluído. */
export function markStopped(playlistId: string) {
  playlists.set(state => ({...state, [playlistId]: {...(state[playlistId] ?? IDLE), queued: 0, stopped: true}}));
}

// ── sincronização ───────────────────────────────────────────────────────────

let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let since = 0;
let lastActive = new Set<string>();

export function startLiveSync() {
  if (!running) {
    running = true;
    tick();
  }
}

export function stopLiveSync() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** Algo acabou de começar (play, "salvar tudo"): consulta já, sem esperar o ciclo. */
export function nudgeLive() {
  if (running) {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(tick, 300);
  }
}

async function tick() {
  timer = null;
  if (!running) {
    return;
  }
  let busy = false;
  if (AppState.currentState === 'active') {
    try {
      const data = await api.live(since);
      since = data.now;
      const updates: Array<[string, Partial<Live>]> = [];
      const active = new Set<string>();
      const finished = new Set<string>();
      for (const job of data.active) {
        for (const id of job.track_ids) {
          active.add(id);
          updates.push([id, {status: 'downloading', progress: job.progress}]);
        }
      }
      for (const job of data.done) {
        for (const id of job.track_ids) {
          if (!active.has(id)) {
            finished.add(id);
            updates.push([id, job.cached ? {status: 'cached', progress: 1} : {status: 'ready', progress: null}]);
          }
        }
      }
      // estava baixando e sumiu sem aviso (ex.: servidor reiniciou): pergunta o status
      const vanished = [...lastActive].filter(id => !active.has(id) && !finished.has(id));
      lastActive = active;
      applyTracks(updates);
      applyPlaylists(data.playlists);
      if (vanished.length) {
        const statuses = await api.status(vanished);
        applyTracks(Object.entries(statuses).map(([id, s]) => [id, {status: s.status, progress: s.progress}]));
      }
      busy = data.active.length > 0 || Object.values(data.playlists).some(p => p.queued > 0);
    } catch {
      // sem conexão: tenta no próximo ciclo
    }
  }
  if (running) {
    timer = setTimeout(tick, busy ? 1500 : 5000);
  }
}

function applyPlaylists(update: Record<string, {cached: number; queued: number}>) {
  playlists.set(state => {
    let next: Record<string, PlaylistLive> | null = null;
    for (const [id, value] of Object.entries(update)) {
      const current = state[id];
      // voltou para a fila depois de um "parar": volta a mostrar o progresso normal
      const stopped = current?.stopped && value.queued === 0 ? true : undefined;
      if (current && current.cached === value.cached && current.queued === value.queued && current.stopped === stopped) {
        continue;
      }
      next = next ?? {...state};
      next[id] = {...value, stopped};
    }
    return next ?? state;
  });
}
