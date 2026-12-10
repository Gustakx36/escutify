import AsyncStorage from '@react-native-async-storage/async-storage';
import TrackPlayer, {RepeatMode, State} from 'react-native-track-player';

import {api} from '../api/client';
import type {PlayerState, Track} from '../api/types';
import {seedTracks} from '../state/live';
import {playerUi, setOriginalOrder, setupPlayer, toPlayerTrack, type EscutifyPlayerTrack, type PlaySource} from './index';
import {isPreviewTrack} from './preview';

/**
 * O que estava tocando sobrevive a fechar o app: fila, música, segundo, de onde
 * tocava, aleatório/repetir. Fica no celular (abre na hora, funciona sem internet) e
 * no servidor (não se perde ao reinstalar e vale entre celular, web e desktop: ao
 * abrir, ganha o mais novo dos dois).
 */

const KEY = 'escutify.player';
/** fila guardada no máximo com isso de músicas */
const MAX = 400;
const LOCAL_EVERY_MS = 5_000;
const SERVER_EVERY_MS = 15_000;

type Repeat = 'off' | 'all' | 'one';

interface Stored {
  tracks: Track[];
  index: number;
  position: number;
  playing: boolean;
  source: PlaySource | null;
  shuffle: boolean;
  repeat: Repeat;
  auto: string[];
  /** ms, relógio do celular */
  savedAt: number;
}

const toRepeat = (mode: RepeatMode): Repeat =>
  mode === RepeatMode.Track ? 'one' : mode === RepeatMode.Queue ? 'all' : 'off';
const fromRepeat = (mode: Repeat): RepeatMode =>
  mode === 'one' ? RepeatMode.Track : mode === 'all' ? RepeatMode.Queue : RepeatMode.Off;

/** só depois de restaurar na abertura: antes disso, salvar apagaria o estado guardado */
let ready = false;
/** colocando a fila guardada no player: o serviço não conta como "tocou" */
export let restoringSession = false;
let localAt = 0;
let serverAt = 0;
let serverTimer: ReturnType<typeof setTimeout> | null = null;

async function readLocal(): Promise<Stored | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const stored = raw ? (JSON.parse(raw) as Stored) : null;
    return stored?.tracks?.length ? stored : null;
  } catch {
    return null;
  }
}

async function snapshot(): Promise<Stored | null> {
  const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
  const index = await TrackPlayer.getActiveTrackIndex();
  if (!queue.length || index === undefined || queue.some(isPreviewTrack)) {
    return null;
  }
  const [{position}, {state}, repeat] = await Promise.all([
    TrackPlayer.getProgress(),
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getRepeatMode(),
  ]);
  let tracks = queue.map(t => t.meta);
  let at = index;
  if (tracks.length > MAX) {
    const start = Math.max(0, Math.min(index - 50, tracks.length - MAX));
    tracks = tracks.slice(start, start + MAX);
    at -= start;
  }
  const kept = new Set(tracks.map(t => t.id));
  const ui = playerUi.get();
  return {
    tracks,
    index: at,
    position,
    playing: state === State.Playing || state === State.Buffering || state === State.Loading,
    source: ui.source ?? queue[index]?.source ?? null,
    shuffle: ui.shuffle,
    repeat: toRepeat(repeat),
    auto: queue.filter(t => t.autoplay && kept.has(t.id)).map(t => t.id),
    savedAt: Date.now(),
  };
}

function pushServer(stored: Stored) {
  if (serverTimer) {
    clearTimeout(serverTimer);
    serverTimer = null;
  }
  serverAt = Date.now();
  api
    .savePlayerState({
      track_ids: stored.tracks.map(t => t.id),
      index: stored.index,
      position: Math.round(stored.position * 10) / 10,
      playing: stored.playing,
      source: stored.source,
      shuffle: stored.shuffle,
      repeat: stored.repeat,
      auto_ids: stored.auto,
      device: 'android',
    })
    .catch(() => undefined);
}

/**
 * Guarda o estado. "now": mudou música/pausou/mudou fila (servidor em ~1 s);
 * "soft": tocando (celular a cada 5 s, servidor a cada 15 s); "leave": app indo para
 * segundo plano (manda já).
 */
export async function saveSession(mode: 'now' | 'soft' | 'leave' = 'now'): Promise<void> {
  if (!ready || restoringSession) {
    return;
  }
  if (mode === 'soft' && Date.now() - localAt < LOCAL_EVERY_MS) {
    return;
  }
  const stored = await snapshot().catch(() => null);
  if (!stored) {
    return;
  }
  localAt = Date.now();
  await AsyncStorage.setItem(KEY, JSON.stringify(stored)).catch(() => undefined);
  if (mode === 'leave') {
    pushServer(stored);
  } else if (mode === 'soft') {
    if (Date.now() - serverAt > SERVER_EVERY_MS) {
      pushServer(stored);
    }
  } else {
    if (serverTimer) {
      clearTimeout(serverTimer);
    }
    serverTimer = setTimeout(() => pushServer(stored), 1000);
  }
}

function fromRemote(remote: PlayerState): Stored {
  return {
    tracks: remote.tracks,
    index: remote.index,
    position: remote.position,
    playing: remote.playing,
    source: (remote.source as PlaySource | null) ?? null,
    shuffle: remote.shuffle,
    repeat: remote.repeat,
    auto: remote.auto_ids,
    savedAt: remote.updated_at * 1000,
  };
}

let restoring: Promise<void> | null = null;

/**
 * Abertura do app: volta a fila guardada (a mais nova entre celular e servidor), na
 * música e no segundo em que parou — pausada, pronta para o play. Se o player já tem
 * fila (o app só estava em segundo plano), não mexe.
 */
export function restoreSession(): Promise<void> {
  if (!restoring) {
    restoring = doRestore().finally(() => {
      ready = true;
    });
  }
  return restoring;
}

async function doRestore() {
  await setupPlayer();
  if ((await TrackPlayer.getQueue()).length) {
    return;
  }
  const local = await readLocal();
  const remote = await api.playerState().catch(() => null);
  let pick = local;
  if (remote?.tracks.length && remote.updated_at * 1000 > (local?.savedAt ?? 0) + 1000) {
    pick = fromRemote(remote);
  }
  const current = pick?.tracks[pick.index];
  // a pessoa já deu play em outra coisa enquanto carregava: vale o que ela escolheu
  if (!pick || !current || (await TrackPlayer.getQueue()).length) {
    return;
  }
  const auto = new Set(pick.auto);
  const items = pick.tracks.map(t => ({
    ...toPlayerTrack(t, pick!.source ?? {type: 'single', name: t.title}),
    ...(auto.has(t.id) ? {autoplay: true} : {}),
  }));
  restoringSession = true;
  try {
    await TrackPlayer.add(items);
    await TrackPlayer.setRepeatMode(fromRepeat(pick.repeat));
    await TrackPlayer.skip(pick.index, pick.position);
    setOriginalOrder(items);
    playerUi.set(s => ({...s, source: pick!.source, shuffle: pick!.shuffle, repeat: fromRepeat(pick!.repeat)}));
    seedTracks(pick.tracks);
  } finally {
    setTimeout(() => (restoringSession = false), 1500);
  }
}

// aleatório, repetir, de onde toca: mudou → guarda (a fila nova chega pelo serviço)
playerUi.subscribe(() => {
  saveSession('now');
});
