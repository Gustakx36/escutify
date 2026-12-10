/**
 * cached      → áudio salvo no storagebox (tag "salva")
 * downloading → servidor baixando agora (progress 0..1)
 * ready       → já sabemos qual vídeo; baixa enquanto toca no primeiro play
 * pending     → servidor ainda procurando no YouTube (tocar força a busca)
 * unavailable → não achamos a música
 */
export type TrackStatus = 'cached' | 'downloading' | 'ready' | 'pending' | 'unavailable';

export interface TrackMatch {
  video_id: string;
  title: string | null;
  artist: string | null;
  score: number | null;
  manual: boolean;
  confident: boolean;
}

export interface ArtistRef {
  name: string;
  /** null = só o nome (faixa do Spotify): resolve por /api/catalog/artists/resolve */
  id: string | null;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  /** servidores antigos não mandam */
  artists?: ArtistRef[];
  album: string | null;
  duration_ms: number | null;
  explicit: boolean;
  image: string | null;
  image_small: string | null;
  image_large: string | null;
  color: string | null;
  status: TrackStatus;
  progress: number | null;
  /** quem baixou o áudio para o servidor (pode apagar, junto com o admin) */
  saved_by: string | null;
  liked: boolean;
  match: TrackMatch | null;
}

export interface Playlist {
  id: string;
  name: string;
  owner: string | null;
  image: string | null;
  image_small: string | null;
  color: string | null;
  track_count: number;
  cached_count: number;
  matched_count: number;
  duration_ms: number;
  syncing: boolean;
  /** de onde foi importada (a playlist é sua, sem vínculo); null = criada no app */
  source_url: string | null;
  source: 'spotify' | 'youtube' | null;
  /** criada no app: ícone (silhueta) enquanto não tem músicas */
  icon: string | null;
  /** criada no app: capas das 4 primeiras músicas (mosaico) */
  covers: string[];
  /** faixas que dá para salvar (sem as que não achamos no YouTube) */
  available_ids?: string[];
  synced_at: number;
}

export interface PlaylistDetail extends Playlist {
  /** faixas desta playlist ainda na fila do "salvar tudo no servidor" */
  queued: number;
  tracks: Track[];
  /** só na importação: você já tinha essa playlist */
  existing?: boolean;
}

/** /api/live: o que mudou desde a última consulta (tempo real) */
export interface LiveUpdate {
  now: number;
  active: {track_ids: string[]; progress: number | null}[];
  done: {track_ids: string[]; cached: boolean}[];
  playlists: Record<string, {cached: number; queued: number}>;
}

export interface Home {
  user: string;
  playlists: Playlist[];
  recent_playlists: Playlist[];
  recent_tracks: Track[];
  liked_count: number;
  /** artistas que a pessoa segue (aba Artistas da biblioteca) */
  artists?: FollowedArtist[];
}

export interface Candidate {
  video_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration: number | null;
  explicit: boolean | null;
  thumbnail: string | null;
  kind: 'song' | 'video' | 'manual';
  score: number | null;
}

export interface DownloadJob {
  video_id: string;
  state: string;
  progress: number | null;
  downloaded: number;
  total: number | null;
  error: string | null;
}

export type Role = 'admin' | 'user';

export interface SystemInfo {
  version: string;
  user: string;
  role: Role;
  storage: {available: boolean; path: string; total_bytes?: number; free_bytes?: number};
  cache: {files: number; bytes: number};
  downloads: {active: DownloadJob[]; queued: number};
  ytdlp: string;
  js_runtime: boolean;
  youtube: {
    client: string;
    /** o YouTube bloqueou o cliente padrão e a API está usando o reserva */
    fallback_active: boolean;
    last_error: 'youtube_blocked' | 'rate_limited' | null;
    last_error_at: number | null;
  };
}

export interface LiveStatus {
  status: TrackStatus;
  progress: number | null;
  video_id: string | null;
}

