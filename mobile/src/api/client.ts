import type {
  AdminQueue,
  AppLatest,
  ArtistDetail,
  ArtistSummary,
  FollowedArtist,
  CatalogPlaylist,
  CatalogPlaylistDetail,
  PlayerState,
  PlayerStateBody,
  RadioDetail,
  Candidate,
  Home,
  LiveStatus,
  LiveUpdate,
  Person,
  PersonDetail,
  Playlist,
  PlaylistDetail,
  SearchResult,
  SystemInfo,
  Track,
} from './types';

/** Build de desenvolvimento (Metro/emulador) fala com a API local; o APK, com o servidor. */
export const SERVER = __DEV__ ? 'http://localhost:8710' : 'https://escutify.cutwise.site';

/** Acha o token num texto colado (ex.: a mensagem inteira do WhatsApp). */
export function extractToken(text: string): string {
  const match = text.match(/esc_[A-Za-z0-9_-]{20,}/);
  return (match ? match[0] : text).trim();
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    /** dados extras do servidor (ex.: `name` no erro de nome repetido) */
    public detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const server = SERVER;
let token = '';

export function configureApi(nextToken: string) {
  token = nextToken.trim();
}

export function currentToken(): string {
  return token;
}

/** URL completa da API (ex.: download do APK, que o módulo nativo baixa). */
export function apiUrl(path: string): string {
  return `${server}${path}`;
}

/** Prévia de uma versão (tela "Escolher versão"): toca sem salvar no servidor. */
export function previewUrl(videoId: string): string {
  return `${server}/api/preview/${videoId}`;
}

export function authHeaders(): Record<string, string> {
  return {Authorization: `Bearer ${token}`};
}

/** URL que o player nativo (ExoPlayer) abre; o token vai no header */
export function streamUrl(trackId: string): string {
  return `${server}/api/tracks/${trackId}/stream`;
}

export function radioPath(trackId: string): string {
  return `/api/catalog/radio/${encodeURIComponent(trackId)}`;
}

async function request<T>(path: string, init: RequestInit & {timeout?: number} = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeout ?? 20000);
  let response: Response;
  try {
    response = await fetch(`${server}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.body ? {'Content-Type': 'application/json'} : {}),
        ...authHeaders(),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    throw new ApiError('network', 'Sem conexão com o servidor.');
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  let body: any = null;
  try {
    body = await response.json();
  } catch {
    // corpo vazio ou não-JSON (ex.: página de erro do nginx)
  }
  if (!response.ok) {
    const detail = body?.detail;
    if (detail && typeof detail === 'object') {
      throw new ApiError(detail.code ?? 'error', detail.message ?? 'Erro no servidor.', response.status, detail);
    }
    throw new ApiError('http', `O servidor respondeu ${response.status}.`, response.status);
  }
  return body as T;
}

const json = (data: unknown) => JSON.stringify(data);

export type AudioChoice = 'keep' | 'delete';
/** resposta à pergunta de nome repetido */
export interface NameChoice {
  name?: string;
  allowDuplicateName?: boolean;
}
export interface Freed {
  deleted_files: number;
  freed_bytes: number;
}

export const api = {
  /** testa o token antes de salvar */
  check: (accessToken: string) =>
    request<SystemInfo>('/api/system', {headers: {Authorization: `Bearer ${accessToken.trim()}`}, timeout: 15000}),
  system: () => request<SystemInfo>('/api/system'),
  home: () => request<Home>('/api/home'),
  playlists: () => request<Playlist[]>('/api/playlists'),
  playlist: (id: string) => request<PlaylistDetail>(`/api/playlists/${id}`),
  /** nome repetido → ApiError 'name_exists' (perguntar: `name` novo ou `allowDuplicateName`) */
  importPlaylist: (url: string, options: NameChoice = {}) =>
    request<PlaylistDetail>('/api/playlists', {
      method: 'POST',
      body: json({url, name: options.name, allow_duplicate_name: options.allowDuplicateName}),
      timeout: 45000,
    }),
  createPlaylist: (name: string, icon: string | null, options: NameChoice = {}) =>
    request<PlaylistDetail>('/api/playlists/new', {
      method: 'POST',
      body: json({name: options.name ?? name, icon, allow_duplicate_name: options.allowDuplicateName}),
    }),
  renamePlaylist: (id: string, name: string) =>
    request<{id: string; name: string}>(`/api/playlists/${id}`, {method: 'PATCH', body: json({name})}),
  catalogPlaylists: (q: string) =>
    request<CatalogPlaylist[]>(`/api/catalog/playlists?q=${encodeURIComponent(q)}`, {timeout: 25000}),
  catalogPlaylist: (id: string) => request<CatalogPlaylistDetail>(`/api/catalog/playlists/${id}`, {timeout: 45000}),
  catalogPlaylistDownload: (id: string) =>
    request<{queued: number}>(`/api/catalog/playlists/${id}/download`, {method: 'POST', timeout: 45000}),
  /** último estado do player (celular, web ou desktop); null se nunca tocou nada */
  playerState: () => request<PlayerState | null>('/api/player/state', {timeout: 8000}),
  savePlayerState: (body: PlayerStateBody) =>
    request<{updated_at: number}>('/api/player/state', {method: 'PUT', body: json(body), timeout: 10000}),
  /** "rádio" da música: as parecidas, como o "Iniciar rádio" do YouTube Music */
  radio: (trackId: string) => request<RadioDetail>(radioPath(trackId), {timeout: 45000}),
  catalogArtists: (q: string) =>
    request<ArtistSummary[]>(`/api/catalog/artists?q=${encodeURIComponent(q)}`, {timeout: 25000}),
  catalogArtist: (id: string) => request<ArtistDetail>(`/api/catalog/artists/${id}`, {timeout: 45000}),
  /** nome (ex.: faixa importada do Spotify) → artista do catálogo; 404 se não achar */
  resolveArtist: (name: string) =>
    request<ArtistSummary>(`/api/catalog/artists/resolve?name=${encodeURIComponent(name)}`, {timeout: 25000}),
  appLatest: () => request<AppLatest>('/api/app/latest', {timeout: 10000}),
  addToPlaylist: (playlistId: string, trackId: string) =>
    request<{added: boolean}>(`/api/playlists/${playlistId}/tracks`, {method: 'POST', body: json({track_id: trackId})}),
  removeFromPlaylist: (playlistId: string, trackId: string) =>
    request<{removed: boolean}>(`/api/playlists/${playlistId}/tracks/${trackId}`, {method: 'DELETE'}),
  libraryTracks: () => request<Track[]>('/api/library/tracks'),
  /** as 20 últimas tocadas que não estão em playlist nem curtidas */
  lastPlayed: () => request<Track[]>('/api/last-played'),
  live: (since: number) => request<LiveUpdate>(`/api/live?since=${since}`, {timeout: 10000}),
  /** audio 'delete' também apaga as músicas dela que ninguém mais usa */
  deletePlaylist: (id: string, audio: AudioChoice = 'keep') =>
    request<Freed>(`/api/playlists/${id}?audio=${audio}`, {method: 'DELETE'}),
  deleteAudio: (trackId: string) => request<Freed>(`/api/tracks/${trackId}/audio`, {method: 'DELETE'}),
  downloadPlaylist: (id: string) =>
    request<{queued: number; queue_size: number}>(`/api/playlists/${id}/download`, {method: 'POST'}),
  cancelPlaylistDownload: (id: string) =>
    request<{removed: number}>(`/api/playlists/${id}/download`, {method: 'DELETE'}),
  cancelDownloads: () => request<{removed: number}>('/api/downloads', {method: 'DELETE'}),
  /** qualquer música do YouTube Music por nome */
  catalog: (q: string) => request<Track[]>(`/api/catalog/search?q=${encodeURIComponent(q)}`, {timeout: 25000}),
  status: (ids: string[]) =>
    request<Record<string, LiveStatus>>('/api/tracks/status', {method: 'POST', body: json({ids})}),
  track: (id: string) => request<Track>(`/api/tracks/${id}`),
  like: (id: string, liked: boolean) =>
    request<{liked: boolean}>(`/api/tracks/${id}/like`, {method: 'PUT', body: json({liked})}),
  likes: () => request<Track[]>('/api/likes'),
  followedArtists: () => request<FollowedArtist[]>('/api/artists/followed'),
  followArtist: (id: string, followed: boolean) =>
    request<{followed: boolean}>(`/api/artists/${id}/follow`, {method: 'PUT', body: json({followed}), timeout: 45000}),
  search: (q: string) => request<SearchResult>(`/api/search?q=${encodeURIComponent(q)}`),
  candidates: (id: string, refresh = false) =>
    request<Candidate[]>(`/api/tracks/${id}/candidates${refresh ? '?refresh=true' : ''}`, {timeout: 40000}),
  setMatch: (id: string, video: string) =>
    request<Track>(`/api/tracks/${id}/match`, {method: 'PUT', body: json({video}), timeout: 30000}),

  // ── só admin ──
  people: () => request<Person[]>('/api/admin/people'),
  person: (name: string) => request<PersonDetail>(`/api/admin/people/${encodeURIComponent(name)}`),
  createAccess: (name: string) =>
    request<{id: number; name: string; token: string}>('/api/admin/tokens', {method: 'POST', body: json({name})}),
  revokeAccess: (id: number) => request<void>(`/api/admin/tokens/${id}`, {method: 'DELETE'}),
  regenerateAccess: (name: string) =>
    request<{id: number; name: string; token: string}>(`/api/admin/people/${encodeURIComponent(name)}/token`, {
      method: 'POST',
    }),
  deletePerson: (name: string, media: AudioChoice) =>
    request<Freed>(`/api/admin/people/${encodeURIComponent(name)}?media=${media}`, {method: 'DELETE'}),
  deletePersonPlaylist: (name: string, id: string, audio: AudioChoice) =>
    request<Freed>(`/api/admin/people/${encodeURIComponent(name)}/playlists/${id}?audio=${audio}`, {
      method: 'DELETE',
    }),
  /** fila de "salvar tudo no servidor" de todo mundo */
  adminQueue: () => request<AdminQueue>('/api/admin/queue', {timeout: 10000}),
  removeFromQueue: (trackId: string) =>
    request<{removed: number}>(`/api/admin/queue/${encodeURIComponent(trackId)}`, {method: 'DELETE'}),
  clearQueue: () => request<{removed: number}>('/api/admin/queue', {method: 'DELETE'}),
};
