import {ApiError, api} from '../api/client';
import type {Track, TrackArtist} from '../api/types';
import {navigationRef, type TabParamList, type TabStackParamList} from '../navigation/types';
import {getResource} from './resources';
import {createStore, useStore} from './store';
import {toast} from './ui';

/**
 * Busca e página de artista. Cada página consulta o YouTube Music, que bloqueia o IP
 * se abusar: nada é pré-carregado, só busca quando a pessoa abre a tela.
 */

/** O servidor tem artistas? null = ainda não sabemos; false = servidor antigo (404). */
export const artistSupport = createStore<boolean | null>(null);

export function useArtistSupport(): boolean | null {
  return useStore(artistSupport, s => s);
}

/** Rota que o servidor não conhece ({"detail": "Not Found"}), não um "não achei". */
export function isMissingRoute(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.code === 'http';
}

let checking = false;

/** Uma vez por sessão: com q vazio o servidor devolve [] na hora, sem ir ao YouTube. */
export function checkArtistSupport() {
  if (checking || artistSupport.get() !== null) {
    return;
  }
  checking = true;
  api
    .catalogArtists('')
    .then(() => artistSupport.set(true))
    .catch(err => {
      if (isMissingRoute(err)) {
        artistSupport.set(false);
      }
    })
    .finally(() => {
      checking = false;
    });
}

/** Artistas da faixa; servidor antigo não manda `artists`: usa o texto inteiro. */
export function trackArtists(track: Track): TrackArtist[] {
  return track.artists?.length ? track.artists : [{id: null, name: track.artist}];
}

/** Cache (da sessão) do nome → artista; null = não achou. */
export function resolveKey(name: string): string {
  return `artist-name:${name.trim().toLowerCase()}`;
}

export function currentTab(): keyof TabParamList {
  const tabs = navigationRef.getRootState()?.routes.find(r => r.name === 'Main')?.state;
  return (tabs?.routes[tabs.index ?? 0]?.name as keyof TabParamList | undefined) ?? 'SearchTab';
}

/** Abre a tela do artista na aba atual (fecha o "Tocando agora" se estiver por cima). */
export function openArtist(artist: TrackArtist & {image?: string | null}) {
  if (!artist.id && getResource(resolveKey(artist.name)) === null) {
    toast('Artista não encontrado');
    return;
  }
  const params: TabStackParamList['Artist'] = {id: artist.id ?? undefined, name: artist.name, image: artist.image};
  navigationRef.navigate('Main', {screen: currentTab(), params: {screen: 'Artist', params, initial: false}}, {pop: true});
}

/** Abre o "rádio" da música na aba atual (fecha o "Tocando agora" se estiver por cima). */
export function openRadio(track: Track) {
  navigationRef.navigate(
    'Main',
    {screen: currentTab(), params: {screen: 'Radio', params: {track}, initial: false}},
    {pop: true},
  );
}
