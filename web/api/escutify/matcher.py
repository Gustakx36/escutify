"""Encontra a gravação certa de uma faixa do Spotify no YouTube Music.

Busca primeiro na aba "Músicas" (gravações oficiais de estúdio, com capa do
álbum); se nada convencer, tenta "Vídeos". Cada candidato recebe uma nota por
título, artista e duração, com penalidade para versões ao vivo/cover/remix/etc.
quando a faixa original não é uma dessas versões.

Tudo aqui é síncrono (ytmusicapi usa requests): rode em thread.
"""

from __future__ import annotations

import logging
import re
import threading
from typing import Any

from rapidfuzz import fuzz
from ytmusicapi import YTMusic

from .text import normalize, split_artists

log = logging.getLogger("escutify.matcher")

ACCEPT_SCORE = 0.62
# abaixo disso o match é aceito mas marcado como "versão incerta" no app,
# e a busca também olha a aba de vídeos
CONFIDENT_SCORE = 0.85
MAX_CANDIDATES = 6

_BRACKET_NOISE = re.compile(
    r"\s*[\(\[][^)\]]*\b(feat|ft|with|com|remaster(?:ed)?|deluxe|bonus|single version|album version|"
    r"radio edit|explicit|clean|original mix|from)\b[^)\]]*[\)\]]",
    re.I,
)
_DASH_NOISE = re.compile(
    r"\s+-\s+[^-]*\b(remaster(?:ed)?|radio edit|single version|album version|mono|stereo|from)\b.*$", re.I
)
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|featuring)\s+.*$", re.I)

PENALTY_WORDS = (
    "live", "ao vivo", "en vivo", "cover", "karaoke", "instrumental", "remix", "sped up", "speed up",
    "slowed", "reverb", "8d", "nightcore", "acoustic", "acustico", "bass boosted", "mashup", "tribute",
    "piano version", "reaction", "extended", "loop", "1 hour",
)

_YT_ID_RE = re.compile(r"(?:v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})")
_YT_PLAYLIST_RE = re.compile(r"[?&]list=([A-Za-z0-9_-]{10,})")
_YT_BARE_PLAYLIST_RE = re.compile(r"^(?:VL)?((?:PL|OLAK5uy_|RDCLAK|UU|LL|FL)[A-Za-z0-9_-]{8,})$")
_BARE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_CHANNEL_ID_RE = re.compile(r"^UC[A-Za-z0-9_-]{22}$")


def clean_title(title: str) -> str:
    title = _BRACKET_NOISE.sub("", title)
    title = _DASH_NOISE.sub("", title)
    title = _FEAT.sub("", title)
    return title.strip() or title


def parse_video_id(text: str) -> str | None:
    text = text.strip()
    if _BARE_ID_RE.match(text):
        return text
    match = _YT_ID_RE.search(text)
    return match.group(1) if match else None


def parse_playlist_id(text: str) -> str | None:
    """Link/ID de playlist do YouTube ou YouTube Music ('…playlist?list=PL…', 'PL…')."""
    text = text.strip().removeprefix("yt:")
    match = _YT_PLAYLIST_RE.search(text) or _YT_BARE_PLAYLIST_RE.match(text)
    return match.group(1) if match else None


def is_channel_id(text: str) -> bool:
    """Id de artista (canal) do YouTube Music: 'UC' + 22 caracteres."""
    return bool(_CHANNEL_ID_RE.match(text))


