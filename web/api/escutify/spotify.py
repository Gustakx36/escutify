"""Leitura de playlists PÚBLICAS do Spotify sem login.

- Faixas: widget público de embed (open.spotify.com/embed/playlist/{id}), que
  traz os dados da playlist em JSON (__NEXT_DATA__).
- Capas por faixa: endpoint oficial de oEmbed (open.spotify.com/oembed).

A API oficial (modo Development) deixou de devolver faixas de playlists de
terceiros em fev/2026, por isso o embed é a fonte. Ele não é uma API
documentada: se o Spotify mudar a página, `fetch_playlist` falha com
`parse_error` e só este arquivo precisa de ajuste.
"""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any

import httpx

EMBED_URL = "https://open.spotify.com/embed/playlist/{id}"
OEMBED_URL = "https://open.spotify.com/oembed"
BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
}

_ID_RE = re.compile(r"^[A-Za-z0-9]{22}$")
_PLAYLIST_RE = re.compile(r"playlist[/:]([A-Za-z0-9]{22})")
_NEXT_DATA_RE = re.compile(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', re.S)
_SHORT_LINK_HOSTS = ("spotify.link/", "spotify.app.link/")


class SpotifyError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def parse_playlist_id(text: str) -> str | None:
    """Aceita link (com ?si=, /intl-pt/, /embed/), URI spotify:playlist:… ou o ID puro."""
    text = text.strip()
    if _ID_RE.match(text):
        return text
    match = _PLAYLIST_RE.search(text)
    return match.group(1) if match else None


async def resolve_playlist_id(client: httpx.AsyncClient, text: str) -> str:
    playlist_id = parse_playlist_id(text)
    if playlist_id:
        return playlist_id
    if any(host in text for host in _SHORT_LINK_HOSTS):
        # links curtos do app (spotify.link/…) redirecionam para o open.spotify.com
        response = await client.get(text.strip(), headers=BROWSER_HEADERS, follow_redirects=True)
        playlist_id = parse_playlist_id(str(response.url)) or parse_playlist_id(response.text)
        if playlist_id:
            return playlist_id
    raise SpotifyError("invalid_url", "Isso não parece um link de playlist do Spotify.")


def _rgb_hex(color: dict[str, Any] | None) -> str | None:
    if not color:
        return None
    try:
        return "#{:02x}{:02x}{:02x}".format(color["red"], color["green"], color["blue"])
    except (KeyError, TypeError, ValueError):
        return None


def _entity_from_html(html: str) -> dict[str, Any]:
    match = _NEXT_DATA_RE.search(html)
    if not match:
        raise SpotifyError("parse_error", "Não consegui ler a playlist (o Spotify mudou o embed?).")
    try:
        data = json.loads(match.group(1))
        entity = data["props"]["pageProps"]["state"]["data"]["entity"]
    except (ValueError, KeyError, TypeError) as exc:
        raise SpotifyError("parse_error", "Não consegui ler a playlist (o Spotify mudou o embed?).") from exc
    if not entity or entity.get("type") != "playlist":
        raise SpotifyError("not_found", "Playlist não encontrada. Confira se ela é pública.")
    return entity


def parse_embed(playlist_id: str, html: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    entity = _entity_from_html(html)
    sources = sorted(
        (entity.get("coverArt") or {}).get("sources") or [],
        key=lambda s: s.get("width") or 0,
        reverse=True,
    )
    playlist = {
        "id": playlist_id,
        "name": entity.get("name") or entity.get("title") or "Playlist",
        "owner": entity.get("subtitle"),
        "image": sources[0]["url"] if sources else None,
        "color": _rgb_hex((entity.get("visualIdentity") or {}).get("backgroundBase")),
    }
    tracks: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in entity.get("trackList") or []:
        uri = item.get("uri") or ""
        # ignora episódios de podcast e arquivos locais
        if item.get("entityType", "track") != "track" or not uri.startswith("spotify:track:"):
            continue
        track_id = uri.rsplit(":", 1)[1]
        if track_id in seen:
            continue
        seen.add(track_id)
        tracks.append({
            "id": track_id,
            "title": item.get("title") or "",
            "artist": item.get("subtitle") or "",
            "duration_ms": item.get("duration") or None,
            "explicit": bool(item.get("isExplicit")),
        })
    return playlist, tracks


async def fetch_playlist(client: httpx.AsyncClient, playlist_id: str,
                         retry_delay: float = 1.5) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    # às vezes o embed vem sem as faixas (visto no servidor): tenta mais uma vez
    for attempt in range(2):
        try:
            response = await client.get(EMBED_URL.format(id=playlist_id), headers=BROWSER_HEADERS)
        except httpx.HTTPError as exc:
            if attempt:
                raise SpotifyError("spotify_unreachable", "Não consegui falar com o Spotify agora.") from exc
        else:
            if response.status_code in (400, 404):
                raise SpotifyError("not_found", "Playlist não encontrada. Confira se ela é pública.")
            if response.status_code == 200:
                try:
                    playlist, tracks = parse_embed(playlist_id, response.text)
                except SpotifyError:
                    if attempt:
                        raise
                else:
                    if tracks or attempt:
                        return playlist, tracks
            elif attempt:
                raise SpotifyError("spotify_unreachable", f"O Spotify respondeu {response.status_code}.")
        await asyncio.sleep(retry_delay)
    raise SpotifyError("spotify_unreachable", "Não consegui ler a playlist agora.")


async def track_artwork(client: httpx.AsyncClient, track_id: str) -> str | None:
    """Capa do álbum (300px) pelo oEmbed oficial. None = a faixa não tem capa;
    SpotifyError = falha temporária (tentar de novo depois)."""
    try:
        response = await client.get(
            OEMBED_URL,
            params={"url": f"https://open.spotify.com/track/{track_id}"},
            headers=BROWSER_HEADERS,
        )
    except httpx.HTTPError as exc:
        raise SpotifyError("spotify_unreachable", str(exc)) from exc
    if response.status_code in (400, 404):
        return None
    if response.status_code != 200:
        raise SpotifyError("spotify_unreachable", f"oEmbed respondeu {response.status_code}")
    try:
        return response.json().get("thumbnail_url")
    except ValueError:
        return None
