import type {
  AccessToken,
  AdminQueue,
  AppBuild,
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
} from "./types";

export function extractToken(text: string): string {
  const match = text.match(/esc_[A-Za-z0-9_-]{20,}/);
  return (match ? match[0] : text).trim();
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    public detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export type AudioChoice = "keep" | "delete";
export interface NameChoice {
  name?: string;
  allowDuplicateName?: boolean;
}
export interface Freed {
  deleted_files: number;
  freed_bytes: number;
}

let token = "";

export function configureApi(nextToken: string) {
  token = nextToken.trim();
}

export function currentToken(): string {
  return token;
}

export function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** iPhone/iPad (inclui iPad que se apresenta como Mac): o Safari não toca o Opus/WebM
 *  do Escutify no <audio>. */
export const isAppleMobile =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** O mesmo áudio em MP3 (com Range), convertido pelo middleware Subsonic (/rest).
 *  Baixa e salva no servidor pelo mesmo stream do Escutify. */
export function mp3StreamUrl(trackId: string): string {
  const params = new URLSearchParams({ id: `tr-${trackId}`, apiKey: token, c: "escutify-web", v: "1.16.1" });
  return `/rest/stream.view?${params}`;
}

/** URL que o player usa: MP3 no iOS, original nos outros. */
export function playbackUrl(trackId: string): string {
  return isAppleMobile ? mp3StreamUrl(trackId) : streamUrl(trackId);
}

export function streamUrl(trackId: string): string {
  const t = encodeURIComponent(token);
  return `/api/tracks/${encodeURIComponent(trackId)}/stream?t=${t}`;
}

/** Link direto do arquivo (o navegador baixa sem passar pelo fetch, então o token vai na URL). */
export function buildDownloadUrl(path: string): string {
  return `${path}?t=${encodeURIComponent(token)}`;
}

export function previewUrl(videoId: string): string {
  return `/api/preview/${encodeURIComponent(videoId)}?t=${encodeURIComponent(token)}`;
}

async function request<T>(path: string, init: RequestInit & { timeout?: number } = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeout ?? 20000);
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...authHeaders(),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    throw new ApiError("network", "Sem conexão com o servidor.");
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* empty */
  }
  if (!response.ok) {
    const detail = (body as { detail?: { code?: string; message?: string } })?.detail;
    if (detail && typeof detail === "object") {
      throw new ApiError(detail.code ?? "error", detail.message ?? "Erro no servidor.", response.status, detail);
    }
    throw new ApiError("http", `O servidor respondeu ${response.status}.`, response.status);
  }
  return body as T;
}

const json = (data: unknown) => JSON.stringify(data);

