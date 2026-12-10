"""Regras da biblioteca: importar/sincronizar playlists, achar as músicas no
YouTube, filas de segundo plano e o formato JSON que o app consome."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import aiosqlite
import httpx

from . import artwork, spotify
from .config import Settings
from .db import Database
from .matcher import (ACCEPT_SCORE, CONFIDENT_SCORE, Matcher, is_channel_id, parse_playlist_id as parse_ytm_playlist_id,
                      parse_video_id)
from .media import MediaManager
from .text import normalize, split_artists

log = logging.getLogger("escutify.library")

CATALOG_CACHE_TTL = 15 * 60
ARTIST_CACHE_TTL = 60 * 60  # página de artista muda pouco e cada uma custa uma chamada ao YouTube Music
IMPORT_CACHE_TTL = 5 * 60   # o app pode repetir a importação depois de perguntar o nome
# "Últimas tocadas": lista das 20 mais recentes fora de playlists/curtidas.
# Só uma lista — nada é apagado do servidor automaticamente.
LOOSE_KEEP = 20
CATALOG_MIN_INTERVAL = 1.2


class LibraryError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, extra: dict[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        # dados a mais para o app (ex.: o nome repetido, para perguntar se renomeia)
        self.extra = extra or {}


class _UniqueQueue:
    """Fila que ignora itens já enfileirados."""

    def __init__(self) -> None:
        self.queue: asyncio.Queue[str] = asyncio.Queue()
        self.pending: set[str] = set()

    def put_many(self, items: Iterable[str]) -> int:
        added = 0
        for item in items:
            if item not in self.pending:
                self.pending.add(item)
                self.queue.put_nowait(item)
                added += 1
        return added

    async def get(self) -> str:
        while True:
            item = await self.queue.get()
            if item in self.pending:
                return item
            self.queue.task_done()  # cancelado enquanto esperava na fila

    def done(self, item: str) -> None:
        self.pending.discard(item)
        self.queue.task_done()

    def discard(self, items: Iterable[str]) -> int:
        """Tira itens da fila (o worker pula quando chegar neles)."""
        removed = 0
        for item in items:
            if item in self.pending:
                self.pending.discard(item)
                removed += 1
        return removed

    def clear(self) -> int:
        removed = len(self.pending)
        self.pending.clear()
        return removed

    def __len__(self) -> int:
        return len(self.pending)


class Library:
    def __init__(self, settings: Settings, db: Database, media: MediaManager,
                 matcher: Matcher, http: httpx.AsyncClient):
        self.settings = settings
        self.db = db
        self.media = media
        self.matcher = matcher
        self.http = http
        self._match_queue = _UniqueQueue()
        self._enrich_queue = _UniqueQueue()
        self.bulk_queue = _UniqueQueue()
        self._bulk_owner: dict[str, str] = {}  # faixa → quem pediu "salvar tudo"
        # faixas que viraram "salva" na hora (o áudio já existia por causa de outra faixa):
        # não passam por um download, então o /api/live avisa por aqui
        self.saved_events: deque[tuple[float, str]] = deque(maxlen=500)
        self._match_locks: dict[str, asyncio.Lock] = {}
        self._executor = ThreadPoolExecutor(max_workers=settings.match_workers + 1, thread_name_prefix="match")
        self._tasks: list[asyncio.Task[Any]] = []
        # busca no catálogo: cache por texto + intervalo mínimo entre buscas reais
        self._catalog_cache: dict[str, tuple[float, list[str]]] = {}
        self._playlist_search_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
        self._ytm_playlist_cache: dict[str, tuple[float, dict[str, Any], list[str]]] = {}
        self._artist_search_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
        self._artist_cache: dict[str, tuple[float, dict[str, Any], list[str]]] = {}
        self._radio_cache: dict[str, tuple[float, list[str]]] = {}
        self._import_cache: dict[str, tuple[float, dict[str, Any], list[dict[str, Any]]]] = {}
        self._catalog_lock = asyncio.Lock()
        self._catalog_last = 0.0
        self._background: set[asyncio.Task[Any]] = set()

    async def start(self) -> None:
        self._match_queue.put_many(await self.db.pending_matches())
        self._enrich_queue.put_many(await self.db.tracks_to_enrich())
        for _ in range(self.settings.match_workers):
            self._tasks.append(asyncio.create_task(self._match_worker()))
        self._tasks.append(asyncio.create_task(self._enrich_worker()))
        self._tasks.append(asyncio.create_task(self._bulk_worker()))

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._executor.shutdown(wait=False, cancel_futures=True)

    # ── playlists ──────────────────────────────────────────────────────────────

    async def import_playlist(self, url: str, user: str, name: str | None = None,
                              allow_duplicate_name: bool = False) -> tuple[str, bool]:
        """Importa uma cópia da playlist (Spotify ou YouTube Music) para a pessoa — sem
        vínculo: depois é só dela. Devolve (id, já_existia).

        Se já existe uma playlist dela com o mesmo nome, recusa com `name_exists` (o app
        pergunta: renomear → manda `name`; manter → manda `allow_duplicate_name`)."""
        ytm_id = None if "spotify" in url.lower() else parse_ytm_playlist_id(url)
        source_id = f"yt:{ytm_id}" if ytm_id else None
        try:
            if source_id is None:
                source_id = await spotify.resolve_playlist_id(self.http, url)
            existing = await self.db.find_imported(user, source_id)
            if existing:
                return existing, True
            playlist, tracks = await self._fetch_for_import(source_id)
        except spotify.SpotifyError as exc:
            status = 404 if exc.code == "not_found" else 400 if exc.code == "invalid_url" else 502
            raise LibraryError(exc.code, exc.message, status) from exc
        if not tracks:
            raise LibraryError("empty_playlist", "A playlist está vazia.")
        final_name = " ".join((name or playlist["name"]).split()) or playlist["name"]
        if not allow_duplicate_name and await self.db.has_playlist_named(user, final_name):
            raise LibraryError("name_exists", f"Você já tem uma playlist chamada “{final_name}”.", 409,
                               {"name": final_name})
        playlist_id = await self.db.create_playlist({**playlist, "name": final_name}, tracks, user)
        self._import_cache.pop(source_id, None)
        await self._queue_background_work()
        log.info("%s importou %s: %s (%d faixas)", user, source_id, final_name, len(tracks))
        return playlist_id, False

    async def _fetch_for_import(self, source_id: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        cached = self._import_cache.get(source_id)
        if cached and time.monotonic() - cached[0] < IMPORT_CACHE_TTL:
            return cached[1], cached[2]
        if source_id.startswith("yt:"):
            meta, track_ids = await self.ytm_playlist(source_id[3:])
            rows = {r["id"]: r for r in await self.db.get_tracks(track_ids)}
            playlist = {"id": source_id, "name": meta["title"], "owner": meta["author"],
                        "image": meta["thumbnail"], "color": meta["color"]}
            tracks = [{"id": tid, "title": rows[tid]["title"], "artist": rows[tid]["artist"],
                       "duration_ms": rows[tid]["duration_ms"], "explicit": bool(rows[tid]["explicit"])}
                      for tid in track_ids if tid in rows]
        else:
            playlist, tracks = await spotify.fetch_playlist(self.http, source_id)
        if len(self._import_cache) > 50:
            self._import_cache.clear()
        self._import_cache[source_id] = (time.monotonic(), playlist, tracks)
        return playlist, tracks

    async def create_playlist(self, user: str, name: str, icon: str | None,
                              allow_duplicate_name: bool = False) -> str:
        """Playlist criada no app (vazia), com um ícone até ganhar músicas."""
        final_name = " ".join(name.split())
        if not final_name:
            raise LibraryError("invalid_name", "Dê um nome para a playlist.")
        if not allow_duplicate_name and await self.db.has_playlist_named(user, final_name):
            raise LibraryError("name_exists", f"Você já tem uma playlist chamada “{final_name}”.", 409,
                               {"name": final_name})
        return await self.db.create_empty_playlist(user, final_name, icon)

    async def add_to_playlist(self, playlist_id: str, track_id: str) -> bool:
        added = await self.db.add_playlist_track(playlist_id, track_id)
        if added:
            await self._queue_background_work()  # ainda sem versão no YouTube? procura em segundo plano
        return added

    async def _queue_background_work(self) -> None:
        self._enrich_queue.put_many(await self.db.tracks_to_enrich())
        self._match_queue.put_many(await self.db.pending_matches())

    # ── matching ───────────────────────────────────────────────────────────────

    async def ensure_match(self, track_id: str) -> aiosqlite.Row | None:
        """Garante que a faixa foi procurada no YouTube (roda na hora se preciso)."""
        match = await self.db.get_match(track_id)
        if match is not None and match["status"] != "pending":
            return match
        lock = self._match_locks.setdefault(track_id, asyncio.Lock())
        async with lock:
            match = await self.db.get_match(track_id)
            if match is None or match["status"] == "pending":
                await self._match_now(track_id)
                match = await self.db.get_match(track_id)
        self._match_locks.pop(track_id, None)
        return match

    async def _match_now(self, track_id: str) -> None:
        track = await self.db.get_track(track_id)
        if track is None:
            return
        loop = asyncio.get_running_loop()
        try:
            best, candidates = await loop.run_in_executor(
                self._executor, self.matcher.find,
                track["title"], track["artist"], track["duration_ms"], bool(track["explicit"]),
            )
        except Exception as exc:
            # falha de rede/YouTube: continua "pending" e tenta de novo no próximo play
            log.warning("busca de '%s - %s' falhou: %s", track["artist"], track["title"], exc)
            return
        await self.db.save_match(
            track_id, "matched" if best else "failed", best, candidates,
            None if best else "Nenhum resultado parecido o suficiente",
        )
        if best:
            log.info("match %.2f  %s - %s  →  %s (%s)", best["score"], track["artist"], track["title"],
                     best["title"], best["video_id"])
        else:
            log.info("sem match: %s - %s", track["artist"], track["title"])

    async def candidates(self, track_id: str, refresh: bool = False) -> list[dict[str, Any]]:
        if refresh:
            await self._match_now_keep_manual(track_id)
        match = await self.ensure_match(track_id)
        if match is None:
            raise LibraryError("not_found", "Faixa não encontrada", 404)
        return json.loads(match["candidates"] or "[]")

    async def _match_now_keep_manual(self, track_id: str) -> None:
        current = await self.db.get_match(track_id)
        track = await self.db.get_track(track_id)
        if track is None:
            raise LibraryError("not_found", "Faixa não encontrada", 404)
        loop = asyncio.get_running_loop()
        best, candidates = await loop.run_in_executor(
            self._executor, self.matcher.find,
            track["title"], track["artist"], track["duration_ms"], bool(track["explicit"]),
        )
        if current is not None and current["status"] == "manual":
            # mantém a escolha manual, só atualiza a lista de opções
            kept = {"video_id": current["video_id"], "title": current["video_title"],
                    "artist": current["video_artist"], "duration": current["video_duration"],
                    "album": current["album"], "thumbnail": current["thumbnail"], "score": current["score"]}
            await self.db.save_match(track_id, "manual", kept, candidates)
        else:
            await self.db.save_match(track_id, "matched" if best else "failed", best, candidates)

    async def set_manual_match(self, track_id: str, video_ref: str) -> None:
        video_id = parse_video_id(video_ref)
        if not video_id:
            raise LibraryError("invalid_video", "Link ou ID do YouTube inválido.")
        match = await self.ensure_match(track_id)
        if match is None:
            raise LibraryError("not_found", "Faixa não encontrada", 404)
        candidates = json.loads(match["candidates"] or "[]")
        chosen = next((c for c in candidates if c["video_id"] == video_id), None)
        if chosen is None:
            loop = asyncio.get_running_loop()
            chosen = await loop.run_in_executor(self._executor, self.matcher.lookup, video_id)
            if chosen is None:
                raise LibraryError("invalid_video", "Não encontrei esse vídeo no YouTube.")
        await self.db.save_match(track_id, "manual", chosen, candidates)
        await self.db.move_saved(track_id, video_id)

    async def switch_to_next_candidate(self, track_id: str, bad_video_id: str) -> bool:
        """Quando o vídeo escolhido está indisponível, tenta a próxima melhor opção."""
        match = await self.db.get_match(track_id)
        if match is None or match["status"] == "manual":
            return False
        candidates = json.loads(match["candidates"] or "[]")
        for cand in candidates:
            if cand["video_id"] != bad_video_id and (cand.get("score") or 0) >= ACCEPT_SCORE - 0.1:
                remaining = [c for c in candidates if c["video_id"] != bad_video_id]
                await self.db.save_match(track_id, "matched", cand, remaining)
                log.info("%s: vídeo %s indisponível, trocando para %s", track_id, bad_video_id, cand["video_id"])
                return True
        return False

    # ── busca no catálogo do YouTube Music ─────────────────────────────────────

    async def tracks_for_search_query(self, query: str) -> list[str] | None:
        """Link do YouTube no campo de busca → faixas resolvidas; texto comum → None (busca normal)."""
        text = " ".join(query.split())
        if not text or not parse_video_id(text):
            return None
        return await self.resolve_tracks(text, 5)

    async def resolve_tracks(self, query: str, limit: int = 5) -> list[str]:
        """Link do YouTube → uma faixa; texto → até `limit` opções do catálogo (para o bot Discord)."""
        text = " ".join(query.split())
        if not text:
            return []
        limit = max(1, min(int(limit), 5))
        video_id = parse_video_id(text)
        if video_id:
            loop = asyncio.get_running_loop()
            cand = await loop.run_in_executor(self._executor, self.matcher.lookup, video_id)
            if cand is None:
                raise LibraryError("invalid_video", "Link ou vídeo do YouTube inválido.", 404)
            return await self.db.save_catalog_tracks([cand])
        results = await self._ytmusic(self.matcher.search_catalog, text, limit)
        if not results:
            return []
        ids = await self.db.save_catalog_tracks(results[:limit])
        self._spawn_background(self._color_tracks(ids))
        return ids

    async def catalog_search(self, query: str) -> list[str]:
        """Busca qualquer música por nome. Devolve IDs de faixas tocáveis ('yt_<videoId>')."""
        key = " ".join(query.lower().split())
        if len(key) < 2:
            return []
        cached = self._catalog_cache.get(key)
        if cached and time.monotonic() - cached[0] < CATALOG_CACHE_TTL:
            return cached[1]
        results = await self._ytmusic(self.matcher.search_catalog, query)
        ids = await self.db.save_catalog_tracks(results)
        if len(self._catalog_cache) > 200:
            self._catalog_cache.clear()
        self._catalog_cache[key] = (time.monotonic(), ids)
        self._spawn_background(self._color_tracks(ids))
        return ids

    async def _ytmusic(self, fn: Any, *args: Any) -> Any:
        """Chamada ao YouTube Music no ritmo seguro: uma por vez, com intervalo mínimo
        (buscas em rajada fazem o YouTube marcar o IP do servidor)."""
        async with self._catalog_lock:
            wait = CATALOG_MIN_INTERVAL - (time.monotonic() - self._catalog_last)
            if wait > 0:
                await asyncio.sleep(wait)
            loop = asyncio.get_running_loop()
            try:
                return await loop.run_in_executor(self._executor, fn, *args)
            except Exception as exc:
                raise LibraryError("search_failed", "O YouTube Music não respondeu. Tente de novo.", 502) from exc
            finally:
                self._catalog_last = time.monotonic()

    def _spawn_background(self, coro: Any) -> None:
        task = asyncio.create_task(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    async def search_ytm_playlists(self, query: str) -> list[dict[str, Any]]:
        key = " ".join(query.lower().split())
        if len(key) < 2:
            return []
        cached = self._playlist_search_cache.get(key)
        if cached and time.monotonic() - cached[0] < CATALOG_CACHE_TTL:
            return cached[1]
        found = await self._ytmusic(self.matcher.search_playlists, query)
        if len(self._playlist_search_cache) > 200:
            self._playlist_search_cache.clear()
        self._playlist_search_cache[key] = (time.monotonic(), found)
        return found

    async def ytm_playlist(self, playlist_id: str) -> tuple[dict[str, Any], list[str]]:
        """Playlist do YouTube Music (sem salvar): metadados + ids das faixas tocáveis."""
        cached = self._ytm_playlist_cache.get(playlist_id)
        if cached and time.monotonic() - cached[0] < CATALOG_CACHE_TTL:
            return cached[1], cached[2]
        data = await self._ytmusic(self.matcher.get_playlist, playlist_id)
        track_ids = await self.db.save_catalog_tracks(data["tracks"])
        meta = {
            "id": playlist_id,
            "title": data["title"],
            "author": data["author"],
            "thumbnail": data["thumbnail"],
            "color": await self.color_for(artwork.variants(data["thumbnail"])["small"]),
        }
        if len(self._ytm_playlist_cache) > 50:
            self._ytm_playlist_cache.clear()
        self._ytm_playlist_cache[playlist_id] = (time.monotonic(), meta, track_ids)
        self._spawn_background(self._color_tracks(track_ids))
        return meta, track_ids

    async def search_artists(self, query: str) -> list[dict[str, Any]]:
        key = " ".join(query.lower().split())
        if len(key) < 2:
            return []
        cached = self._artist_search_cache.get(key)
        if cached and time.monotonic() - cached[0] < CATALOG_CACHE_TTL:
            return cached[1]
        found = await self._ytmusic(self.matcher.search_artists, query)
        if len(self._artist_search_cache) > 200:
            self._artist_search_cache.clear()
        self._artist_search_cache[key] = (time.monotonic(), found)
        return found

    async def resolve_artist(self, name: str) -> dict[str, Any] | None:
        """Nome de artista (faixa sem id, ex.: importada do Spotify) → artista do catálogo:
        o de nome igual entre os primeiros resultados, senão o primeiro."""
        found = await self.search_artists(name)
        wanted = normalize(name)
        return next((a for a in found[:5] if normalize(a["name"]) == wanted), found[0] if found else None)

    async def artist(self, channel_id: str) -> tuple[dict[str, Any], list[str]]:
        """Página de artista do YouTube Music: metadados + ids das faixas populares tocáveis."""
        if not is_channel_id(channel_id):
            raise LibraryError("not_found", "Artista não encontrado.", 404)
        cached = self._artist_cache.get(channel_id)
        if cached and time.monotonic() - cached[0] < ARTIST_CACHE_TTL:
            return cached[1], cached[2]
        data = await self._ytmusic(self.matcher.get_artist, channel_id)
        if data is None:
            raise LibraryError("not_found", "Artista não encontrado.", 404)
        track_ids = await self.db.save_catalog_tracks(data["tracks"])
        meta = {k: v for k, v in data.items() if k != "tracks"}
        meta["color"] = await self.color_for(artwork.variants(data["thumbnail"])["small"])
        if len(self._artist_cache) > 100:
            self._artist_cache.clear()
        self._artist_cache[channel_id] = (time.monotonic(), meta, track_ids)
        self._spawn_background(self._color_tracks(track_ids))
        return meta, track_ids

    async def radio(self, track_id: str) -> list[str]:
        """"Rádio" da música (YouTube Music): ids de faixas parecidas, sem a própria.
        Serve para a tela de rádio e para continuar tocando quando a fila acaba."""
        cached = self._radio_cache.get(track_id)
        if cached and time.monotonic() - cached[0] < CATALOG_CACHE_TTL:
            return cached[1]
        match = await self.ensure_match(track_id)
        if match is None or not match["video_id"]:
            raise LibraryError("no_radio", "Essa música ainda não tem versão no YouTube para montar o rádio.", 404)
        results = await self._ytmusic(self.matcher.get_radio, match["video_id"])
        ids = [i for i in await self.db.save_catalog_tracks(results) if i != track_id]
        if len(self._radio_cache) > 200:
            self._radio_cache.clear()
        self._radio_cache[track_id] = (time.monotonic(), ids)
        self._spawn_background(self._color_tracks(ids))
        return ids

    async def queue_tracks_download(self, track_ids: list[str], user: str) -> int:
        """Baixar no servidor sem salvar playlist (ex.: playlist achada na busca)."""
        rows = await self.db.get_tracks(track_ids)
        missing = [r["id"] for r in rows if not r["media_path"]]
        for track_id in missing:
            self._bulk_owner.setdefault(track_id, user)
        return self.bulk_queue.put_many(missing)

    async def _color_tracks(self, track_ids: list[str]) -> None:
        for row in await self.db.tracks_without_color(track_ids):
            try:
                color = await self.color_for(artwork.variants(row["image"])["small"])
                if color:
                    await self.db.set_track_artwork(row["id"], None, color)
            except Exception:
                log.debug("sem cor para %s", row["id"], exc_info=True)

    # ── downloads ──────────────────────────────────────────────────────────────

    async def mark_saved(self, track_id: str, video_id: str) -> None:
        """A faixa foi tocada/baixada: passa a aparecer como salva (não basta o vídeo existir)."""
        if await self.db.mark_saved(track_id, video_id) and await self.db.get_media(video_id) is not None:
            self.saved_events.append((time.time(), track_id))

    async def prefetch(self, track_id: str, user: str) -> None:
        match = await self.ensure_match(track_id)
        if match is None or not match["video_id"]:
            return
        await self.mark_saved(track_id, match["video_id"])
        if await self.media.cached_file(match["video_id"]) is None:
            self.media.ensure_download(match["video_id"], user)

    async def queue_playlist_download(self, playlist_id: str, user: str) -> int:
        track_ids = await self.db.playlist_track_ids(playlist_id)
        rows = await self.db.get_tracks(track_ids)
        missing = [r["id"] for r in rows if not r["media_path"]]
        for track_id in missing:
            self._bulk_owner.setdefault(track_id, user)
        return self.bulk_queue.put_many(missing)

    async def cancel_playlist_download(self, playlist_id: str) -> int:
        """Para o "salvar tudo" desta playlist. A música que já está baixando termina."""
        track_ids = await self.db.playlist_track_ids(playlist_id)
        for track_id in track_ids:
            if track_id in self.bulk_queue.pending:
                self._bulk_owner.pop(track_id, None)
        return self.bulk_queue.discard(track_ids)

    def cancel_user_downloads(self, user: str) -> int:
        mine = [tid for tid, owner in self._bulk_owner.items() if owner == user and tid in self.bulk_queue.pending]
        for track_id in mine:
            self._bulk_owner.pop(track_id, None)
        return self.bulk_queue.discard(mine)

    def queued_for(self, user: str) -> int:
        return sum(1 for tid in self.bulk_queue.pending if self._bulk_owner.get(tid) == user)

    def queued_count(self, track_ids: Iterable[str]) -> int:
        """Quantas faixas ainda estão na fila do "salvar tudo" (incluindo a que baixa agora)."""
        pending = self.bulk_queue.pending
        return sum(1 for tid in track_ids if tid in pending)

    # ── workers de segundo plano ───────────────────────────────────────────────

    async def _match_worker(self) -> None:
        while True:
            track_id = await self._match_queue.get()
            try:
                await self.ensure_match(track_id)
            except Exception:
                log.exception("erro no match de %s", track_id)
            finally:
                self._match_queue.done(track_id)
            await asyncio.sleep(self.settings.match_interval)

    async def _enrich_worker(self) -> None:
        """Capa de cada faixa (oEmbed oficial) + cor predominante, 4 por vez."""
        while True:
            batch = [await self._enrich_queue.get()]
            while len(batch) < 4 and not self._enrich_queue.queue.empty():
                batch.append(self._enrich_queue.queue.get_nowait())
            await asyncio.gather(*(self._enrich(track_id) for track_id in batch))
            for track_id in batch:
                self._enrich_queue.done(track_id)

    async def _enrich(self, track_id: str) -> None:
        try:
            image = await spotify.track_artwork(self.http, track_id)
        except spotify.SpotifyError as exc:
            log.debug("capa de %s fica para depois: %s", track_id, exc.message)
            return
        except Exception:
            log.exception("erro buscando capa de %s", track_id)
            return
        color = await self.color_for(artwork.variants(image)["small"]) if image else None
        await self.db.set_track_artwork(track_id, image, color)

    async def color_for(self, url: str | None) -> str | None:
        if not url:
            return None
        known, color = await self.db.get_color(url)
        if known:
            return color
        try:
            response = await self.http.get(url)
            response.raise_for_status()
        except httpx.HTTPError:
            return None
        color = await asyncio.to_thread(artwork.dominant_color, response.content)
        await self.db.set_color(url, color)
        return color

    async def _bulk_worker(self) -> None:
        """'Salvar playlist no servidor': uma música por vez, com pausa entre
        downloads para não chamar atenção do YouTube."""
        while True:
            track_id = await self.bulk_queue.get()
            downloaded = False
            try:
                match = await self.ensure_match(track_id)
                if match is not None and match["video_id"]:
                    video_id = match["video_id"]
                    await self.mark_saved(track_id, video_id)
                    if await self.media.cached_file(video_id) is None:
                        job = self.media.ensure_download(video_id, self._bulk_owner.get(track_id))
                        await job.finished.wait()
                        downloaded = True
            except Exception:
                log.exception("erro no download em lote de %s", track_id)
            finally:
                # sai da fila assim que termina (o contador do app desce na hora)
                self.bulk_queue.done(track_id)
                self._bulk_owner.pop(track_id, None)
            if downloaded:
                await asyncio.sleep(self.settings.bulk_interval)

    # ── JSON para o app ────────────────────────────────────────────────────────

    def track_status(self, row: aiosqlite.Row) -> tuple[str, float | None]:
        """cached     → áudio salvo no storagebox (tag "salva")
           downloading→ baixando agora (progress 0..1)
           ready      → já sabemos qual vídeo; baixa+toca no primeiro play
           pending    → ainda procurando no YouTube (tocar força a busca)
           unavailable→ não achamos a música"""
        if row["media_path"]:
            return "cached", 1.0
        video_id = row["video_id"]
        if video_id:
            # o download desse vídeo só conta para a faixa se foi ela que pediu
            job = self.media.jobs.get(video_id) if row["saved_video"] == video_id else None
            if job is not None and job.active:
                return "downloading", job.progress
            if job is not None and job.cached:
                return "cached", 1.0
            return "ready", None
        if row["match_status"] in (None, "pending"):
            return "pending", None
        return "unavailable", None

    def track_json(self, row: aiosqlite.Row, liked: set[str] | None = None) -> dict[str, Any]:
        status, progress = self.track_status(row)
        images = artwork.variants(row["image"] or row["thumbnail"])
        duration_ms = row["duration_ms"] or (row["video_duration"] * 1000 if row["video_duration"] else None)
        return {
            "id": row["id"],
            "title": row["title"],
            "artist": row["artist"],
            # [{name, id}]; id None = só o nome (o app resolve por /api/catalog/artists/resolve)
            "artists": (json.loads(row["artists"]) if row["artists"]
                        else [{"name": name, "id": None} for name in split_artists(row["artist"] or "")]),
            "album": row["album"],
            "duration_ms": duration_ms,
            "explicit": bool(row["explicit"]),
            "image": images["medium"],
            "image_small": images["small"],
            "image_large": images["large"],
            "color": row["color"],
            "status": status,
            "progress": progress,
            # quem baixou o áudio (pode apagar do servidor, junto com o admin)
            "saved_by": row["media_owner"] if row["media_path"] else None,
            "liked": row["id"] in liked if liked is not None else False,
            "match": None if not row["video_id"] else {
                "video_id": row["video_id"],
                "title": row["video_title"],
                "artist": row["video_artist"],
                "score": row["score"],
                "manual": row["match_status"] == "manual",
                "confident": row["match_status"] == "manual" or (row["score"] or 0) >= CONFIDENT_SCORE,
            },
        }

    async def playlists_json(self, rows: list[aiosqlite.Row]) -> list[dict[str, Any]]:
        """Playlists para o app; as criadas no app levam as capas do mosaico
        (e as importadas sem capa, a capa da primeira música)."""
        created = [r["id"] for r in rows if not r["source_id"] or not r["image"]]
        covers = await self.db.playlist_covers(created) if created else {}
        available = await self.db.playlist_available_ids([r["id"] for r in rows])
        return [self.playlist_json(r, covers.get(r["id"]), available.get(r["id"], [])) for r in rows]

    def playlist_json(self, row: aiosqlite.Row, covers: list[str] | None = None,
                      available_ids: list[str] | None = None) -> dict[str, Any]:
        source = row["source_id"] or ""
        images = artwork.variants(row["image"] or (covers[0] if source and covers else None))
        return {
            "id": row["id"],
            "name": row["name"],
            "owner": row["owner"],
            "image": images["large"],
            "image_small": images["medium"],
            "color": row["color"],
            "track_count": row["track_count"],
            "cached_count": row["cached_count"],
            "matched_count": row["matched_count"] or 0,
            "duration_ms": row["duration_ms"],
            # ainda buscando capas/matches em segundo plano
            "syncing": bool(row["pending_count"] or row["unenriched_count"]),
            # de onde veio (a playlist é sua, sem vínculo); None = criada no app
            "source_url": (f"https://music.youtube.com/playlist?list={source[3:]}" if source.startswith("yt:")
                           else f"https://open.spotify.com/playlist/{source}" if source else None),
            "source": "youtube" if source.startswith("yt:") else "spotify" if source else None,
            "icon": row["icon"],
            "covers": [artwork.variants(c)["medium"] for c in covers or []],
            # faixas que dá para salvar (o app mostra ☁/⤓ verde quando todas estão salvas)
            "available_ids": available_ids or [],
            "synced_at": row["synced_at"],
        }