export interface SearchResult {
  tracks: Track[];
  playlists: Playlist[];
}

export interface AccessToken {
  id: number;
  name: string;
  /** últimos 4 caracteres, para reconhecer qual é */
  hint: string;
  created_by: string | null;
  created_at: number;
  last_used_at: number | null;
}

/** Visão do admin (tela Acessos): uma pessoa e quanto ela ocupou no servidor. */
export interface Person {
  name: string;
  role: Role;
  files: number;
  bytes: number;
  playlists: number;
  likes: number;
  last_used_at: number | null;
  tokens: AccessToken[];
}

export interface PersonDetail {
  name: string;
  playlists: Playlist[];
  recent_tracks: Track[];
  saved_tracks: Track[];
  tokens: AccessToken[];
}

/** Playlist do YouTube Music achada na busca (ainda não salva). */
export interface CatalogPlaylist {
  id: string;
  name: string;
  owner: string;
  count: number | null;
  image: string | null;
  image_small: string | null;
}

export interface ArtistSummary {
  id: string;
  name: string;
  subscribers: string | null;
  image: string | null;
  image_small: string | null;
}

/** artista seguido: fica fixo na aba Artistas da biblioteca */
export interface FollowedArtist extends ArtistSummary {
  followed_at: number;
}

/** álbum/single: o id é de playlist do YouTube Music (abre em /catalog/:id) */
export interface CatalogAlbum {
  id: string;
  name: string;
  year: string | null;
  type: "album" | "single";
  explicit: boolean;
  image: string | null;
  image_small: string | null;
}

export interface ArtistDetail {
  id: string;
  name: string;
  description: string | null;
  subscribers: string | null;
  monthly_listeners: string | null;
  image: string | null;
  image_small: string | null;
  color: string | null;
  url: string;
  /** "todas as músicas": playlist do YouTube Music */
  songs_playlist_id: string | null;
  top_tracks: Track[];
  albums: CatalogAlbum[];
  singles: CatalogAlbum[];
  related: ArtistSummary[];
  /** a pessoa segue este artista */
  followed?: boolean;
}

export interface CatalogPlaylistDetail {
  id: string;
  name: string;
  owner: string;
  image: string | null;
  image_small: string | null;
  color: string | null;
  track_count: number;
  duration_ms: number;
  url: string;
  /** sua cópia, se já salvou */
  saved_id: string | null;
  tracks: Track[];
}

/** Estado do player guardado no servidor (o último de qualquer aparelho). */
export interface PlayerStateBody {
  track_ids: string[];
  index: number;
  /** segundos na música atual */
  position: number;
  playing: boolean;
  source: { type: string; id?: string; name: string } | null;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  auto_ids: string[];
  device: string;
}

export interface PlayerState extends Omit<PlayerStateBody, "track_ids"> {
  /** segundos (relógio do servidor) */
  updated_at: number;
  tracks: Track[];
}

/** "Rádio" de uma música (YouTube Music): a própria música e as parecidas. */
export interface RadioDetail {
  id: string;
  name: string;
  seed: Track;
  image: string | null;
  image_small: string | null;
  color: string | null;
  /** parecidas, sem a própria música */
  tracks: Track[];
}

export interface AppLatest {
  version: string | null;
  file?: string;
  size?: number;
}

/** /api/admin/queue: fila de "salvar tudo no servidor" de todo mundo (só admin) */
export interface AdminQueueItem {
  id: string;
  title: string;
  artist: string;
  image: string | null;
  owner: string | null;
  downloading: boolean;
  progress: number | null;
}

export interface AdminQueue {
  queued: number;
  downloading: number;
  saved_total: number;
  saved_bytes: number;
  items: AdminQueueItem[];
}

/** Build publicado na pasta Appliance-Escutify do SFTPGo (mobile/ ou desktop/). */
export interface AppBuild {
  version: string | null;
  file?: string;
  size?: number;
  published_at?: number;
  download?: string;
}
