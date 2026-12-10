"""Fila de "salvar tudo no servidor" de todo mundo, só para o admin (Ajustes → Fila de downloads).

Lê e mexe na mesma fila do Library (`bulk_queue`), sem mudar como ela funciona:
remover daqui é o mesmo que o "parar download" da playlist faz (`_UniqueQueue.discard`).

GET    /api/admin/queue            o que está na fila (na ordem), baixando agora e total salvo
DELETE /api/admin/queue/{track_id} tira uma música da fila
DELETE /api/admin/queue            esvazia a fila (a música que já está baixando termina)
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request


async def _admin(request: Request) -> Any:
    from .main import require_admin, current_identity  # main registra este router: import tardio

    return await require_admin(await current_identity(request))


router = APIRouter(prefix="/api/admin/queue", dependencies=[Depends(_admin)])


def _ordered_pending(library: Any) -> list[str]:
    """Fila na ordem em que vai baixar. A que está baixando já saiu da asyncio.Queue
    mas continua em `pending` até terminar: vai na frente."""
    pending = library.bulk_queue.pending
    waiting = [tid for tid in dict.fromkeys(library.bulk_queue.queue._queue) if tid in pending]
    in_progress = [tid for tid in pending if tid not in set(waiting)]
    return in_progress + waiting


@router.get("")
async def queue(request: Request) -> dict[str, Any]:
    s = request.app.state.svc
    ids = _ordered_pending(s.library)
    rows = {r["id"]: r for r in await s.db.get_tracks(ids)}
    jobs = {job.video_id: job for job in s.media.active_jobs()}
    items = []
    for track_id in ids:
        row = rows.get(track_id)
        if row is None:
            continue
        job = jobs.get(row["video_id"]) if row["video_id"] else None
        items.append({
            "id": track_id,
            "title": row["title"],
            "artist": row["artist"],
            "image": s.library.track_json(row)["image_small"],
            "owner": s.library._bulk_owner.get(track_id),
            "downloading": job is not None,
            "progress": job.progress if job is not None else None,
        })
    stats = await s.db.media_stats()
    return {
        "queued": len(items),
        "downloading": len(jobs),
        "saved_total": stats["files"],
        "saved_bytes": stats["bytes"],
        "items": items,
    }


@router.delete("/{track_id}")
async def remove(track_id: str, request: Request) -> dict[str, Any]:
    library = request.app.state.svc.library
    if track_id not in library.bulk_queue.pending:
        raise HTTPException(404, {"code": "not_found", "message": "Essa música não está na fila."})
    library._bulk_owner.pop(track_id, None)
    return {"removed": library.bulk_queue.discard([track_id])}


@router.delete("")
async def clear(request: Request) -> dict[str, Any]:
    library = request.app.state.svc.library
    ids = list(library.bulk_queue.pending)
    for track_id in ids:
        library._bulk_owner.pop(track_id, None)
    return {"removed": library.bulk_queue.discard(ids)}
