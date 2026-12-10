"""API do Escutify.

Rodar:  uvicorn escutify.main:create_app --factory --host 127.0.0.1 --port 8710
(um único worker: os downloads em andamento vivem na memória do processo)
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import re
import shutil
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

_WEB_ROOT = Path(__file__).resolve().parent.parent / "web"
import yt_dlp.version
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import __version__, admin_queue, artwork, concord
from .auth import Auth, Identity
from .config import Settings, load_settings
from .db import Database
from .library import LOOSE_KEEP, Library, LibraryError
from .matcher import Matcher
from .media import ERROR_MESSAGES, MediaManager, base_ytdlp_opts
from .streaming import live_response

log = logging.getLogger("escutify")


@dataclass
class Services:
    settings: Settings
    db: Database
    media: MediaManager
    library: Library
    http: httpx.AsyncClient
    auth: Auth


def svc(request: Request) -> Services:
    return request.app.state.svc


async def current_identity(request: Request) -> Identity:
    """Token por aparelho: header 'Authorization: Bearer <token>' (ou ?t=<token>,
    útil para testar o stream no navegador)."""
    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.lower().startswith("bearer ") else request.query_params.get("t")
    identity = await request.app.state.svc.auth.resolve(token or "")
    if identity is None:
        raise HTTPException(401, {"code": "unauthorized", "message": "Token inválido."})
    return identity


async def current_user(identity: Identity = Depends(current_identity)) -> str:
    return identity.user


async def require_admin(identity: Identity = Depends(current_identity)) -> Identity:
    if not identity.is_admin:
        raise HTTPException(403, {"code": "forbidden", "message": "Só o administrador pode fazer isso."})
    return identity


def error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


class ImportBody(BaseModel):
    url: str = Field(min_length=5, max_length=500)
    # nome repetido: o app pergunta e repete com um nome novo ou mantendo o igual
    name: str | None = Field(default=None, max_length=100)
    allow_duplicate_name: bool = False


class NewPlaylistBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    icon: str | None = Field(default=None, max_length=40)
    allow_duplicate_name: bool = False


class RenameBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class StatusBody(BaseModel):
    ids: list[str] = Field(max_length=500)


class LikeBody(BaseModel):
    liked: bool


class FollowBody(BaseModel):
    followed: bool


class PlayedBody(BaseModel):
    playlist_id: str | None = None


class PlayerSource(BaseModel):
    type: str = Field(max_length=40)
    id: str | None = Field(default=None, max_length=200)
    name: str = Field(default="", max_length=300)


class PlayerStateBody(BaseModel):
    """O que a pessoa estava ouvindo: a fila (ids), qual música, em que segundo…"""
    track_ids: list[str] = Field(max_length=500)
    index: int = Field(ge=0)
    position: float = Field(ge=0)
    playing: bool = False
    source: PlayerSource | None = None
    shuffle: bool = False
    repeat: str = Field(default="off", pattern="^(off|all|one)$")
    auto_ids: list[str] = Field(default_factory=list, max_length=500)
    device: str = Field(default="", max_length=40)


class MatchBody(BaseModel):
    video: str = Field(min_length=11, max_length=300)


class TokenBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)


router = APIRouter(prefix="/api", dependencies=[Depends(current_user)])


# ── sistema ────────────────────────────────────────────────────────────────────

@router.get("/system")
async def system(s: Services = Depends(svc), identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    storage: dict[str, Any] = {"available": s.media.storage_available(), "path": str(s.settings.media_dir)}
    if storage["available"]:
        try:
            usage = await asyncio.to_thread(shutil.disk_usage, s.settings.media_dir)
            storage.update(total_bytes=usage.total, free_bytes=usage.free)
        except OSError:
            pass
    stats = await s.db.media_stats()
    return {
        "version": __version__,
        "user": identity.user,
        "role": identity.role,
        "storage": storage,
        "cache": {"files": stats["files"], "bytes": stats["bytes"]},
        "downloads": {
            "active": [job.as_dict() for job in s.media.active_jobs()],
            "queued": s.library.queued_for(identity.user),
        },
        "ytdlp": yt_dlp.version.__version__,
        "js_runtime": bool(shutil.which("deno")),
        "youtube": s.media.youtube_status(),
    }


@router.get("/home")
async def home(s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    liked = await s.db.liked_ids(user)
    playlists = await s.library.playlists_json(await s.db.list_playlists(user))
    by_id = {p["id"]: p for p in playlists}
    recent_playlists = [by_id[pid] for pid in await s.db.recent_playlist_ids(user) if pid in by_id]
    return {
        "user": user,
        "playlists": playlists,
        "recent_playlists": recent_playlists,
        "recent_tracks": [s.library.track_json(r, liked) for r in await s.db.recent_tracks(user, 20)],
        "liked_count": len(liked),
        "artists": await _followed_json(s, user),
    }


@router.get("/live")
async def live(since: float = 0, s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    """Tempo real (o app consulta a cada poucos segundos e só aplica o que mudou):
    - active: o que está baixando agora, com progresso
    - done: downloads que terminaram desde `since` (cached=false → falhou) e faixas que
      viraram salvas sem baixar nada (o áudio já existia por causa de outra faixa)
    - playlists: por playlist da pessoa, quantas salvas e quantas na fila de "salvar tudo".
    """
    now = time.time()
    active, done = [], []
    for job in list(s.media.jobs.values()):
        if job.active:
            active.append({"track_ids": await s.db.track_ids_for_video(job.video_id), "progress": job.progress})
        elif job.finished_at and job.finished_at > since:
            done.append({"track_ids": await s.db.track_ids_for_video(job.video_id), "cached": job.cached})
    saved_now = [track_id for at, track_id in s.library.saved_events if at > since]
    if saved_now:
        done.append({"track_ids": saved_now, "cached": True})
    queued: dict[str, int] = {}
    pending = s.library.bulk_queue.pending
    if pending:
        for playlist_id, track_ids in (await s.db.playlist_track_map(user)).items():
            count = sum(1 for track_id in track_ids if track_id in pending)
            if count:
                queued[playlist_id] = count
    counts = await s.db.playlist_cached_counts(user)
    return {
        "now": now,
        "active": active,
        "done": done,
        "playlists": {pid: {"cached": cached, "queued": queued.get(pid, 0)} for pid, cached in counts.items()},
    }


@router.get("/last-played")
async def last_played(s: Services = Depends(svc), user: str = Depends(current_user)) -> list[dict[str, Any]]:
    """Últimas tocadas: as 20 mais recentes que não estão em nenhuma playlist sua nem nas curtidas."""
    liked = await s.db.liked_ids(user)
    ids = await s.db.loose_recent(user, LOOSE_KEEP)
    return [s.library.track_json(r, liked) for r in await s.db.get_tracks(ids)]


@router.get("/library/tracks")
async def library_tracks(s: Services = Depends(svc), user: str = Depends(current_user)) -> list[dict[str, Any]]:
    """Todas as músicas da pessoa (playlists + curtidas), salvas no servidor ou não."""
    liked = await s.db.liked_ids(user)
    return [s.library.track_json(r, liked) for r in await s.db.library_tracks(user)]


# ── playlists ──────────────────────────────────────────────────────────────────

@router.get("/playlists")
async def list_playlists(s: Services = Depends(svc), user: str = Depends(current_user)) -> list[dict[str, Any]]:
    return await s.library.playlists_json(await s.db.list_playlists(user))


async def _own_playlist(s: Services, playlist_id: str, identity: Identity, admin_can_view: bool = False):
    """A playlist precisa ser da pessoa. O admin pode abrir a de qualquer um (tela de Acessos)."""
    row = await s.db.get_playlist(playlist_id, identity.user)
    if row is None and admin_can_view and identity.is_admin:
        row = await s.db.get_playlist(playlist_id)
    if row is None:
        raise error(404, "not_found", "Playlist não encontrada.")
    return row


async def _playlist_detail(s: Services, playlist_id: str, identity: Identity) -> dict[str, Any]:
    row = await _own_playlist(s, playlist_id, identity, admin_can_view=True)
    user = identity.user
    liked = await s.db.liked_ids(user)
    tracks = await s.db.playlist_tracks(playlist_id)
    return {
        **(await s.library.playlists_json([row]))[0],
        # faixas desta playlist ainda na fila do "salvar tudo no servidor"
        "queued": s.library.queued_count(t["id"] for t in tracks),
        "tracks": [s.library.track_json(t, liked) for t in tracks],
    }


@router.post("/playlists", status_code=201)
async def import_playlist(body: ImportBody, s: Services = Depends(svc),
                          identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    playlist_id, existing = await s.library.import_playlist(
        body.url, identity.user, body.name, body.allow_duplicate_name
    )
    return {**await _playlist_detail(s, playlist_id, identity), "existing": existing}


@router.post("/playlists/new", status_code=201)
async def new_playlist(body: NewPlaylistBody, s: Services = Depends(svc),
                       identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    """Playlist criada no app (sem importar), vazia, com um ícone."""
    playlist_id = await s.library.create_playlist(identity.user, body.name, body.icon, body.allow_duplicate_name)
    return await _playlist_detail(s, playlist_id, identity)


@router.patch("/playlists/{playlist_id}")
async def rename_playlist(playlist_id: str, body: RenameBody, s: Services = Depends(svc),
                          identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    name = " ".join(body.name.split())
    if not name or not await s.db.rename_playlist(identity.user, playlist_id, name):
        raise error(404, "not_found", "Playlist não encontrada.")
    return {"id": playlist_id, "name": name}


@router.get("/playlists/{playlist_id}")
async def get_playlist(playlist_id: str, s: Services = Depends(svc),
                       identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    return await _playlist_detail(s, playlist_id, identity)


class AddTrackBody(BaseModel):
    track_id: str = Field(min_length=1, max_length=64)


@router.post("/playlists/{playlist_id}/tracks", status_code=201)
async def add_track(playlist_id: str, body: AddTrackBody, s: Services = Depends(svc),
                    identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    """Adiciona uma música (da biblioteca ou do catálogo) no fim da playlist."""
    await _own_playlist(s, playlist_id, identity)
    if await s.db.get_track(body.track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    if not await s.library.add_to_playlist(playlist_id, body.track_id):
        raise error(409, "already_there", "Essa música já está na playlist.")
    return {"added": True}


@router.delete("/playlists/{playlist_id}/tracks/{track_id}")
async def remove_track(playlist_id: str, track_id: str, s: Services = Depends(svc),
                       identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    await _own_playlist(s, playlist_id, identity)
    if not await s.db.remove_playlist_track(playlist_id, track_id):
        raise error(404, "not_found", "Essa música não está na playlist.")
    return {"removed": True}


async def _remove_playlist(s: Services, user: str, playlist_id: str, audio: str,
                           is_admin: bool) -> dict[str, Any]:
    """Apaga a playlist da pessoa. audio=delete (só admin) também apaga do storagebox as
    músicas dela que não estão em nenhuma outra playlist/curtida (de ninguém)."""
    if audio not in ("keep", "delete"):
        raise error(400, "invalid", "audio deve ser 'keep' ou 'delete'.")
    if audio == "delete" and not is_admin:
        raise error(403, "forbidden", "Só o administrador apaga músicas do servidor.")
    track_ids = await s.db.playlist_track_ids(playlist_id)
    if not await s.db.remove_playlist(user, playlist_id):
        raise error(404, "not_found", "Playlist não encontrada.")
    files = freed = 0
    if audio == "delete":
        files, freed = await s.media.delete_files(await s.db.unused_media(track_ids))
    return {"deleted_files": files, "freed_bytes": freed}


@router.delete("/playlists/{playlist_id}")
async def delete_playlist(playlist_id: str, audio: str = "keep", s: Services = Depends(svc),
                          identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    return await _remove_playlist(s, identity.user, playlist_id, audio, identity.is_admin)


@router.post("/playlists/{playlist_id}/download")
async def download_playlist(playlist_id: str, s: Services = Depends(svc),
                            identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    await _own_playlist(s, playlist_id, identity)
    queued = await s.library.queue_playlist_download(playlist_id, identity.user)
    return {"queued": queued, "queue_size": s.library.queued_for(identity.user)}


@router.delete("/playlists/{playlist_id}/download")
async def cancel_playlist_download(playlist_id: str, s: Services = Depends(svc),
                                   identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    await _own_playlist(s, playlist_id, identity)
    removed = await s.library.cancel_playlist_download(playlist_id)
    return {"removed": removed, "queue_size": s.library.queued_for(identity.user)}


@router.get("/downloads")
async def downloads(s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    return {
        "active": [job.as_dict() for job in s.media.active_jobs()],
        "queued": s.library.queued_for(user),
    }


@router.delete("/downloads")
async def cancel_bulk(s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    """Cancela a fila de "salvar tudo" da pessoa (a dos outros continua)."""
    return {"removed": s.library.cancel_user_downloads(user)}


# ── faixas ─────────────────────────────────────────────────────────────────────

@router.post("/tracks/status")
async def tracks_status(body: StatusBody, s: Services = Depends(svc)) -> dict[str, Any]:
    result = {}
    for row in await s.db.get_tracks(body.ids):
        status, progress = s.library.track_status(row)
        result[row["id"]] = {"status": status, "progress": progress, "video_id": row["video_id"]}
    return result


@router.get("/tracks/{track_id}")
async def get_track(track_id: str, s: Services = Depends(svc),
                    user: str = Depends(current_user)) -> dict[str, Any]:
    row = await s.db.get_track(track_id)
    if row is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    return s.library.track_json(row, await s.db.liked_ids(user))


@router.get("/tracks/{track_id}/stream")
async def stream_track(track_id: str, request: Request, s: Services = Depends(svc),
                       user: str = Depends(current_user)):
    if await s.db.get_track(track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    for attempt in range(2):
        match = await s.library.ensure_match(track_id)
        if match is None or match["status"] == "pending":
            raise error(503, "match_failed", "Não consegui buscar a música agora. Tente de novo.")
        if not match["video_id"]:
            raise error(404, "no_match", "Não achei essa música no YouTube. Escolha uma versão manualmente.")
        video_id = match["video_id"]
        await s.library.mark_saved(track_id, video_id)

        cached = await s.media.cached_file(video_id)
        if cached is not None:
            path, media = cached
            await s.db.touch_media(video_id)
            return FileResponse(path, media_type=media["mime"],
                                headers={"Cache-Control": "no-store", "X-Escutify-Source": "cache"})

        job = s.media.ensure_download(video_id, user)
        try:
            await asyncio.wait_for(job.ready.wait(), timeout=60)
        except asyncio.TimeoutError:
            raise error(504, "timeout", "O YouTube demorou demais para responder.") from None
        if job.state == "error":
            if job.error_code == "video_unavailable" and attempt == 0 \
                    and await s.library.switch_to_next_candidate(track_id, video_id):
                continue
            code = job.error_code or "download_failed"
            raise error(502, code, ERROR_MESSAGES.get(code, ERROR_MESSAGES["download_failed"]))
        if job.cached and job.final_path is not None and job.finished.is_set():
            return FileResponse(job.final_path, media_type=job.mime,
                                headers={"Cache-Control": "no-store", "X-Escutify-Source": "cache"})
        return live_response(job, request.headers.get("range"))
    raise error(502, "download_failed", ERROR_MESSAGES["download_failed"])


@router.get("/preview/{video_id}")
async def preview(video_id: str, request: Request, s: Services = Depends(svc), user: str = Depends(current_user)):
    """Prévia de uma versão (tela "Escolher versão"): toca sem salvar no storagebox.
    Se essa versão for escolhida e tocada depois, o arquivo já baixado é aproveitado."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise error(400, "invalid_video", "Vídeo inválido.")
    cached = await s.media.cached_file(video_id)
    if cached is not None:
        path, media = cached
        return FileResponse(path, media_type=media["mime"],
                            headers={"Cache-Control": "no-store", "X-Escutify-Source": "cache"})
    job = s.media.ensure_download(video_id, user, persist=False)
    try:
        await asyncio.wait_for(job.ready.wait(), timeout=60)
    except asyncio.TimeoutError:
        raise error(504, "timeout", "O YouTube demorou demais para responder.") from None
    if job.state == "error":
        code = job.error_code or "download_failed"
        raise error(502, code, ERROR_MESSAGES.get(code, ERROR_MESSAGES["download_failed"]))
    if job.cached and job.final_path is not None and job.finished.is_set():
        return FileResponse(job.final_path, media_type=job.mime,
                            headers={"Cache-Control": "no-store", "X-Escutify-Source": "cache"})
    return live_response(job, request.headers.get("range"))


