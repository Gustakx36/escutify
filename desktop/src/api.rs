//! Cliente da API do Escutify (mesmas rotas e mensagens do app do celular).

use std::collections::HashMap;
use std::fmt;
use std::sync::{LazyLock, RwLock};
use std::time::Duration;

use reqwest::Method;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::rt;

/// Build de desenvolvimento fala com a API local; o release, com o servidor.
pub const SERVER: &str = if cfg!(debug_assertions) { "https://escutify.cutwise.site" } else { "https://escutify.cutwise.site" };

// ── tipos ─────────────────────────────────────────────────────────────────────

/// cached → salva no storagebox · downloading → servidor baixando · ready → já sabemos o vídeo ·
/// pending → ainda procurando no YouTube · unavailable → não achamos a música
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrackStatus {
    Cached,
    Downloading,
    #[default]
    Ready,
    Pending,
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TrackMatch {
    pub video_id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub score: Option<f64>,
    #[serde(default)]
    pub manual: bool,
    #[serde(default)]
    pub confident: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<f64>,
    #[serde(default)]
    pub explicit: bool,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub image_small: Option<String>,
    #[serde(default)]
    pub image_large: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub status: TrackStatus,
    #[serde(default)]
    pub progress: Option<f64>,
    #[serde(default)]
    pub saved_by: Option<String>,
    #[serde(default)]
    pub liked: bool,
    #[serde(default, rename = "match")]
    pub matched: Option<TrackMatch>,
    /// um por artista (o `artist` "A, B" continua sendo o que aparece); servidor antigo não manda
    #[serde(default, deserialize_with = "nullable")]
    pub artists: Vec<TrackArtist>,
}

impl Track {
    /// Para "Ir para o artista". Sem a lista (servidor antigo), o texto inteiro, sem id.
    pub fn artist_refs(&self) -> Vec<TrackArtist> {
        let list: Vec<TrackArtist> = self.artists.iter().filter(|a| !a.name.trim().is_empty()).cloned().collect();
        if !list.is_empty() || self.artist.trim().is_empty() {
            return list;
        }
        vec![TrackArtist { id: None, name: self.artist.clone() }]
    }
}

/// id null: o servidor não sabe o canal (faixas importadas do Spotify) → resolve pelo nome
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TrackArtist {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
}

/// campo novo: `null` vale o mesmo que ausente
fn nullable<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub owner: Option<String>,
    pub image: Option<String>,
    pub image_small: Option<String>,
    pub color: Option<String>,
    pub track_count: i64,
    pub cached_count: i64,
    pub matched_count: i64,
    pub duration_ms: f64,
    pub syncing: bool,
    pub source_url: Option<String>,
    /// 'spotify' | 'youtube' | null (criada no app)
    pub source: Option<String>,
    pub icon: Option<String>,
    pub covers: Vec<String>,
    pub available_ids: Option<Vec<String>>,
    pub synced_at: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlaylistDetail {
    #[serde(flatten)]
    pub base: Playlist,
    #[serde(default)]
    pub queued: i64,
    #[serde(default)]
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub existing: Option<bool>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct LiveJob {
    pub track_ids: Vec<String>,
    pub progress: Option<f64>,
    pub cached: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct PlaylistCounts {
    pub cached: i64,
    pub queued: i64,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct LiveUpdate {
    pub now: f64,
    pub active: Vec<LiveJob>,
    pub done: Vec<LiveJob>,
    pub playlists: HashMap<String, PlaylistCounts>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Home {
    pub user: String,
    pub playlists: Vec<Playlist>,
    pub recent_playlists: Vec<Playlist>,
    pub recent_tracks: Vec<Track>,
    pub liked_count: i64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Candidate {
    pub video_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub thumbnail: Option<String>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub score: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DownloadJob {
    pub video_id: String,
    pub state: String,
    pub progress: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StorageInfo {
    pub available: bool,
    pub path: String,
    pub total_bytes: Option<f64>,
    pub free_bytes: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CacheInfo {
    pub files: i64,
    pub bytes: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Downloads {
    pub active: Vec<DownloadJob>,
    pub queued: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct YoutubeInfo {
    pub client: String,
    pub fallback_active: bool,
    pub last_error: Option<String>,
    pub last_error_at: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SystemInfo {
    pub version: String,
    pub user: String,
    pub role: String,
    pub storage: StorageInfo,
    pub cache: CacheInfo,
    pub downloads: Downloads,
    pub ytdlp: String,
    pub js_runtime: bool,
    pub youtube: YoutubeInfo,
}

#[derive(Clone, Debug, Deserialize)]
pub struct LiveStatus {
    pub status: TrackStatus,
    #[serde(default)]
    pub progress: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SearchResult {
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccessToken {
    pub id: i64,
    pub name: String,
    pub hint: String,
    pub created_by: Option<String>,
    pub created_at: f64,
    pub last_used_at: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    pub name: String,
    pub role: String,
    pub files: i64,
    pub bytes: f64,
    pub playlists: i64,
    pub likes: i64,
    pub last_used_at: Option<f64>,
    pub tokens: Vec<AccessToken>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PersonDetail {
    pub name: String,
    pub playlists: Vec<Playlist>,
    pub recent_tracks: Vec<Track>,
    pub saved_tracks: Vec<Track>,
    pub tokens: Vec<AccessToken>,
}

/// /api/admin/queue: fila de "salvar tudo no servidor" de todo mundo (só admin)
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AdminQueueItem {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub image: Option<String>,
    /// quem pôs na fila
    pub owner: Option<String>,
    pub downloading: bool,
    pub progress: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AdminQueue {
    pub queued: i64,
    /// downloads rodando agora no servidor (inclusive o que alguém está ouvindo)
    pub downloading: i64,
    pub saved_total: i64,
    pub saved_bytes: f64,
    pub items: Vec<AdminQueueItem>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CatalogPlaylist {
    pub id: String,
    pub name: String,
    pub owner: String,
    pub count: Option<i64>,
    pub image: Option<String>,
    pub image_small: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CatalogPlaylistDetail {
    pub id: String,
    pub name: String,
    pub owner: String,
    pub image: Option<String>,
    pub image_small: Option<String>,
    pub color: Option<String>,
    pub track_count: i64,
    pub duration_ms: f64,
    pub url: String,
    pub saved_id: Option<String>,
    pub tracks: Vec<Track>,
}

/// Artista do YouTube Music (busca, "Fãs também curtem", resolve).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtistSummary {
    pub id: String,
    pub name: String,
    /// já formatado ("1.8M"); na busca costuma vir null
    pub subscribers: Option<String>,
    pub image: Option<String>,
    pub image_small: Option<String>,
}

/// Álbum ou single: o id é de playlist do YouTube Music (abre na tela de playlist do catálogo).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtistRelease {
    pub id: String,
    pub name: String,
    pub year: Option<String>,
    /// 'album' | 'single'
    #[serde(rename = "type")]
    pub kind: String,
    pub explicit: bool,
    pub image: Option<String>,
    pub image_small: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtistDetail {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub subscribers: Option<String>,
    pub monthly_listeners: Option<String>,
    pub image: Option<String>,
    pub image_small: Option<String>,
    pub color: Option<String>,
    pub url: Option<String>,
    /// "Ver todas as músicas": playlist do catálogo com tudo do artista
    pub songs_playlist_id: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub top_tracks: Vec<Track>,
    #[serde(deserialize_with = "nullable")]
    pub albums: Vec<ArtistRelease>,
    #[serde(deserialize_with = "nullable")]
    pub singles: Vec<ArtistRelease>,
    #[serde(deserialize_with = "nullable")]
    pub related: Vec<ArtistSummary>,
    /// a pessoa segue este artista (servidor antigo não manda: false)
    pub followed: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Freed {
    pub deleted_files: i64,
    pub freed_bytes: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CreatedAccess {
    pub name: String,
    pub token: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Queued {
    pub queued: i64,
    pub removed: i64,
}

// ── erros ─────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, PartialEq)]
pub struct ApiError {
    pub code: String,
    pub message: String,
    pub status: u16,
    /// dados extras do servidor (ex.: `name` no erro de nome repetido)
    pub detail: Value,
}

impl ApiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into(), status: 0, detail: Value::Null }
    }
    fn network() -> Self {
        Self::new("network", "Sem conexão com o servidor.")
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

// ── transporte ────────────────────────────────────────────────────────────────

static TOKEN: RwLock<String> = RwLock::new(String::new());

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60))
        .user_agent(concat!("Escutify-Desktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("http client")
});

pub fn client() -> &'static reqwest::Client {
    &CLIENT
}

pub fn configure(token: &str) {
    *TOKEN.write().unwrap() = token.trim().to_string();
}

pub fn token() -> String {
    TOKEN.read().unwrap().clone()
}

/// Acha o token num texto colado (ex.: a mensagem inteira do WhatsApp).
pub fn extract_token(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut i = 0;
    while let Some(pos) = text[i..].find("esc_") {
        let start = i + pos;
        let mut end = start + 4;
        while end < bytes.len() && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_' || bytes[end] == b'-') {
            end += 1;
        }
        if end - start - 4 >= 20 {
            return text[start..end].to_string();
        }
        i = start + 4;
    }
    text.trim().to_string()
}

pub fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// URL que o player abre. O `<audio>` não manda header, então o token vai em `?t=`.
pub fn stream_url(track_id: &str) -> String {
    format!("{SERVER}/api/tracks/{track_id}/stream?t={}", encode(&token()))
}

/// Prévia de uma versão (tela "Escolher versão"): toca sem salvar no servidor.
pub fn preview_url(video_id: &str) -> String {
    format!("{SERVER}/api/preview/{video_id}?t={}", encode(&token()))
}

async fn request<T>(method: Method, path: String, body: Option<Value>, timeout_ms: u64, token: Option<String>) -> ApiResult<T>
where
    T: DeserializeOwned + Send + 'static,
{
    let token = token.unwrap_or_else(self::token);
    rt::bg(async move {
        let mut req = CLIENT
            .request(method, format!("{SERVER}{path}"))
            .timeout(Duration::from_millis(timeout_ms))
            .header("Accept", "application/json")
            .bearer_auth(token);
        if let Some(body) = body {
            req = req.json(&body);
        }
        let response = req.send().await.map_err(|_| ApiError::network())?;
        let status = response.status().as_u16();
        let bytes = response.bytes().await.map_err(|_| ApiError::network())?;
        if (200..300).contains(&status) {
            if status == 204 || bytes.is_empty() {
                return serde_json::from_value(Value::Null).map_err(|_| ApiError::new("parse", "Resposta inesperada do servidor."));
            }
            return serde_json::from_slice(&bytes).map_err(|_| ApiError::new("parse", "Resposta inesperada do servidor."));
        }
        // corpo vazio ou não-JSON (ex.: página de erro do nginx)
        let parsed: Option<Value> = serde_json::from_slice(&bytes).ok();
        if let Some(detail) = parsed.as_ref().and_then(|b| b.get("detail")).filter(|d| d.is_object()) {
            return Err(ApiError {
                code: detail.get("code").and_then(Value::as_str).unwrap_or("error").to_string(),
                message: detail.get("message").and_then(Value::as_str).unwrap_or("Erro no servidor.").to_string(),
                status,
                detail: detail.clone(),
            });
        }
        Err(ApiError { code: "http".into(), message: format!("O servidor respondeu {status}."), status, detail: Value::Null })
    })
    .await
}

async fn get<T: DeserializeOwned + Send + 'static>(path: String, timeout_ms: u64) -> ApiResult<T> {
    request(Method::GET, path, None, timeout_ms, None).await
}

async fn send<T: DeserializeOwned + Send + 'static>(method: Method, path: String, body: Option<Value>, timeout_ms: u64) -> ApiResult<T> {
    request(method, path, body, timeout_ms, None).await
}

const T: u64 = 20_000;

/// resposta à pergunta de nome repetido
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NameChoice {
    pub name: Option<String>,
    pub allow_duplicate_name: bool,
}

impl NameChoice {
    /// Como o JSON.stringify do app: campo sem valor não vai no corpo.
    fn apply(&self, mut body: Value) -> Value {
        if let Some(name) = &self.name {
            body["name"] = Value::String(name.clone());
        }
        if self.allow_duplicate_name {
            body["allow_duplicate_name"] = Value::Bool(true);
        }
        body
    }
}

// ── rotas ─────────────────────────────────────────────────────────────────────

/// testa o token antes de salvar
pub async fn check(access_token: String) -> ApiResult<SystemInfo> {
    request(Method::GET, "/api/system".into(), None, 15_000, Some(access_token.trim().to_string())).await
}
pub async fn system() -> ApiResult<SystemInfo> {
    get("/api/system".into(), T).await
}
pub async fn home() -> ApiResult<Home> {
    get("/api/home".into(), T).await
}
pub async fn playlists() -> ApiResult<Vec<Playlist>> {
    get("/api/playlists".into(), T).await
}
pub async fn playlist(id: String) -> ApiResult<PlaylistDetail> {
    get(format!("/api/playlists/{id}"), T).await
}
/// nome repetido → ApiError 'name_exists' (perguntar: `name` novo ou `allow_duplicate_name`)
pub async fn import_playlist(url: String, choice: NameChoice) -> ApiResult<PlaylistDetail> {
    let body = choice.apply(json!({"url": url}));
    send(Method::POST, "/api/playlists".into(), Some(body), 45_000).await
}
pub async fn create_playlist(name: String, icon: String, choice: NameChoice) -> ApiResult<PlaylistDetail> {
    let body = choice.apply(json!({"name": name, "icon": icon}));
    send(Method::POST, "/api/playlists/new".into(), Some(body), T).await
}
#[derive(Deserialize)]
pub struct Renamed {
    pub name: String,
}
pub async fn rename_playlist(id: String, name: String) -> ApiResult<Renamed> {
    send(Method::PATCH, format!("/api/playlists/{id}"), Some(json!({"name": name})), T).await
}
pub async fn catalog_playlists(q: String) -> ApiResult<Vec<CatalogPlaylist>> {
    get(format!("/api/catalog/playlists?q={}", encode(&q)), 25_000).await
}
pub async fn catalog_playlist(id: String) -> ApiResult<CatalogPlaylistDetail> {
    get(format!("/api/catalog/playlists/{id}"), 45_000).await
}
pub async fn catalog_playlist_download(id: String) -> ApiResult<Queued> {
    send(Method::POST, format!("/api/catalog/playlists/{id}/download"), None, 45_000).await
}
/// aba "Artistas" da busca (menos de 2 letras: [] sem ir ao YouTube)
pub async fn catalog_artists(q: String) -> ApiResult<Vec<ArtistSummary>> {
    get(format!("/api/catalog/artists?q={}", encode(&q)), 25_000).await
}
/// cada página é uma ida ao YouTube Music: só quando a pessoa abre
pub async fn catalog_artist(id: String) -> ApiResult<ArtistDetail> {
    get(format!("/api/catalog/artists/{}", encode(&id)), 45_000).await
}
/// nome → artista do catálogo (primeiro resultado); 404 'not_found' se não achar
pub async fn resolve_artist(name: String) -> ApiResult<ArtistSummary> {
    get(format!("/api/catalog/artists/resolve?name={}", encode(&name)), 25_000).await
}
pub async fn add_to_playlist(playlist_id: String, track_id: String) -> ApiResult<Value> {
    send(Method::POST, format!("/api/playlists/{playlist_id}/tracks"), Some(json!({"track_id": track_id})), T).await
}
pub async fn remove_from_playlist(playlist_id: String, track_id: String) -> ApiResult<Value> {
    send(Method::DELETE, format!("/api/playlists/{playlist_id}/tracks/{track_id}"), None, T).await
}
pub async fn library_tracks() -> ApiResult<Vec<Track>> {
    get("/api/library/tracks".into(), T).await
}
/// as 20 últimas tocadas que não estão em playlist nem curtidas
pub async fn last_played() -> ApiResult<Vec<Track>> {
    get("/api/last-played".into(), T).await
}
pub async fn live(since: f64) -> ApiResult<LiveUpdate> {
    get(format!("/api/live?since={since}"), 10_000).await
}
/// audio 'delete' também apaga as músicas dela que ninguém mais usa
pub async fn delete_playlist(id: String, audio: &'static str) -> ApiResult<Freed> {
    send(Method::DELETE, format!("/api/playlists/{id}?audio={audio}"), None, T).await
}
pub async fn delete_audio(track_id: String) -> ApiResult<Freed> {
    send(Method::DELETE, format!("/api/tracks/{track_id}/audio"), None, T).await
}
pub async fn download_playlist(id: String) -> ApiResult<Queued> {
    send(Method::POST, format!("/api/playlists/{id}/download"), None, T).await
}
pub async fn cancel_playlist_download(id: String) -> ApiResult<Queued> {
    send(Method::DELETE, format!("/api/playlists/{id}/download"), None, T).await
}
pub async fn cancel_downloads() -> ApiResult<Queued> {
    send(Method::DELETE, "/api/downloads".into(), None, T).await
}
/// qualquer música do YouTube Music por nome
pub async fn catalog(q: String) -> ApiResult<Vec<Track>> {
    get(format!("/api/catalog/search?q={}", encode(&q)), 25_000).await
}
pub async fn status(ids: Vec<String>) -> ApiResult<HashMap<String, LiveStatus>> {
    send(Method::POST, "/api/tracks/status".into(), Some(json!({"ids": ids})), T).await
}
pub async fn like(id: String, liked: bool) -> ApiResult<Value> {
    send(Method::PUT, format!("/api/tracks/{id}/like"), Some(json!({"liked": liked})), T).await
}
pub async fn likes() -> ApiResult<Vec<Track>> {
    get("/api/likes".into(), T).await
}
/// artistas seguidos (aba Artistas da biblioteca), do mais recente ao mais antigo
pub async fn followed_artists() -> ApiResult<Vec<ArtistSummary>> {
    match get("/api/artists/followed".into(), T).await {
        // servidor antigo, sem a rota: nenhum
        Err(err) if err.status == 404 => Ok(vec![]),
        other => other,
    }
}
/// seguir/deixar de seguir (o servidor consulta o artista no YouTube Music: pode demorar)
pub async fn follow_artist(id: String, followed: bool) -> ApiResult<Value> {
    send(Method::PUT, format!("/api/artists/{}/follow", encode(&id)), Some(json!({"followed": followed})), 45_000).await
}
pub async fn search(q: String) -> ApiResult<SearchResult> {
    get(format!("/api/search?q={}", encode(&q)), T).await
}
pub async fn candidates(id: String, refresh: bool) -> ApiResult<Vec<Candidate>> {
    get(format!("/api/tracks/{id}/candidates{}", if refresh { "?refresh=true" } else { "" }), 40_000).await
}
pub async fn set_match(id: String, video: String) -> ApiResult<Track> {
    send(Method::PUT, format!("/api/tracks/{id}/match"), Some(json!({"video": video})), 30_000).await
}
/// loja de apps: versão mais nova do app (app.cutwise.site/escutify; não manda o login do Escutify)
pub const STORE: &str = "https://app.cutwise.site/escutify";
/// pasta da loja: desktop/ (.exe do Windows) ou linux/ (executável único do Linux)
const STORE_PLATFORM: &str = if cfg!(windows) { "desktop" } else { "linux" };

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct StoreLatest {
    pub version: Option<String>,
    pub sha256: Option<String>,
    pub download: Option<String>,
}

pub async fn store_latest() -> Result<StoreLatest, String> {
    let r = client()
        .get(format!("{STORE}/api/latest?platform={STORE_PLATFORM}"))
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("loja respondeu {}", r.status()));
    }
    r.json().await.map_err(|e| e.to_string())
}

/// "Rádio" da música (YouTube Music): a própria música e as parecidas.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RadioDetail {
    pub id: String,
    pub name: String,
    pub seed: Track,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub image_small: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    /// parecidas, sem a própria música
    #[serde(default)]
    pub tracks: Vec<Track>,
}

/// "Rádio" da música: as parecidas, como o "Iniciar rádio" do YouTube Music.
pub async fn radio(track_id: String) -> ApiResult<RadioDetail> {
    get(format!("/api/catalog/radio/{}", encode(&track_id)), 45_000).await
}

// ── estado do player (o último de qualquer aparelho: desktop, celular, web) ──

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlayerSource {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlayerStateBody {
    pub track_ids: Vec<String>,
    pub index: usize,
    /// segundos na música atual
    pub position: f64,
    pub playing: bool,
    pub source: Option<PlayerSource>,
    pub shuffle: bool,
    /// "off" | "all" | "one"
    pub repeat: String,
    pub auto_ids: Vec<String>,
    pub device: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PlayerState {
    /// segundos (relógio do servidor)
    pub updated_at: f64,
    pub index: usize,
    #[serde(default)]
    pub position: f64,
    #[serde(default)]
    pub playing: bool,
    #[serde(default)]
    pub source: Option<PlayerSource>,
    #[serde(default)]
    pub shuffle: bool,
    #[serde(default)]
    pub repeat: String,
    #[serde(default)]
    pub auto_ids: Vec<String>,
    pub tracks: Vec<Track>,
}

/// `None`: nunca tocou nada.
pub async fn player_state() -> ApiResult<Option<PlayerState>> {
    get("/api/player/state".into(), 10_000).await
}

/// Manda o estado do player (em segundo plano; falhou, vai no próximo).
pub fn put_player_state(body: PlayerStateBody) {
    let token = token();
    rt::fire(async move {
        let _ = CLIENT
            .put(format!("{SERVER}/api/player/state"))
            .bearer_auth(token)
            .json(&body)
            .timeout(Duration::from_secs(15))
            .send()
            .await;
    });
}

/// "tocou" (histórico) e "pré-carregar" (a próxima já começa a baixar no servidor)
pub fn post_played(track_id: String, playlist_id: Option<String>) {
    let token = token();
    rt::fire(async move {
        let _ = CLIENT
            .post(format!("{SERVER}/api/tracks/{track_id}/played"))
            .bearer_auth(token)
            .json(&json!({"playlist_id": playlist_id}))
            .timeout(Duration::from_secs(20))
            .send()
            .await;
    });
}
pub fn post_prefetch(track_id: String) {
    let token = token();
    rt::fire(async move {
        let _ = CLIENT
            .post(format!("{SERVER}/api/tracks/{track_id}/prefetch"))
            .bearer_auth(token)
            .json(&json!({}))
            .timeout(Duration::from_secs(20))
            .send()
            .await;
    });
}

/// Depois de um erro do player, pergunta ao servidor o motivo (o `<audio>` só vê "falhou").
pub async fn explain_playback_error(track_id: String) -> Option<String> {
    let token = token();
    rt::bg(async move {
        let response = CLIENT
            .get(format!("{SERVER}/api/tracks/{track_id}/stream"))
            .bearer_auth(token)
            .header("Range", "bytes=0-0")
            .timeout(Duration::from_secs(70))
            .send()
            .await;
        match response {
            Err(_) => Some("Sem conexão com o servidor.".to_string()),
            Ok(r) if r.status().is_success() => None,
            Ok(r) => {
                let body: Value = r.json().await.ok()?;
                body.get("detail")?.get("message")?.as_str().map(str::to_string)
            }
        }
    })
    .await
}

// ── só admin ──

pub async fn people() -> ApiResult<Vec<Person>> {
    get("/api/admin/people".into(), T).await
}
pub async fn person(name: String) -> ApiResult<PersonDetail> {
    get(format!("/api/admin/people/{}", encode(&name)), T).await
}
pub async fn create_access(name: String) -> ApiResult<CreatedAccess> {
    send(Method::POST, "/api/admin/tokens".into(), Some(json!({"name": name})), T).await
}
pub async fn revoke_access(id: i64) -> ApiResult<()> {
    send(Method::DELETE, format!("/api/admin/tokens/{id}"), None, T).await
}
pub async fn regenerate_access(name: String) -> ApiResult<CreatedAccess> {
    send(Method::POST, format!("/api/admin/people/{}/token", encode(&name)), None, T).await
}
pub async fn delete_person(name: String, media: &'static str) -> ApiResult<Freed> {
    send(Method::DELETE, format!("/api/admin/people/{}?media={media}", encode(&name)), None, T).await
}
pub async fn delete_person_playlist(name: String, id: String, audio: &'static str) -> ApiResult<Freed> {
    send(Method::DELETE, format!("/api/admin/people/{}/playlists/{id}?audio={audio}", encode(&name)), None, T).await
}
/// fila de "salvar tudo no servidor" de todo mundo
pub async fn admin_queue() -> ApiResult<AdminQueue> {
    get("/api/admin/queue".into(), 10_000).await
}
pub async fn remove_from_queue(track_id: String) -> ApiResult<Queued> {
    send(Method::DELETE, format!("/api/admin/queue/{}", encode(&track_id)), None, T).await
}
pub async fn clear_queue() -> ApiResult<Queued> {
    send(Method::DELETE, "/api/admin/queue".into(), None, T).await
}