def artist_refs(artists: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Artistas de um item do YouTube Music → [{name, id}] (id só se for um canal de artista)."""
    return [{"name": a["name"], "id": a["id"] if is_channel_id(a.get("id") or "") else None}
            for a in artists or [] if a.get("name")]


def _thumb(item: dict[str, Any]) -> str | None:
    thumbs = item.get("thumbnails") or []
    return thumbs[-1]["url"] if thumbs else None


def _artist_summary(item: dict[str, Any]) -> dict[str, Any] | None:
    channel_id = item.get("browseId") or ""
    if not is_channel_id(channel_id):
        return None
    return {
        "id": channel_id,
        "name": item.get("artist") or item.get("title") or "",
        "subscribers": item.get("subscribers"),
        "thumbnail": _thumb(item),
    }


def _release(item: dict[str, Any], kind: str) -> dict[str, Any] | None:
    """Álbum/single da página do artista; abre como playlist do catálogo (audioPlaylistId)."""
    playlist_id = item.get("audioPlaylistId")
    if not playlist_id:
        return None
    return {
        "id": playlist_id,
        "title": item.get("title") or "",
        "year": item.get("year"),
        "type": kind,
        "explicit": bool(item.get("isExplicit")),
        "thumbnail": _thumb(item),
    }


def _song(item: dict[str, Any], kind: str = "song") -> dict[str, Any] | None:
    video_id = item.get("videoId")
    if not video_id:
        return None
    thumbs = item.get("thumbnails") or []
    return {
        "video_id": video_id,
        "title": item.get("title") or "",
        "artist": ", ".join(a["name"] for a in item.get("artists") or [] if a.get("name")),
        "artists": artist_refs(item.get("artists")),
        "album": (item.get("album") or {}).get("name"),
        "duration": item.get("duration_seconds"),
        "explicit": item.get("isExplicit"),
        "thumbnail": thumbs[-1]["url"] if thumbs else None,
        "kind": kind,
    }


def _clock_seconds(text: str | None) -> int | None:
    """'3:32' / '1:02:10' → segundos."""
    if not text:
        return None
    try:
        seconds = 0
        for part in text.split(":"):
            seconds = seconds * 60 + int(part)
        return seconds
    except ValueError:
        return None


def _watch_song(item: dict[str, Any]) -> dict[str, Any] | None:
    """Item da fila de "rádio" do YouTube Music (get_watch_playlist) → mesmo formato de `_song`."""
    video_id = item.get("videoId")
    if not video_id:
        return None
    thumbs = item.get("thumbnail") or item.get("thumbnails") or []
    return {
        "video_id": video_id,
        "title": item.get("title") or "",
        "artist": ", ".join(a["name"] for a in item.get("artists") or [] if a.get("name")),
        "artists": artist_refs(item.get("artists")),
        "album": (item.get("album") or {}).get("name"),
        "duration": _clock_seconds(item.get("length")),
        "explicit": item.get("isExplicit"),
        "thumbnail": thumbs[-1]["url"] if thumbs else None,
        "kind": "song" if item.get("videoType") in (None, "MUSIC_VIDEO_TYPE_ATV") else "video",
    }


def _has_word(haystack: str, word: str) -> bool:
    return f" {word} " in f" {haystack} "


def score_candidate(title: str, artist: str, duration_ms: int | None, explicit: bool,
                    cand: dict[str, Any]) -> float:
    t_title = normalize(clean_title(title))
    c_title = normalize(clean_title(cand["title"]))
    # token_set sozinho dá 100 para "Lean On" x "Lean On Me"; a média com
    # token_sort pune palavras sobrando
    title_score = (fuzz.token_set_ratio(t_title, c_title) + fuzz.token_sort_ratio(t_title, c_title)) / 200

    artists = [normalize(a) for a in split_artists(artist)] or [normalize(artist)]
    haystack = f"{normalize(cand.get('artist'))} {normalize(cand['title'])}"
    hits = [a for a in artists if a and (_has_word(haystack, a) or fuzz.partial_ratio(a, haystack) >= 92)]
    artist_score = len(hits) / len(artists)
    if artists[0] in hits:
        artist_score = max(artist_score, 0.8)

    diff: float | None = None
    if duration_ms and cand.get("duration"):
        diff = abs(duration_ms / 1000 - cand["duration"])
        duration_score = 1.0 if diff <= 3 else max(0.0, 1 - (diff - 3) / 22)
    else:
        duration_score = 0.4

    score = 0.40 * title_score + 0.30 * artist_score + 0.30 * duration_score
    if cand.get("kind") == "song":
        score += 0.05
    if not hits:
        score -= 0.1
    # versão diferente nos dois sentidos: candidato "ao vivo" para original de
    # estúdio, ou candidato normal quando a faixa original é "slowed"
    original = normalize(title)
    candidate_full = normalize(cand["title"])
    penalties = sum(1 for w in PENALTY_WORDS if _has_word(candidate_full, w) != _has_word(original, w))
    score -= min(penalties, 2) * 0.3
    if explicit and cand.get("explicit") is False:
        score -= 0.04
    if diff is not None and diff > 60:
        score -= 0.4
    return round(score, 4)


class Matcher:
    def __init__(self, ytdlp_opts: dict[str, Any] | None = None):
        self._local = threading.local()
        self._ytdlp_opts = ytdlp_opts or {}

    def _client(self) -> YTMusic:
        client = getattr(self._local, "client", None)
        if client is None:
            client = self._local.client = YTMusic()
        return client

    def _search_ytmusic(self, query: str, kind: str, limit: int) -> list[dict[str, Any]]:
        results = self._client().search(query, filter="songs" if kind == "song" else "videos", limit=limit)
        return [c for c in (_song(item, kind) for item in results) if c][:limit]

    def _search_ytdlp(self, query: str, limit: int) -> list[dict[str, Any]]:
        """Plano B se a API interna do YouTube Music mudar e o ytmusicapi quebrar."""
        from yt_dlp import YoutubeDL

        opts = {**self._ytdlp_opts, "extract_flat": "in_playlist", "quiet": True, "skip_download": True}
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(f"ytsearch{limit}:{query}", download=False) or {}
        return [{
            "video_id": e["id"],
            "title": e.get("title") or "",
            "artist": e.get("channel") or e.get("uploader") or "",
            "album": None,
            "duration": int(e["duration"]) if e.get("duration") else None,
            "explicit": None,
            "thumbnail": f"https://i.ytimg.com/vi/{e['id']}/hqdefault.jpg",
            "kind": "video",
        } for e in info.get("entries") or [] if e.get("id")]

    def find(self, title: str, artist: str, duration_ms: int | None,
             explicit: bool) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
        """Retorna (melhor candidato aceito ou None, candidatos ordenados com nota)."""
        artists = split_artists(artist)
        primary = artists[0] if artists else artist
        base_title = clean_title(title)

        def rank(cands: list[dict[str, Any]]) -> list[dict[str, Any]]:
            unique = {c["video_id"]: c for c in reversed(cands)}
            for c in unique.values():
                c["score"] = score_candidate(title, artist, duration_ms, explicit, c)
            return sorted(unique.values(), key=lambda c: c["score"], reverse=True)

        try:
            ranked = rank(self._search_ytmusic(f"{primary} {base_title}", "song", 8))
            if not ranked or ranked[0]["score"] < CONFIDENT_SCORE:
                ranked = rank(ranked + self._search_ytmusic(f"{artist} {base_title}", "video", 6))
        except Exception as exc:  # ytmusicapi quebrado/bloqueado → yt-dlp
            log.warning("YouTube Music falhou (%s); usando busca do yt-dlp", exc)
            ranked = rank(self._search_ytdlp(f"{artist} - {base_title}", 6))

        top = ranked[:MAX_CANDIDATES]
        best = top[0] if top and top[0]["score"] >= ACCEPT_SCORE else None
        return best, top

    def search_catalog(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        """Busca livre por nome no catálogo do YouTube Music (aba "Músicas")."""
        try:
            return self._search_ytmusic(query, "song", limit)
        except Exception as exc:
            log.warning("YouTube Music falhou na busca '%s' (%s); usando yt-dlp", query, exc)
            return self._search_ytdlp(query, min(limit, 10))

    def search_playlists(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        """Playlists públicas no YouTube Music."""
        results = self._client().search(query, filter="playlists", limit=limit)
        playlists = []
        for item in results:
            browse_id = item.get("browseId") or item.get("playlistId") or ""
            playlist_id = browse_id[2:] if browse_id.startswith("VL") else browse_id
            if not playlist_id:
                continue
            thumbs = item.get("thumbnails") or []
            playlists.append({
                "id": playlist_id,
                "title": item.get("title") or "Playlist",
                "author": item.get("author") or "",
                "count": item.get("itemCount"),
                "thumbnail": thumbs[-1]["url"] if thumbs else None,
            })
        return playlists[:limit]

    def get_playlist(self, playlist_id: str) -> dict[str, Any]:
        """Playlist do YouTube Music com TODAS as músicas (sem o limite de 100 do Spotify)."""
        data = self._client().get_playlist(playlist_id, limit=None)
        author = data.get("author")
        if isinstance(author, dict):
            author = author.get("name")
        tracks = [s for s in (_song(t) for t in data.get("tracks") or []) if s]
        # playlist de álbum (OLAK5uy_…) vem sem capa e sem autor: usa a capa e o artista da 1ª música
        first = next((t for t in tracks if t["thumbnail"]), tracks[0] if tracks else {})
        return {
            "id": playlist_id,
            "title": data.get("title") or "Playlist",
            "author": author or first.get("artist") or "",
            "thumbnail": _thumb(data) or first.get("thumbnail"),
            "tracks": tracks,
        }

    def get_radio(self, video_id: str, limit: int = 50) -> list[dict[str, Any]]:
        """"Rádio" da música no YouTube Music: fila de músicas parecidas (sem a própria)."""
        data = self._client().get_watch_playlist(videoId=video_id, radio=True, limit=limit)
        songs = (_watch_song(t) for t in data.get("tracks") or [])
        unique = {s["video_id"]: s for s in songs if s and s["video_id"] != video_id}
        return list(unique.values())

    def search_artists(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        """Artistas no YouTube Music (aba "Artistas" da busca)."""
        results = self._client().search(query, filter="artists", limit=limit)
        return [a for a in (_artist_summary(item) for item in results) if a][:limit]

    def get_artist(self, channel_id: str) -> dict[str, Any] | None:
        """Página do artista: populares, álbuns, singles e relacionados. None = canal inexistente.
        (Hoje o YouTube Music junta singles em "Álbuns e singles": `singles` costuma vir vazio.)"""
        try:
            data = self._client().get_artist(channel_id)
        except KeyError:  # canal que não existe: a resposta vem sem a página
            return None
        name = data.get("name") or ""
        songs = data.get("songs") or {}
        songs_browse = songs.get("browseId") or ""
        tracks = []
        for item in songs.get("results") or []:
            song = _song(item)
            if song:
                song["artist"] = song["artist"] or name
                song["artists"] = song["artists"] or [{"name": name, "id": channel_id}]
                tracks.append(song)
        return {
            "id": channel_id,
            "name": name,
            "description": data.get("description") or None,
            "subscribers": data.get("subscribers"),
            "monthly_listeners": data.get("monthlyListeners"),
            "thumbnail": _thumb(data),
            # "todas as músicas" é uma playlist do YouTube Music (VL + id)
            "songs_playlist_id": parse_playlist_id(songs_browse) if songs_browse else None,
            "tracks": tracks,
            "albums": [r for r in (_release(a, "album") for a in (data.get("albums") or {}).get("results") or []) if r],
            "singles": [r for r in (_release(a, "single") for a in (data.get("singles") or {}).get("results") or [])
                        if r],
            "related": [a for a in (_artist_summary(r) for r in (data.get("related") or {}).get("results") or [])
                        if a],
        }

    def lookup(self, video_id: str) -> dict[str, Any] | None:
        """Metadados de um vídeo (YouTube Music ou yt-dlp se for só YouTube)."""
        try:
            song = self._client().get_song(video_id)
            details = song.get("videoDetails") or {}
        except Exception as exc:
            log.warning("get_song(%s) falhou: %s", video_id, exc)
            details = {}
        if details.get("videoId"):
            thumbs = (details.get("thumbnail") or {}).get("thumbnails") or []
            return {
                "video_id": video_id,
                "title": details.get("title") or "",
                "artist": details.get("author") or "",
                "album": None,
                "duration": int(details["lengthSeconds"]) if details.get("lengthSeconds") else None,
                "explicit": None,
                "thumbnail": thumbs[-1]["url"] if thumbs else None,
                "kind": "manual",
                "score": None,
            }
        return self._lookup_ytdlp(video_id)

    def _lookup_ytdlp(self, video_id: str) -> dict[str, Any] | None:
        from yt_dlp import YoutubeDL

        opts = {**self._ytdlp_opts, "quiet": True, "skip_download": True}
        try:
            with YoutubeDL(opts) as ydl:
                info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
        except Exception as exc:
            log.warning("yt-dlp lookup(%s) falhou: %s", video_id, exc)
            return None
        if not info:
            return None
        vid = info.get("id") or video_id
        return {
            "video_id": vid,
            "title": info.get("title") or "",
            "artist": info.get("artist") or info.get("channel") or info.get("uploader") or "",
            "album": None,
            "duration": int(info["duration"]) if info.get("duration") else None,
            "explicit": None,
            "thumbnail": info.get("thumbnail") or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "kind": "manual",
            "score": None,
        }
