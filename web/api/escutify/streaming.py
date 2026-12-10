"""Resposta HTTP de um áudio que ainda está sendo baixado.

O tamanho total é conhecido antes do download (o YouTube informa), então a
resposta já sai com Content-Length e aceita Range: o player pode pular para
qualquer ponto; se o trecho ainda não chegou, a leitura espera os bytes.
"""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from typing import BinaryIO

from starlette.responses import Response, StreamingResponse

from .media import DownloadJob

log = logging.getLogger("escutify.streaming")

CHUNK = 64 * 1024
WAIT_SLICE = 1.0


class RangeNotSatisfiable(Exception):
    pass


def parse_range(header: str | None, total: int) -> tuple[int, int] | None:
    """'bytes=100-', 'bytes=100-199', 'bytes=-500' → (início, fim inclusivo). Só um intervalo."""
    if not header or not header.strip().lower().startswith("bytes="):
        return None
    spec = header.split("=", 1)[1].split(",")[0].strip()
    start_s, _, end_s = spec.partition("-")
    try:
        if start_s == "":
            length = int(end_s)
            if length <= 0:
                raise RangeNotSatisfiable
            start, end = max(0, total - length), total - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else total - 1
    except ValueError:
        return None
    if start >= total or start > end:
        raise RangeNotSatisfiable
    return start, min(end, total - 1)


def _open(job: DownloadJob) -> BinaryIO:
    # staging enquanto baixa; se já foi movido para o storagebox, abre de lá
    for path in (job.staging_path, job.final_path):
        if path is None:
            continue
        try:
            return open(path, "rb")
        except FileNotFoundError:
            continue
    raise FileNotFoundError(f"áudio de {job.video_id} não encontrado")


async def follow(job: DownloadJob, start: int, end: int | None) -> AsyncIterator[bytes]:
    """Lê [start, end] do arquivo, esperando os bytes que ainda não chegaram."""
    handle = _open(job)
    fd = handle.fileno()
    pos = start
    try:
        while end is None or pos <= end:
            size = os.fstat(fd).st_size
            if size > pos:
                want = min(CHUNK, size - pos) if end is None else min(CHUNK, end + 1 - pos, size - pos)
                data = os.pread(fd, want, pos)
                if data:
                    yield data
                    pos += len(data)
                    continue
            if job.state == "error":
                log.warning("stream %s interrompido: %s", job.video_id, job.error_code)
                return
            if job.download_done:
                if os.fstat(fd).st_size <= pos:
                    return
                continue
            await job.wait_change(WAIT_SLICE)
    finally:
        handle.close()


def live_response(job: DownloadJob, range_header: str | None) -> Response:
    headers = {
        "Cache-Control": "no-store",
        # nginx: não segurar a resposta em buffer
        "X-Accel-Buffering": "no",
        "X-Escutify-Source": "live",
    }
    total = job.total
    if not total:
        headers["Accept-Ranges"] = "none"
        return StreamingResponse(follow(job, 0, None), media_type=job.mime, headers=headers)

    headers["Accept-Ranges"] = "bytes"
    try:
        byte_range = parse_range(range_header, total)
    except RangeNotSatisfiable:
        return Response(status_code=416, headers={"Content-Range": f"bytes */{total}"})
    start, end = byte_range or (0, total - 1)
    headers["Content-Length"] = str(end - start + 1)
    status = 200
    if byte_range:
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{total}"
    return StreamingResponse(follow(job, start, end), status_code=status, media_type=job.mime, headers=headers)
