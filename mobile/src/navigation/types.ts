import type {NavigatorScreenParams} from '@react-navigation/native';
import {createNavigationContainerRef} from '@react-navigation/native';

import type {Track} from '../api/types';

/** Telas empilhadas dentro de cada aba (Início, Buscar, Biblioteca). */
export type TabStackParamList = {
  Home: undefined;
  Search: undefined;
  Library: undefined;
  Playlist: {id: string; name?: string; color?: string | null; image?: string | null};
  Liked: undefined;
  LastPlayed: undefined;
  /** playlist do YouTube Music achada na busca (ainda não salva) */
  CatalogPlaylist: {id: string; name?: string; image?: string | null};
  /** "rádio" da música: ela e as parecidas (YouTube Music) */
  Radio: {track: Track};
  /** sem id (faixa importada): a tela procura o artista pelo nome */
  Artist: {id?: string; name: string; image?: string | null};
};

export type TabParamList = {
  HomeTab: NavigatorScreenParams<TabStackParamList>;
  SearchTab: NavigatorScreenParams<TabStackParamList>;
  LibraryTab: NavigatorScreenParams<TabStackParamList>;
};

/** Telas que abrem por cima das abas. */
export type RootStackParamList = {
  Setup: undefined;
  Main: NavigatorScreenParams<TabParamList>;
  NowPlaying: undefined;
  Queue: undefined;
  AddPlaylist: undefined;
  ChooseVersion: {track: Track};
  Settings: undefined;
  // só admin
  Access: undefined;
  DownloadQueue: undefined;
  Person: {name: string};
  PersonPlaylist: {id: string; name?: string; color?: string | null; image?: string | null; readOnly?: boolean};
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