@router.post("/tracks/{track_id}/prefetch", status_code=202)
async def prefetch(track_id: str, s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    if await s.db.get_track(track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    await s.library.prefetch(track_id, user)
    return {"ok": True}


@router.post("/tracks/{track_id}/played", status_code=204)
async def played(track_id: str, body: PlayedBody, s: Services = Depends(svc),
                 user: str = Depends(current_user)) -> None:
    row = await s.db.get_track(track_id)
    if row is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    await s.db.add_play(user, track_id, body.playlist_id)
    if row["video_id"] and row["media_path"]:
        await s.db.count_media_play(row["video_id"])


@router.put("/tracks/{track_id}/like")
async def like(track_id: str, body: LikeBody, s: Services = Depends(svc),
               user: str = Depends(current_user)) -> dict[str, Any]:
    if await s.db.get_track(track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    await s.db.set_like(user, track_id, body.liked)
    return {"liked": body.liked}


@router.delete("/tracks/{track_id}/audio")
async def delete_audio(track_id: str, s: Services = Depends(svc),
                       identity: Identity = Depends(current_identity)) -> dict[str, Any]:
    """Apaga o áudio salvo da faixa (volta a baixar se alguém tocar). Só o admin."""
    if not identity.is_admin:
        raise error(403, "forbidden", "Só o administrador apaga músicas do servidor.")
    row = await s.db.get_track(track_id)
    if row is None or not row["media_path"]:
        raise error(404, "not_found", "Essa música não está salva no servidor.")
    media = await s.db.get_media(row["video_id"])
    files, freed = await s.media.delete_files([media] if media else [])
    return {"deleted_files": files, "freed_bytes": freed}


@router.get("/tracks/{track_id}/candidates")
async def candidates(track_id: str, refresh: bool = False, s: Services = Depends(svc)) -> list[dict[str, Any]]:
    if await s.db.get_track(track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    return await s.library.candidates(track_id, refresh)


@router.put("/tracks/{track_id}/match")
async def set_match(track_id: str, body: MatchBody, s: Services = Depends(svc),
                    user: str = Depends(current_user)) -> dict[str, Any]:
    if await s.db.get_track(track_id) is None:
        raise error(404, "not_found", "Faixa não encontrada.")
    await s.library.set_manual_match(track_id, body.video)
    row = await s.db.get_track(track_id)
    assert row is not None
    return s.library.track_json(row, await s.db.liked_ids(user))


# ── coleções ───────────────────────────────────────────────────────────────────

@router.get("/likes")
async def likes(s: Services = Depends(svc), user: str = Depends(current_user)) -> list[dict[str, Any]]:
    liked = await s.db.liked_ids(user)
    return [s.library.track_json(r, liked) for r in await s.db.liked_tracks(user)]


@router.get("/resolve")
async def resolve_play(q: str = "", limit: int = 5, s: Services = Depends(svc),
                       user: str = Depends(current_user)) -> dict[str, Any]:
    """Link ou busca → faixas tocáveis (bot Discord e integrações)."""
    text = q.strip()
    if not text:
        raise error(400, "invalid", "Informe uma busca ou link do YouTube.")
    ids = await s.library.resolve_tracks(text, limit)
    if not ids:
        raise error(404, "not_found", "Nenhum resultado.")
    liked = await s.db.liked_ids(user)
    return {"tracks": [s.library.track_json(r, liked) for r in await s.db.get_tracks(ids)]}


@router.get("/search")
async def search(q: str = "", s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any]:
    liked = await s.db.liked_ids(user)
    resolved = await s.library.tracks_for_search_query(q)
    if resolved is not None:
        return {
            "tracks": [s.library.track_json(r, liked) for r in await s.db.get_tracks(resolved)],
            "playlists": [],
        }
    needle = q.strip().lower()
    playlists = await s.library.playlists_json(
        [r for r in await s.db.list_playlists(user) if needle and needle in (r["name"] or "").lower()]
    )
    return {
        "tracks": [s.library.track_json(r, liked) for r in await s.db.search_tracks(user, q)],
        "playlists": playlists,
    }


@router.get("/catalog/search")
async def catalog_search(q: str = "", s: Services = Depends(svc),
                         user: str = Depends(current_user)) -> list[dict[str, Any]]:
    """Qualquer música do YouTube Music por nome; o resultado toca e salva como as outras."""
    resolved = await s.library.tracks_for_search_query(q)
    if resolved is not None:
        liked = await s.db.liked_ids(user)
        return [s.library.track_json(r, liked) for r in await s.db.get_tracks(resolved)]
    ids = await s.library.catalog_search(q)
    liked = await s.db.liked_ids(user)
    return [s.library.track_json(r, liked) for r in await s.db.get_tracks(ids)]


@router.get("/player/state")
async def get_player_state(s: Services = Depends(svc), user: str = Depends(current_user)) -> dict[str, Any] | None:
    """Último estado do player da pessoa (qualquer aparelho): fila com as faixas completas,
    música atual, posição… `null` se nunca tocou nada."""
    found = await s.db.get_player_state(user)
    if found is None:
        return None
    state, updated_at = found
    ids = [i for i in state.get("track_ids") or [] if isinstance(i, str)]
    rows = await s.db.get_tracks(ids)
    if not rows:
        return None
    liked = await s.db.liked_ids(user)
    tracks = [s.library.track_json(r, liked) for r in rows]
    # faixa que sumiu do banco sai da fila; o índice segue a música atual
    index = int(state.get("index") or 0)
    current = ids[index] if 0 <= index < len(ids) else None
    kept = [t["id"] for t in tracks]
    index = kept.index(current) if current in kept else min(index, len(kept) - 1)
    return {
        "updated_at": updated_at,
        "index": index,
        "position": state.get("position") or 0,
        "playing": bool(state.get("playing")),
        "source": state.get("source"),
        "shuffle": bool(state.get("shuffle")),
        "repeat": state.get("repeat") or "off",
        "auto_ids": [i for i in state.get("auto_ids") or [] if i in kept],
        "device": state.get("device") or "",
        "tracks": tracks,
    }


@router.put("/player/state")
async def put_player_state(body: PlayerStateBody, s: Services = Depends(svc),
                           user: str = Depends(current_user)) -> dict[str, Any]:
    """Guarda o que a pessoa está ouvindo (os apps mandam a cada pouco e ao pausar/fechar)."""
    if body.track_ids and body.index >= len(body.track_ids):
        raise error(400, "bad_index", "Índice fora da fila.")
    updated_at = await s.db.save_player_state(user, body.model_dump())
    return {"updated_at": updated_at}


@router.get("/catalog/radio/{track_id}")
async def catalog_radio(track_id: str, s: Services = Depends(svc),
                        user: str = Depends(current_user)) -> dict[str, Any]:
    """"Rádio" da música (como o "Iniciar rádio" do YouTube Music): a própria música e
    depois as parecidas. Os apps também usam para continuar tocando quando a fila acaba."""
    seed = await s.db.get_track(track_id)
    if seed is None:
        raise error(404, "not_found", "Música não encontrada.")
    ids = await s.library.radio(track_id)
    liked = await s.db.liked_ids(user)
    seed_json = s.library.track_json(seed, liked)
    return {
        "id": track_id,
        "name": f"Rádio de {seed['title']}",
        "seed": seed_json,
        "image": seed_json.get("image_large") or seed_json.get("image"),
        "image_small": seed_json.get("image_small"),
        "color": seed_json.get("color"),
        "tracks": [s.library.track_json(r, liked) for r in await s.db.get_tracks(ids)],
    }


# ── acessos (só admin) ─────────────────────────────────────────────────────────

admin = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


def _token_json(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "hint": row["hint"],
        "created_by": row["created_by"],
        "created_at": row["created_at"],
        "last_used_at": row["last_used_at"],
    }


@admin.get("/people")
async def people(s: Services = Depends(svc)) -> list[dict[str, Any]]:
    """Todo mundo com acesso: espaço ocupado (downloads de cada um), playlists, último uso."""
    stats = await s.db.people_overview()
    tokens = await s.db.list_access_tokens()
    admins = set(s.settings.admin_tokens.values())
    names = set(stats) | {t["name"] for t in tokens} | admins | set(s.settings.tokens.values())
    out = []
    for name in names:
        info = stats.get(name, {"files": 0, "bytes": 0, "playlists": 0, "likes": 0, "last_played": None})
        own = [t for t in tokens if t["name"] == name]
        last_used = max([t["last_used_at"] or 0 for t in own] + [info["last_played"] or 0]) or None
        out.append({
            "name": name,
            "role": "admin" if name in admins else "user",
            "files": info["files"],
            "bytes": info["bytes"],
            "playlists": info["playlists"],
            "likes": info["likes"],
            "last_used_at": last_used,
            "tokens": [_token_json(t) for t in own],
        })
    return sorted(out, key=lambda p: (p["role"] != "admin", -(p["bytes"] or 0), p["name"].lower()))


@admin.get("/people/{name}")
async def person(name: str, s: Services = Depends(svc), identity: Identity = Depends(require_admin)) -> dict[str, Any]:
    """O que uma pessoa ouve e salvou — só o admin vê, e só por aqui."""
    liked = await s.db.liked_ids(identity.user)
    return {
        "name": name,
        "playlists": await s.library.playlists_json(await s.db.list_playlists(name)),
        "recent_tracks": [s.library.track_json(r, liked) for r in await s.db.recent_tracks(name, 30)],
        "saved_tracks": [s.library.track_json(r, liked) for r in await s.db.media_owned_by(name, 50)],
        "tokens": [_token_json(t) for t in await s.db.list_access_tokens() if t["name"] == name],
    }


def _changeable(s: Services, name: str) -> None:
    if s.auth.is_fixed(name):
        raise error(409, "fixed_token", "Esse acesso está fixo no .env do servidor; mude por lá.")


@admin.post("/people/{name}/token", status_code=201)
async def regenerate_token(name: str, s: Services = Depends(svc),
                           identity: Identity = Depends(require_admin)) -> dict[str, Any]:
    """Novo token para a pessoa: os anteriores param de funcionar na hora."""
    _changeable(s, name)
    revoked = await s.auth.revoke_all(name)
    token_id, token = await s.auth.create(name, identity.user)
    log.info("%s regerou o token de '%s' (%d revogados)", identity.user, name, revoked)
    return {"id": token_id, "name": name, "token": token, "revoked": revoked}


@admin.delete("/people/{name}")
async def delete_person(name: str, media: str = "keep", s: Services = Depends(svc),
                        identity: Identity = Depends(require_admin)) -> dict[str, Any]:
    """Apaga a pessoa: tokens, playlists, curtidas e histórico.
    media=keep → as músicas que ela baixou ficam e passam a contar para o admin;
    media=delete → os arquivos dela saem do storagebox."""
    if media not in ("keep", "delete"):
        raise error(400, "invalid", "media deve ser 'keep' ou 'delete'.")
    _changeable(s, name)
    revoked = await s.auth.revoke_all(name)
    await s.db.delete_person_data(name)
    files = freed = 0
    if media == "delete":
        files, freed = await s.media.delete_files(await s.db.media_of(name))
    else:
        await s.db.transfer_media(name, identity.user)
    log.info("%s apagou '%s' (%d tokens, %d arquivos, %.1f MB)", identity.user, name, revoked, files, freed / 1e6)
    return {"revoked": revoked, "deleted_files": files, "freed_bytes": freed}


@admin.delete("/people/{name}/playlists/{playlist_id}")
async def delete_person_playlist(name: str, playlist_id: str, audio: str = "keep",
                                 s: Services = Depends(svc)) -> dict[str, Any]:
    return await _remove_playlist(s, name, playlist_id, audio, True)


@admin.get("/tokens")
async def list_tokens(s: Services = Depends(svc)) -> list[dict[str, Any]]:
    return [_token_json(row) for row in await s.db.list_access_tokens()]


@admin.post("/tokens", status_code=201)
async def create_token(body: TokenBody, s: Services = Depends(svc),
                       identity: Identity = Depends(require_admin)) -> dict[str, Any]:
    """Gera um acesso. O token só aparece nesta resposta (o servidor guarda o hash)."""
    name = " ".join(body.name.split())
    token_id, token = await s.auth.create(name, identity.user)
    log.info("%s gerou acesso #%d para '%s'", identity.user, token_id, name)
    return {"id": token_id, "name": name, "token": token}


@admin.delete("/tokens/{token_id}", status_code=204)
async def revoke_token(token_id: int, s: Services = Depends(svc), identity: Identity = Depends(require_admin)) -> None:
    if not await s.auth.revoke(token_id):
        raise error(404, "not_found", "Acesso não encontrado.")
    log.info("%s revogou o acesso #%d", identity.user, token_id)


@router.get("/catalog/playlists")
async def catalog_playlists(q: str = "", s: Services = Depends(svc)) -> list[dict[str, Any]]:
    """Playlists públicas do YouTube Music por nome (aba Playlists da busca)."""
    return [{
        "id": p["id"],
        "name": p["title"],
        "owner": p["author"],
        "count": p["count"],
        "image": artwork.variants(p["thumbnail"])["large"],
        "image_small": artwork.variants(p["thumbnail"])["medium"],
    } for p in await s.library.search_ytm_playlists(q)]


@router.get("/catalog/playlists/{ytm_id}")
async def catalog_playlist(ytm_id: str, s: Services = Depends(svc),
                           user: str = Depends(current_user)) -> dict[str, Any]:
    """Abre uma playlist do YouTube Music sem salvar: as músicas que você já tem no
    servidor aparecem como salvas. `saved_id` = sua cópia, se já salvou."""
    meta, track_ids = await s.library.ytm_playlist(ytm_id)
    liked = await s.db.liked_ids(user)
    tracks = [s.library.track_json(r, liked) for r in await s.db.get_tracks(track_ids)]
    images = artwork.variants(meta["thumbnail"])
    return {
        "id": ytm_id,
        "name": meta["title"],
        "owner": meta["author"],
        "image": images["large"],
        "image_small": images["medium"],
        "color": meta["color"],
        "track_count": len(tracks),
        "duration_ms": sum(t["duration_ms"] or 0 for t in tracks),
        "url": f"https://music.youtube.com/playlist?list={ytm_id}",
        "saved_id": await s.db.find_imported(user, f"yt:{ytm_id}"),
        "tracks": tracks,
    }


@router.post("/catalog/playlists/{ytm_id}/download")
async def catalog_playlist_download(ytm_id: str, s: Services = Depends(svc),
                                    user: str = Depends(current_user)) -> dict[str, Any]:
    """Baixa no servidor as músicas da playlist, sem salvar a playlist na biblioteca."""
    _, track_ids = await s.library.ytm_playlist(ytm_id)
    return {"queued": await s.library.queue_tracks_download(track_ids, user)}


def _artist_json(a: dict[str, Any]) -> dict[str, Any]:
    images = artwork.variants(a["thumbnail"])
    return {"id": a["id"], "name": a["name"], "subscribers": a["subscribers"],
            "image": images["large"], "image_small": images["medium"]}


def _release_json(r: dict[str, Any]) -> dict[str, Any]:
    images = artwork.variants(r["thumbnail"])
    return {"id": r["id"], "name": r["title"], "year": r["year"], "type": r["type"], "explicit": r["explicit"],
            "image": images["large"], "image_small": images["medium"]}


async def _followed_json(s: Services, user: str) -> list[dict[str, Any]]:
    out = []
    for r in await s.db.followed_artists(user):
        images = artwork.variants(r["thumbnail"])
        out.append({"id": r["artist_id"], "name": r["name"], "subscribers": None,
                    "image": images["large"], "image_small": images["medium"], "followed_at": r["created_at"]})
    return out


@router.get("/artists/followed")
async def followed_artists(s: Services = Depends(svc), user: str = Depends(current_user)) -> list[dict[str, Any]]:
    """Artistas que a pessoa segue (aba Artistas da biblioteca), do mais recente ao mais antigo."""
    return await _followed_json(s, user)


@router.put("/artists/{artist_id}/follow")
async def follow_artist(artist_id: str, body: FollowBody, s: Services = Depends(svc),
                        user: str = Depends(current_user)) -> dict[str, Any]:
    """Seguir/deixar de seguir. Nome e foto vêm do catálogo (não do app)."""
    if body.followed:
        meta, _ = await s.library.artist(artist_id)
        await s.db.follow_artist(user, artist_id, meta["name"], meta["thumbnail"])
    else:
        await s.db.unfollow_artist(user, artist_id)
    return {"followed": body.followed}


@router.get("/catalog/artists")
async def catalog_artists(q: str = "", s: Services = Depends(svc)) -> list[dict[str, Any]]:
    """Artistas do YouTube Music por nome (aba Artistas da busca)."""
    return [_artist_json(a) for a in await s.library.search_artists(q)]


@router.get("/catalog/artists/resolve")
async def catalog_artist_resolve(name: str = "", s: Services = Depends(svc)) -> dict[str, Any]:
    """Nome → artista do catálogo, para faixas sem id de artista (ex.: importadas do Spotify)."""
    found = await s.library.resolve_artist(name) if len(name.strip()) >= 2 else None
    if found is None:
        raise error(404, "not_found", "Artista não encontrado.")
    return _artist_json(found)


@router.get("/catalog/artists/{artist_id}")
async def catalog_artist(artist_id: str, s: Services = Depends(svc),
                         user: str = Depends(current_user)) -> dict[str, Any]:
    """Página do artista. Álbuns, singles e "todas as músicas" (`songs_playlist_id`) são
    playlists do YouTube Music: abrem em /api/catalog/playlists/{id}."""
    meta, track_ids = await s.library.artist(artist_id)
    liked = await s.db.liked_ids(user)
    images = artwork.variants(meta["thumbnail"])
    return {
        "id": artist_id,
        "name": meta["name"],
        "description": meta["description"],
        "subscribers": meta["subscribers"],
        "monthly_listeners": meta["monthly_listeners"],
        "image": images["large"],
        "image_small": images["medium"],
        "color": meta["color"],
        "url": f"https://music.youtube.com/channel/{artist_id}",
        "songs_playlist_id": meta["songs_playlist_id"],
        "top_tracks": [s.library.track_json(r, liked) for r in await s.db.get_tracks(track_ids)],
        "albums": [_release_json(r) for r in meta["albums"]],
        "singles": [_release_json(r) for r in meta["singles"]],
        "related": [_artist_json(a) for a in meta["related"]],
        "followed": await s.db.is_following(user, artist_id),
    }


# ── downloads do app (pasta Appliance-Escutify do SFTPGo, montada em ESCUTIFY_APP_DIR) ──
# mobile/  -> APKs (escutify1.3.0.apk…), usados também pela atualização automática do Android
# desktop/ -> instaladores do desktop (qualquer extensão; a versão vem do nome)

_APK_RE = re.compile(r"^escutify(\d+(?:\.\d+)*)\.apk$", re.I)
_VERSION_RE = re.compile(r"(\d+(?:\.\d+)+)")
# uploads pela metade ou arquivos do sistema não entram
_SKIP_SUFFIXES = (".part", ".filepart", ".tmp", ".crdownload")


def _newest(candidates: list[tuple[str | None, Path]]) -> tuple[str | None, Path] | None:
    """Maior versão; empate (ou sem versão no nome) desempata pelo arquivo mais recente."""
    if not candidates:
        return None
    return max(candidates, key=lambda item: (
        tuple(int(part) for part in item[0].split(".")) if item[0] else (),
        item[1].stat().st_mtime,
    ))


def _latest_apk(settings: Settings) -> tuple[str | None, Path] | None:
    # mobile/ é o lugar novo; a raiz fica como antes para não quebrar quem publicou lá
    for folder in (settings.app_dir / "mobile", settings.app_dir):
        try:
            files = [(m.group(1), p) for p in folder.iterdir() if p.is_file() and (m := _APK_RE.match(p.name))]
        except OSError:
            continue
        if files:
            return _newest(files)
    return None


def _latest_desktop(settings: Settings) -> tuple[str | None, Path] | None:
    try:
        files = [
            ((m.group(1) if (m := _VERSION_RE.search(p.name)) else None), p)
            for p in (settings.app_dir / "desktop").iterdir()
            if p.is_file() and not p.name.startswith(".") and not p.name.lower().endswith(_SKIP_SUFFIXES)
        ]
    except OSError:
        return None
    return _newest(files)


async def _build_info(latest: tuple[str | None, Path] | None, download: str) -> dict[str, Any]:
    if latest is None:
        return {"version": None}
    version, path = latest
    stat = await asyncio.to_thread(path.stat)
    return {"version": version, "file": path.name, "size": stat.st_size, "published_at": stat.st_mtime,
            "download": download}


def _build_file(latest: tuple[str | None, Path] | None, media_type: str | None = None) -> FileResponse:
    if latest is None:
        raise error(404, "not_found", "Nenhuma versão do app publicada.")
    version, path = latest
    media_type = media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type, filename=path.name,
                        headers={"Cache-Control": "no-store", "X-Escutify-Version": version or ""})


@router.get("/app/latest")
async def app_latest(s: Services = Depends(svc)) -> dict[str, Any]:
    """Versão mais nova do APK publicada (o app compara com a dele)."""
    return await _build_info(await asyncio.to_thread(_latest_apk, s.settings), "/api/app/download")


@router.get("/app/download")
async def app_download(s: Services = Depends(svc)):
    return _build_file(await asyncio.to_thread(_latest_apk, s.settings), "application/vnd.android.package-archive")


@router.get("/app/desktop/latest")
async def app_desktop_latest(s: Services = Depends(svc)) -> dict[str, Any]:
    """Instalador do desktop mais novo publicado."""
    return await _build_info(await asyncio.to_thread(_latest_desktop, s.settings), "/api/app/desktop/download")


@router.get("/app/desktop/download")
async def app_desktop_download(s: Services = Depends(svc)):
    return _build_file(await asyncio.to_thread(_latest_desktop, s.settings))


# ── app ────────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    settings: Settings = app.state.settings
    db = Database(settings.db_path)
    await db.connect()
    http = httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=10.0))
    media = MediaManager(settings, db)
    await media.start()
    if settings.admin_tokens:
        await db.adopt_orphans(next(iter(settings.admin_tokens.values())))
    library = Library(settings, db, media, Matcher(base_ytdlp_opts(settings)), http)
    await library.start()
    app.state.svc = Services(settings, db, media, library, http, Auth(settings, db))
    # música no Concord: fila, acessos e quem transmite o bot (concord.py)
    app.state.concord = concord.ConcordHub(db, http, settings.concord_url)
    await app.state.concord.start()
    log.info("Escutify %s pronto (yt-dlp %s, deno=%s, admin: %s)", __version__,
             yt_dlp.version.__version__, bool(shutil.which("deno")), ", ".join(settings.admin_tokens.values()) or "-")
    try:
        yield
    finally:
        await app.state.concord.stop()
        await library.stop()
        await media.stop()
        await http.aclose()
        await db.close()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    logging.basicConfig(
        level=settings.log_level,
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    app = FastAPI(title="Escutify", version=__version__, lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings

    @app.exception_handler(LibraryError)
    async def library_error(_: Request, exc: LibraryError) -> JSONResponse:
        return JSONResponse({"detail": {"code": exc.code, "message": exc.message, **exc.extra}},
                            status_code=exc.status)

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "name": "escutify", "version": __version__}

    app.include_router(router)
    app.include_router(admin)
    app.include_router(admin_queue.router)  # fila de downloads de todos (só admin)
    app.include_router(concord.router)  # música no Concord (app do Windows)
    _mount_web_ui(app)
    return app


def _mount_web_ui(app: FastAPI) -> None:
    """Interface web (~/escutify/web) na raiz do domínio; /api/* continua na API."""
    if not _WEB_ROOT.is_dir():
        log.warning("UI web ausente (%s)", _WEB_ROOT)
        return
    root = _WEB_ROOT.resolve()
    # index.html sempre conferido no servidor: depois de um deploy o navegador pega a versão
    # nova (os /assets/* têm hash no nome, podem ficar em cache à vontade)
    fresh = {"Cache-Control": "no-cache"}

    @app.get("/")
    async def web_index() -> FileResponse:
        return FileResponse(root / "index.html", headers=fresh)

    @app.get("/{full_path:path}")
    async def web_files(full_path: str) -> FileResponse:
        if full_path.startswith("api") or full_path == "api":
            raise HTTPException(404)
        target = (root / full_path).resolve()
        if not str(target).startswith(str(root)):
            raise HTTPException(404)
        if full_path and target.is_file():
            return FileResponse(target)
        # SPA (React Router): rotas como /buscar, /playlist/…
        return FileResponse(root / "index.html", headers=fresh)