export const api = {
  check: (accessToken: string) =>
    request<SystemInfo>("/api/system", {
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
      timeout: 15000,
    }),
  system: () => request<SystemInfo>("/api/system"),
  appLatest: () => request<AppBuild>("/api/app/latest"),
  desktopLatest: () => request<AppBuild>("/api/app/desktop/latest"),
  home: () => request<Home>("/api/home"),
  playlists: () => request<Playlist[]>("/api/playlists"),
  playlist: (id: string) => request<PlaylistDetail>(`/api/playlists/${id}`),
  libraryTracks: () => request<Track[]>("/api/library/tracks"),
  lastPlayed: () => request<Track[]>("/api/last-played"),
  live: (since: number) => request<LiveUpdate>(`/api/live?since=${since}`, { timeout: 10000 }),
  trackStatus: (ids: string[]) =>
    request<Record<string, LiveStatus>>("/api/tracks/status", { method: "POST", body: json({ ids }) }),
  catalog: (q: string) => request<Track[]>(`/api/catalog/search?q=${encodeURIComponent(q)}`, { timeout: 25000 }),
  catalogPlaylists: (q: string) =>
    request<CatalogPlaylist[]>(`/api/catalog/playlists?q=${encodeURIComponent(q)}`, { timeout: 25000 }),
  /** "rádio" da música: as parecidas, como o "Iniciar rádio" do YouTube Music */
  radio: (trackId: string) =>
    request<RadioDetail>(`/api/catalog/radio/${encodeURIComponent(trackId)}`, { timeout: 45000 }),
  catalogPlaylist: (id: string) => request<CatalogPlaylistDetail>(`/api/catalog/playlists/${id}`, { timeout: 45000 }),
  catalogArtists: (q: string) =>
    request<ArtistSummary[]>(`/api/catalog/artists?q=${encodeURIComponent(q)}`, { timeout: 25000 }),
  catalogArtist: (id: string) => request<ArtistDetail>(`/api/catalog/artists/${id}`, { timeout: 45000 }),
  resolveArtist: (name: string) =>
    request<ArtistSummary>(`/api/catalog/artists/resolve?name=${encodeURIComponent(name)}`, { timeout: 25000 }),
  followedArtists: () => request<FollowedArtist[]>("/api/artists/followed"),
  followArtist: (id: string, followed: boolean) =>
    request<{ followed: boolean }>(`/api/artists/${id}/follow`, { method: "PUT", body: json({ followed }), timeout: 45000 }),
  likes: () => request<Track[]>("/api/likes"),
  like: (id: string, liked: boolean) =>
    request<{ liked: boolean }>(`/api/tracks/${id}/like`, { method: "PUT", body: json({ liked }) }),
  search: (q: string) => request<SearchResult>(`/api/search?q=${encodeURIComponent(q)}`),
  /** último estado do player (web, celular ou desktop); null se nunca tocou nada */
  playerState: () => request<PlayerState | null>("/api/player/state", { timeout: 15000 }),
  /** `keepalive`: a página está fechando — o navegador termina de enviar sozinho */
  savePlayerState: (body: PlayerStateBody, keepalive = false) =>
    request<{ updated_at: number }>("/api/player/state", { method: "PUT", body: json(body), keepalive }),
  played: (id: string, playlistId?: string) =>
    request<void>(`/api/tracks/${id}/played`, { method: "POST", body: json({ playlist_id: playlistId ?? null }) }),
  importPlaylist: (url: string, options: NameChoice = {}) =>
    request<PlaylistDetail>("/api/playlists", {
      method: "POST",
      body: json({ url, name: options.name, allow_duplicate_name: options.allowDuplicateName }),
      timeout: 45000,
    }),
  createPlaylist: (name: string, icon: string | null, options: NameChoice = {}) =>
    request<PlaylistDetail>("/api/playlists/new", {
      method: "POST",
      body: json({ name: options.name ?? name, icon, allow_duplicate_name: options.allowDuplicateName }),
    }),
  renamePlaylist: (id: string, name: string) =>
    request<{ id: string; name: string }>(`/api/playlists/${id}`, { method: "PATCH", body: json({ name }) }),
  addToPlaylist: (playlistId: string, trackId: string) =>
    request<{ added: boolean }>(`/api/playlists/${playlistId}/tracks`, { method: "POST", body: json({ track_id: trackId }) }),
  removeFromPlaylist: (playlistId: string, trackId: string) =>
    request<{ removed: boolean }>(`/api/playlists/${playlistId}/tracks/${trackId}`, { method: "DELETE" }),
  deletePlaylist: (id: string, audio: AudioChoice = "keep") =>
    request<Freed>(`/api/playlists/${id}?audio=${audio}`, { method: "DELETE" }),
  deleteAudio: (trackId: string) => request<Freed>(`/api/tracks/${trackId}/audio`, { method: "DELETE" }),
  downloadPlaylist: (id: string) =>
    request<{ queued: number; queue_size: number }>(`/api/playlists/${id}/download`, { method: "POST" }),
  cancelPlaylistDownload: (id: string) =>
    request<{ removed: number }>(`/api/playlists/${id}/download`, { method: "DELETE" }),
  cancelDownloads: () => request<{ removed: number }>("/api/downloads", { method: "DELETE" }),
  catalogPlaylistDownload: (id: string) =>
    request<{ queued: number }>(`/api/catalog/playlists/${id}/download`, { method: "POST", timeout: 45000 }),
  candidates: (id: string, refresh = false) =>
    request<Candidate[]>(`/api/tracks/${id}/candidates${refresh ? "?refresh=true" : ""}`, { timeout: 40000 }),
  setMatch: (id: string, video: string) =>
    request<Track>(`/api/tracks/${id}/match`, { method: "PUT", body: json({ video }), timeout: 30000 }),
  people: () => request<Person[]>("/api/admin/people"),
  adminQueue: () => request<AdminQueue>("/api/admin/queue"),
  removeFromQueue: (trackId: string) =>
    request<{ removed: number }>(`/api/admin/queue/${encodeURIComponent(trackId)}`, { method: "DELETE" }),
  clearQueue: () => request<{ removed: number }>("/api/admin/queue", { method: "DELETE" }),
  person: (name: string) => request<PersonDetail>(`/api/admin/people/${encodeURIComponent(name)}`),
  createAccess: (name: string) =>
    request<{ id: number; name: string; token: string }>("/api/admin/tokens", { method: "POST", body: json({ name }) }),
  revokeAccess: (id: number) => request<void>(`/api/admin/tokens/${id}`, { method: "DELETE" }),
  regenerateAccess: (name: string) =>
    request<{ id: number; name: string; token: string }>(`/api/admin/people/${encodeURIComponent(name)}/token`, {
      method: "POST",
    }),
  deletePerson: (name: string, media: AudioChoice) =>
    request<Freed>(`/api/admin/people/${encodeURIComponent(name)}?media=${media}`, { method: "DELETE" }),
  deletePersonPlaylist: (name: string, id: string, audio: AudioChoice) =>
    request<Freed>(`/api/admin/people/${encodeURIComponent(name)}/playlists/${id}?audio=${audio}`, { method: "DELETE" }),
};

export type { AccessToken };
