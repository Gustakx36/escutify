import AsyncStorage from '@react-native-async-storage/async-storage';
import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  RepeatMode,
  type Track as PlayerTrack,
} from 'react-native-track-player';

import {authHeaders, radioPath, SERVER, streamUrl} from '../api/client';
import type {RadioDetail, Track} from '../api/types';
import {network} from '../state/network';
import {getOfflineItem} from '../state/offline';
import {createStore} from '../state/store';
import {toast} from '../state/ui';

export interface PlaySource {
  type: 'playlist' | 'liked' | 'search' | 'recent' | 'library' | 'single' | 'artist' | 'radio';
  id?: string;
  name: string;
}

export interface EscutifyPlayerTrack extends PlayerTrack {
  id: string;
  meta: Track;
  source: PlaySource;
  /** rota da faixa na API + token: o serviço registra "tocou"/pré-carrega mesmo
   * quando o áudio vem de um arquivo do celular */
  apiUrl: string;
  apiHeaders: Record<string, string>;
  /** emendada pela reprodução automática (o que a pessoa põe na fila entra antes) */
  autoplay?: boolean;
}

export const playerUi = createStore({
  source: null as PlaySource | null,
  shuffle: false,
  repeat: RepeatMode.Off as RepeatMode,
});

/** ordem original da fila, para desfazer o aleatório */
let originalOrder: EscutifyPlayerTrack[] = [];

/** fila restaurada ao abrir o app (player/session) */
export function setOriginalOrder(items: EscutifyPlayerTrack[]) {
  originalOrder = items;
}
let setupPromise: Promise<void> | null = null;

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = (async () => {
      try {
        await TrackPlayer.setupPlayer({
          // nada de áudio salvo no celular: só o buffer em memória do ExoPlayer
          maxCacheSize: 0,
          minBuffer: 30,
          maxBuffer: 120,
          playBuffer: 1.5,
          backBuffer: 10,
          autoHandleInterruptions: true,
        });
      } catch (err: any) {
        // "player already initialized" quando o JS recarrega em dev
        if (!String(err?.message ?? err).includes('already been initialized')) {
          throw err;
        }
      }
      await TrackPlayer.updateOptions({
        android: {appKilledPlaybackBehavior: AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification},
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
          Capability.SkipToPrevious,
          Capability.SeekTo,
          Capability.Stop,
        ],
        compactCapabilities: [Capability.SkipToPrevious, Capability.Play, Capability.Pause, Capability.SkipToNext],
        progressUpdateEventInterval: 1,
      });
    })().catch(err => {
      setupPromise = null;
      throw err;
    });
  }
  return setupPromise;
}

export function toPlayerTrack(track: Track, source: PlaySource): EscutifyPlayerTrack {
  // baixada no celular: toca o arquivo local (funciona sem internet e não gasta dados)
  const offline = getOfflineItem(track.id);
  return {
    id: track.id,
    url: offline ? `file://${offline.file}` : streamUrl(track.id),
    headers: offline ? undefined : authHeaders(),
    title: track.title,
    artist: track.artist,
    album: track.album ?? undefined,
    artwork: offline?.cover ? `file://${offline.cover}` : track.image_large ?? track.image ?? undefined,
    duration: track.duration_ms ? track.duration_ms / 1000 : undefined,
    meta: track,
    source,
    apiUrl: streamUrl(track.id),
    apiHeaders: authHeaders(),
  };
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Toca uma lista a partir de `startIndex` (ou aleatória, se `shuffle`). */
export async function playTracks(tracks: Track[], startIndex: number, source: PlaySource, shuffle?: boolean) {
  await setupPlayer();
  let playable = tracks.filter(t => t.status !== 'unavailable' || t.id === tracks[startIndex]?.id);
  // sem internet: só o que está baixado no celular
  if (!network.get().online) {
    playable = playable.filter(t => getOfflineItem(t.id));
    if (!playable.length) {
      toast('Sem internet: só tocam as músicas baixadas no celular.', 'error');
      return;
    }
  }
  if (playable.length === 0) {
    return;
  }
  const first = tracks[startIndex] ?? playable[0];
  const items = playable.map(t => toPlayerTrack(t, source));
  originalOrder = items;
  const useShuffle = shuffle ?? playerUi.get().shuffle;
  const firstItem = items.find(i => i.id === first.id) ?? items[0];
  const queue = useShuffle ? [firstItem, ...shuffled(items.filter(i => i !== firstItem))] : items;
  playerUi.set(state => ({...state, source, shuffle: useShuffle}));
  await TrackPlayer.reset();
  await TrackPlayer.add(queue);
  await TrackPlayer.setRepeatMode(playerUi.get().repeat);
  await TrackPlayer.skip(queue.indexOf(firstItem));
  await TrackPlayer.play();
}

export async function playShuffled(tracks: Track[], source: PlaySource) {
  const playable = tracks.filter(t => t.status !== 'unavailable');
  if (playable.length) {
    await playTracks(playable, Math.floor(Math.random() * playable.length), source, true);
  }
}

export async function toggleShuffle() {
  const next = !playerUi.get().shuffle;
  playerUi.set(state => ({...state, shuffle: next}));
  const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
  const index = await TrackPlayer.getActiveTrackIndex();
  if (index === undefined || queue.length < 2) {
    return;
  }
  const current = queue[index];
  await TrackPlayer.removeUpcomingTracks();
  if (next) {
    const played = new Set(queue.slice(0, index + 1).map(t => t.id));
    await TrackPlayer.add(shuffled(originalOrder.filter(t => !played.has(t.id))));
  } else {
    const position = originalOrder.findIndex(t => t.id === current.id);
    await TrackPlayer.add(originalOrder.slice(position + 1));
  }
}

export async function cycleRepeat() {
  const order = [RepeatMode.Off, RepeatMode.Queue, RepeatMode.Track];
  const next = order[(order.indexOf(playerUi.get().repeat) + 1) % order.length];
  playerUi.set(state => ({...state, repeat: next}));
  await TrackPlayer.setRepeatMode(next);
}

export async function playNext(track: Track, source: PlaySource) {
  await setupPlayer();
  const index = await TrackPlayer.getActiveTrackIndex();
  const item = toPlayerTrack(track, source);
  if (index === undefined) {
    await playTracks([track], 0, {type: 'single', name: track.title});
    return;
  }
  await TrackPlayer.add(item, index + 1);
}

export async function addToQueue(track: Track, source: PlaySource) {
  await setupPlayer();
  const index = await TrackPlayer.getActiveTrackIndex();
  if (index === undefined) {
    await playTracks([track], 0, {type: 'single', name: track.title});
    return;
  }
  // como no Spotify: o que você põe na fila toca antes das emendadas pela reprodução automática
  const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
  const firstAuto = queue.findIndex((t, i) => i > index && t.autoplay);
  await TrackPlayer.add(toPlayerTrack(track, source), firstAuto >= 0 ? firstAuto : undefined);
}

/** Preferência "Reprodução automática" (padrão: ligada). Fica no AsyncStorage porque o
 * serviço de reprodução, que roda sem as telas, também precisa ler. */
export const AUTOPLAY_KEY = 'escutify.autoplay';

export async function autoplayEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(AUTOPLAY_KEY)) !== '0';
  } catch {
    return true;
  }
}

