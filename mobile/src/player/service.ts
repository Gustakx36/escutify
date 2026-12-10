import TrackPlayer, {Event, State} from 'react-native-track-player';

import type {EscutifyPlayerTrack} from './index';
import {continueWithRadio, smartPrevious} from './index';
import {isPreviewTrack, restoringQueue} from './preview';
import {restoringSession, saveSession} from './session';

/**
 * Serviço de reprodução: roda também com o app em segundo plano (controles da
 * notificação/tela de bloqueio/fone). As chamadas à API usam a URL e o token
 * guardados na própria faixa, então não dependem do estado das telas.
 */
function apiUrl(track: EscutifyPlayerTrack, action: 'prefetch' | 'played') {
  return String(track.apiUrl ?? track.url).replace(/\/stream$/, `/${action}`);
}

function post(track: EscutifyPlayerTrack, action: 'prefetch' | 'played', body?: object) {
  return fetch(apiUrl(track, action), {
    method: 'POST',
    headers: {...(track.apiHeaders ?? (track.headers as Record<string, string>)), 'Content-Type': 'application/json'},
    body: JSON.stringify(body ?? {}),
  }).catch(() => undefined);
}

let consecutiveErrors = 0;

export async function PlaybackService() {
  TrackPlayer.addEventListener(Event.RemotePlay, () => TrackPlayer.play());
  TrackPlayer.addEventListener(Event.RemotePause, () => TrackPlayer.pause());
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop());
  TrackPlayer.addEventListener(Event.RemoteNext, () => TrackPlayer.skipToNext().catch(() => undefined));
  TrackPlayer.addEventListener(Event.RemotePrevious, () => smartPrevious());
  TrackPlayer.addEventListener(Event.RemoteSeek, event => TrackPlayer.seekTo(event.position));

  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, async event => {
    const track = event.track as EscutifyPlayerTrack | undefined;
    // prévia de versão (e a volta da fila depois dela) não conta como "tocou",
    // nem a fila guardada voltando ao abrir o app
    if (!track || event.index === undefined || isPreviewTrack(track) || restoringQueue || restoringSession) {
      return;
    }
    saveSession('now');
    post(track, 'played', {playlist_id: track.source?.type === 'playlist' ? track.source.id : null});
    // a próxima já começa a baixar no servidor: troca de faixa sem espera
    const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
    const next = queue[event.index + 1];
    // arquivo do celular (file://) não precisa de pré-carregamento no servidor
    if (next && String(next.url).startsWith('http')) {
      post(next, 'prefetch');
    }
    // última da fila: já emenda as parecidas (reprodução automática)
    if (!next) {
      continueWithRadio(track);
    }
  });

  // a fila acabou sem dar tempo de emendar (ex.: rádio falhou antes): tenta de novo e toca
  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, async () => {
    const queue = (await TrackPlayer.getQueue()) as EscutifyPlayerTrack[];
    const last = queue[queue.length - 1];
    if (last && !isPreviewTrack(last) && !restoringQueue) {
      continueWithRadio(last, true);
    }
  });

  TrackPlayer.addEventListener(Event.PlaybackState, event => {
    if (event.state === State.Playing) {
      consecutiveErrors = 0;
    }
    // tocou/pausou/parou: guarda (o segundo exato fica para quando abrir o app de novo)
    if (event.state === State.Playing || event.state === State.Paused || event.state === State.Stopped) {
      saveSession('now');
    }
  });

  // tocando: guarda a posição de tempos em tempos (celular a cada 5 s, servidor a cada 15 s)
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, () => {
    saveSession('soft');
  });

  // faixa que não toca (sem match, YouTube bloqueou…): pula para a próxima,
  // mas para depois de 3 erros seguidos para não varrer a fila inteira
  TrackPlayer.addEventListener(Event.PlaybackError, async () => {
    consecutiveErrors += 1;
    if (consecutiveErrors > 3) {
      return;
    }
    const index = await TrackPlayer.getActiveTrackIndex();
    const queue = await TrackPlayer.getQueue();
    if (index !== undefined && index < queue.length - 1) {
      setTimeout(() => {
        TrackPlayer.skipToNext()
          .then(() => TrackPlayer.play())
          .catch(() => undefined);
      }, 1500);
    }
  });
}
