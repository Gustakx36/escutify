import TrackPlayer, {RepeatMode, State, type Track as PlayerTrack} from 'react-native-track-player';

import {authHeaders, previewUrl} from '../api/client';
import {createStore} from '../state/store';

/**
 * Prévia de versão (tela "Escolher versão"): 30 s a partir de ~35% da música.
 * O player tem uma fila só, então a prévia guarda a fila atual (música, posição,
 * tocando ou não), toca o trecho e devolve tudo como estava ao terminar.
 */
export const PREVIEW_SECONDS = 30;
const START_AT = 0.35;

export const previewState = createStore<{videoId: string | null; loading: boolean}>({videoId: null, loading: false});

interface Saved {
  queue: PlayerTrack[];
  index: number | undefined;
  position: number;
  playing: boolean;
  repeat: RepeatMode;
}

let saved: Saved | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
/** voltando a fila depois da prévia: o serviço não conta isso como "tocou de novo" */
export let restoringQueue = false;

export function isPreviewTrack(track: PlayerTrack | undefined): boolean {
  return !!track && String(track.id).startsWith('preview:');
}

export async function togglePreview(videoId: string, durationSeconds: number | null) {
  if (previewState.get().videoId === videoId) {
    await stopPreview();
  } else {
    await startPreview(videoId, durationSeconds);
  }
}

async function startPreview(videoId: string, durationSeconds: number | null) {
  const mine = ++generation;
  if (timer) {
    clearTimeout(timer);
  }
  previewState.set({videoId, loading: true});
  if (!saved) {
    const {state} = await TrackPlayer.getPlaybackState();
    saved = {
      queue: await TrackPlayer.getQueue(),
      index: await TrackPlayer.getActiveTrackIndex(),
      position: (await TrackPlayer.getProgress()).position,
      playing: state === State.Playing || state === State.Buffering,
      repeat: await TrackPlayer.getRepeatMode(),
    };
  }
  await TrackPlayer.reset();
  await TrackPlayer.setRepeatMode(RepeatMode.Off);
  await TrackPlayer.add({
    id: `preview:${videoId}`,
    url: previewUrl(videoId),
    headers: authHeaders(),
    title: 'Prévia',
    artist: 'Escutify',
  });
  await TrackPlayer.skip(0, durationSeconds ? Math.floor(durationSeconds * START_AT) : 30);
  await TrackPlayer.play();

  // o servidor leva alguns segundos para preparar: os 30 s contam a partir do som
  const deadline = Date.now() + 60000;
  while (mine === generation && Date.now() < deadline) {
    const {state} = await TrackPlayer.getPlaybackState();
    if (state === State.Playing) {
      break;
    }
    if (state === State.Error) {
      await stopPreview();
      return;
    }
    await new Promise<void>(resolve => setTimeout(() => resolve(), 300));
  }
  if (mine !== generation) {
    return;
  }
  previewState.set({videoId, loading: false});
  timer = setTimeout(() => {
    if (mine === generation) {
      stopPreview();
    }
  }, PREVIEW_SECONDS * 1000);
}

/** Para a prévia e devolve a fila como estava (de onde parou, tocando se estava tocando). */
export async function stopPreview() {
  generation += 1;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const wasPreviewing = previewState.get().videoId !== null;
  previewState.set({videoId: null, loading: false});
  const restore = saved;
  saved = null;
  if (!wasPreviewing && !restore) {
    return;
  }
  await TrackPlayer.reset();
  if (!restore || restore.queue.length === 0) {
    return;
  }
  restoringQueue = true;
  try {
    await TrackPlayer.add(restore.queue);
    await TrackPlayer.setRepeatMode(restore.repeat);
    if (restore.index !== undefined) {
      await TrackPlayer.skip(restore.index, restore.position);
    }
    if (restore.playing) {
      await TrackPlayer.play();
    }
  } finally {
    setTimeout(() => (restoringQueue = false), 1500);
  }
}