/** faixa cujo rádio está sendo buscado agora (troca de faixa + fim da fila chegam juntos) */
let radioSeed: string | null = null;

/**
 * Reprodução automática (como no Spotify): quando a faixa atual é a última da fila e
 * não está repetindo, emenda as músicas parecidas (rádio do YouTube Music) no fim da
 * fila — antes de a música acabar, para a troca ser sem espera, mesmo com a tela
 * desligada. `play`: a fila já acabou, então começa a tocar a primeira emendada.
 */
export async function continueWithRadio(seed: EscutifyPlayerTrack, play = false): Promise<void> {
  if (radioSeed === seed.id || !network.get().online || !(await autoplayEnabled())) {
    return;
  }
  if ((await TrackPlayer.getRepeatMode()) !== RepeatMode.Off) {
    return;
  }
  radioSeed = seed.id;
  try {
    // URL e token guardados na própria faixa: funciona também no serviço em segundo plano
    const base = String(seed.apiUrl ?? '').split('/api/')[0] || SERVER;
    const headers = seed.apiHeaders ?? authHeaders();
    const response = await fetch(`${base}${radioPath(seed.id)}`, {headers: {...headers, Accept: 'application/json'}});
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const radio: RadioDetail = await response.json();
    const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
    // a fila mudou enquanto buscava (tocou outra coisa, ou já tem próxima): deixa quieto
    const index = await TrackPlayer.getActiveTrackIndex();
    if (index === undefined || queue[index]?.id !== seed.id || index < queue.length - 1) {
      return;
    }
    const inQueue = new Set(queue.map(t => t.id));
    const source: PlaySource = {type: 'radio', id: seed.id, name: radio.name};
    const extra = radio.tracks
      .filter(t => t.status !== 'unavailable' && !inQueue.has(t.id))
      .slice(0, 25)
      .map(t => ({...toPlayerTrack(t, source), autoplay: true}));
    if (!extra.length) {
      return;
    }
    originalOrder = [...originalOrder, ...extra];
    await TrackPlayer.add(extra);
    if (play) {
      await TrackPlayer.skipToNext();
      await TrackPlayer.play();
    }
  } catch {
    // sem rádio (sem versão no YouTube, servidor fora…): a fila só acaba, como antes
  } finally {
    radioSeed = null;
  }
}

/** Volta para o início se já tocou alguns segundos; senão, faixa anterior. */
export async function smartPrevious() {
  const {position} = await TrackPlayer.getProgress();
  if (position > 3) {
    await TrackPlayer.seekTo(0);
  } else {
    await TrackPlayer.skipToPrevious().catch(() => TrackPlayer.seekTo(0));
  }
}

/** Depois de um erro do player, pergunta ao servidor o motivo (o ExoPlayer só vê "HTTP 502"). */
export async function explainPlaybackError(trackId: string): Promise<string | null> {
  try {
    const response = await fetch(streamUrl(trackId), {headers: {...authHeaders(), Range: 'bytes=0-0'}});
    if (response.ok) {
      return null;
    }
    const body = await response.json();
    return body?.detail?.message ?? null;
  } catch {
    return 'Sem conexão com o servidor.';
  }
}
