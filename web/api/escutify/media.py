"""Motor de áudio.

Fluxo de uma música que ainda não está salva:

  yt-dlp ──► staging local (SSD)  ──► resposta HTTP lê o arquivo enquanto cresce
                  │
                  └─ terminou ──► cópia atômica para o storagebox ──► tabela `media`
                                  (tag "salva" no app; próximas vezes nem chama o yt-dlp)

O áudio vai como o YouTube entrega (Opus em WebM, ~130-160 kbps): sem
reencodar, sem ffmpeg, CPU quase zero. Um único download por vídeo, mesmo que
várias pessoas peçam ao mesmo tempo; o download continua até o fim mesmo se o
ouvinte pular a música.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import shlex
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import aiosqlite
import yt_dlp
from yt_dlp import YoutubeDL

from .config import Settings
from .db import Database

log = logging.getLogger("escutify.media")

# Opus/WebM (formato 251); evita as variantes "drc" (compressão de dinâmica)
AUDIO_FORMAT = (
    "bestaudio[acodec=opus][format_id!*=drc]/bestaudio[acodec=opus]/bestaudio[ext=webm]/bestaudio/best"
)
MIME_BY_EXT = {
    "webm": "audio/webm",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "ogg": "audio/ogg",
    "opus": "audio/ogg",
    "mp3": "audio/mpeg",
}
JOB_TTL = 15 * 60          # quanto tempo um job concluído fica na memória (status/progresso)
FAILED_RETRY_AFTER = 20    # segundos antes de tentar de novo um vídeo que falhou
STICKY_CLIENT_FOR = 30 * 60  # depois de um bloqueio, usa o cliente que funcionou por esse tempo
# erros em que vale tentar outro cliente do YouTube antes de desistir
RETRYABLE_WITH_OTHER_CLIENT = {"youtube_blocked", "rate_limited", "video_unavailable"}

ERROR_MESSAGES = {
    "youtube_blocked": "O YouTube bloqueou o servidor (pediu login). Configure os cookies do yt-dlp.",
    "rate_limited": "O YouTube limitou as requisições. Espere alguns minutos.",
    "video_unavailable": "Esse vídeo não está disponível. Escolha outra versão da música.",
    "download_failed": "Falha ao baixar o áudio.",
}


class _YtdlpLogger:
    def debug(self, msg: str) -> None:
        log.debug(msg)

    def info(self, msg: str) -> None:
        log.debug(msg)

    def warning(self, msg: str) -> None:
        log.warning(msg)

    def error(self, msg: str) -> None:
        log.error(msg)


def parse_ytdlp_args(raw: str) -> dict[str, Any]:
    """'--extractor-args "youtubepot-bgutilhttp:base_url=http://bgutil:4416" --cookies x'
    → só as opções que esses argumentos mudam, já no formato da API do yt-dlp."""
    parsed = yt_dlp.parse_options(shlex.split(raw)).ydl_opts
    defaults = yt_dlp.parse_options([]).ydl_opts
    return {key: value for key, value in parsed.items() if defaults.get(key) != value}


def with_player_client(opts: dict[str, Any], client: str) -> dict[str, Any]:
    """Escolhe o cliente do YouTube sem apagar outros extractor_args (ex.: PO Token)."""
    extractor_args = {ie: dict(args) for ie, args in (opts.get("extractor_args") or {}).items()}
    extractor_args.setdefault("youtube", {})["player_client"] = client.split(",")
    return {**opts, "extractor_args": extractor_args}


def base_ytdlp_opts(settings: Settings) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "noprogress": True,
        "logger": _YtdlpLogger(),
        "cachedir": str(settings.ytdlp_cache_dir),
        "socket_timeout": 20,
        "retries": 5,
        "extractor_retries": 2,
    }
    if settings.ytdlp_cookies:
        opts["cookiefile"] = str(settings.ytdlp_cookies)
    if settings.ytdlp_proxy:
        opts["proxy"] = settings.ytdlp_proxy
    if settings.ytdlp_args:
        opts.update(parse_ytdlp_args(settings.ytdlp_args))
    return opts


def classify_error(message: str) -> str:
    m = message.lower()
    if "not a bot" in m or ("sign in to confirm" in m and "age" not in m):
        return "youtube_blocked"
    if "429" in m or "too many requests" in m:
        return "rate_limited"
    if any(s in m for s in (
        "video unavailable", "private video", "has been removed", "is not available",
        "confirm your age", "copyright", "members-only", "requested format is not available",
        "playback on other websites", "page needs to be reloaded",
    )):
        return "video_unavailable"
    return "download_failed"


def _copy_atomic(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    shutil.copyfile(src, tmp)
    os.replace(tmp, dest)


class DownloadJob:
    def __init__(self, video_id: str, owner: str | None = None, persist: bool = True):
        self.video_id = video_id
        # quem pediu primeiro: o espaço do arquivo conta para essa pessoa
        self.owner = owner
        # False = prévia de versão: toca, mas não vai para o storagebox (a não ser que
        # a versão seja escolhida depois — aí o arquivo baixado é aproveitado)
        self.persist = persist
        # queued → resolving → downloading → finalizing → done | error
        self.state = "queued"
        self.total: int | None = None
        self.downloaded = 0
        self.ext: str | None = None
        self.mime = "audio/webm"
        self.codec: str | None = None
        self.bitrate: float | None = None
        self.staging_path: Path | None = None
        self.final_path: Path | None = None
        self.download_done = False
        self.cached = False
        self.error: str | None = None
        self.error_code: str | None = None
        self.created_at = time.time()
        self.finished_at: float | None = None
        # `ready`: já dá para começar a ler (arquivo existe e tamanho conhecido) ou falhou
        self.ready = asyncio.Event()
        self.finished = asyncio.Event()
        self._changed = asyncio.Event()

    @property
    def active(self) -> bool:
        return self.state in ("queued", "resolving", "downloading", "finalizing")

    @property
    def progress(self) -> float | None:
        if self.download_done:
            return 1.0
        if not self.total:
            return None
        return min(self.downloaded / self.total, 1.0)

    def notify(self) -> None:
        event, self._changed = self._changed, asyncio.Event()
        event.set()

    async def wait_change(self, timeout: float) -> None:
        try:
            await asyncio.wait_for(self._changed.wait(), timeout)
        except asyncio.TimeoutError:
            pass

    def as_dict(self) -> dict[str, Any]:
        return {
            "video_id": self.video_id,
            "state": self.state,
            "progress": self.progress,
            "downloaded": self.downloaded,
            "total": self.total,
            "error": self.error_code,
        }


class MediaManager:
    def __init__(self, settings: Settings, db: Database):
        self.settings = settings
        self.db = db
        self.jobs: dict[str, DownloadJob] = {}
        self._semaphore = asyncio.Semaphore(settings.max_downloads)
        self._executor = ThreadPoolExecutor(max_workers=settings.max_downloads, thread_name_prefix="ytdlp")
        self._tasks: set[asyncio.Task[Any]] = set()
        self._sticky_client: str | None = None
        self._sticky_until = 0.0
        self.last_error: tuple[str, float] | None = None  # (código, quando) para a tela de Ajustes

    async def start(self) -> None:
        staging = self.settings.staging_dir
        # downloads interrompidos por restart não têm como ser retomados: limpa
        shutil.rmtree(staging, ignore_errors=True)
        staging.mkdir(parents=True, exist_ok=True)
        self.settings.ytdlp_cache_dir.mkdir(parents=True, exist_ok=True)
        if self.storage_available():
            self.settings.audio_dir.mkdir(parents=True, exist_ok=True)
            log.info("storagebox OK em %s", self.settings.media_dir)
        else:
            log.warning(
                "storagebox INDISPONÍVEL (%s não existe): músicas vão tocar mas não serão salvas",
                self.settings.storage_marker,
            )

    async def stop(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        self._executor.shutdown(wait=False, cancel_futures=True)

    def _spawn(self, coro: Any) -> None:
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def storage_available(self) -> bool:
        try:
            return self.settings.storage_marker.is_file()
        except OSError:
            return False

    def final_path(self, video_id: str, ext: str) -> Path:
        # O storagebox (SMB) não diferencia maiúsculas: IDs do YouTube que só
        # diferem na caixa colidiriam. O sufixo do hash desempata.
        digest = hashlib.sha1(video_id.encode()).hexdigest()
        return self.settings.audio_dir / digest[:2] / f"{video_id}.{digest[2:8]}.{ext}"

    async def cached_file(self, video_id: str) -> tuple[Path, aiosqlite.Row] | None:
        row = await self.db.get_media(video_id)
        if row is None:
            return None
        path = self.settings.media_dir / row["path"]
        try:
            stat = await asyncio.to_thread(path.stat)
        except FileNotFoundError:
            if self.storage_available():
                log.warning("áudio %s sumiu do storagebox; vai baixar de novo", video_id)
                await self.db.delete_media(video_id)
            return None
        except OSError as exc:
            log.warning("storagebox ilegível (%s); tocando %s sem cache", exc, video_id)
            return None
        if stat.st_size != row["size"]:
            log.warning("áudio %s com tamanho errado no storagebox; vai baixar de novo", video_id)
            await self.db.delete_media(video_id)
            return None
        return path, row

    def active_jobs(self) -> list[DownloadJob]:
        return [job for job in self.jobs.values() if job.active]

    def ensure_download(self, video_id: str, owner: str | None = None, persist: bool = True) -> DownloadJob:
        """Devolve o job em andamento/recente desse vídeo ou inicia um novo."""
        job = self.jobs.get(video_id)
        if job is not None:
            recently_failed = job.state == "error" and time.time() - (job.finished_at or 0) < FAILED_RETRY_AFTER
            if job.state != "error" or recently_failed:
                if persist and not job.persist:
                    self._promote(job, owner)
                return job
        job = DownloadJob(video_id, owner, persist)
        self.jobs[video_id] = job
        self._spawn(self._run(job))
        return job

    async def _run(self, job: DownloadJob) -> None:
        loop = asyncio.get_running_loop()
        cancelled = False
        try:
            async with self._semaphore:
                job.state = "resolving"
                job.notify()
                started = time.monotonic()
                filepath, info = await loop.run_in_executor(
                    self._executor, self._download_blocking, job, loop
                )
            self._apply_info(job, filepath, info)
            job.staging_path = Path(filepath)
            size = job.staging_path.stat().st_size
            if job.total and size != job.total:
                log.warning("%s: tamanho final %d difere do anunciado %d", job.video_id, size, job.total)
            job.total = job.downloaded = size
            job.download_done = True
            job.state = "finalizing"
            job.ready.set()
            job.notify()
            log.info("baixado %s (%.1f MB, %s %s kbps) em %.1fs", job.video_id, size / 1e6, job.codec,
                     round(job.bitrate) if job.bitrate else "?", time.monotonic() - started)
            if job.persist:
                await self._finalize(job)
            job.state = "done"
        except asyncio.CancelledError:
            cancelled = True
            raise
        except Exception as exc:
            message = str(exc)
            job.state = "error"
            job.error = message
            job.error_code = classify_error(message)
            log.warning("download %s falhou [%s]: %s", job.video_id, job.error_code, message)
        finally:
            job.finished_at = time.time()
            job.ready.set()
            job.finished.set()
            job.notify()
            if not cancelled:
                self._spawn(self._expire(job))

    def youtube_status(self) -> dict[str, Any]:
        sticky = self._sticky_client if time.time() < self._sticky_until else None
        return {
            "client": sticky or self.settings.ytdlp_clients[0],
            "fallback_active": sticky is not None,
            "last_error": self.last_error[0] if self.last_error else None,
            "last_error_at": self.last_error[1] if self.last_error else None,
        }

    def _client_order(self) -> list[str]:
        chain = list(self.settings.ytdlp_clients)
        sticky = self._sticky_client
        if sticky in chain and time.time() < self._sticky_until:
            chain.remove(sticky)
            chain.insert(0, sticky)
        return chain

    def _download_blocking(self, job: DownloadJob, loop: asyncio.AbstractEventLoop) -> tuple[str, dict[str, Any]]:
        started_writing = False

        def hook(d: dict[str, Any]) -> None:
            nonlocal started_writing
            if d.get("status") not in ("downloading", "finished"):
                return
            started_writing = True
            info = d.get("info_dict") or {}
            loop.call_soon_threadsafe(
                self._on_progress, job, d.get("filename"),
                d.get("total_bytes") or info.get("filesize"), d.get("downloaded_bytes") or 0, info,
            )

        order = self._client_order()
        info: dict[str, Any] | None = None
        for index, client in enumerate(order):
            opts = {
                **base_ytdlp_opts(self.settings),
                "format": AUDIO_FORMAT,
                "outtmpl": {"default": str(self.settings.staging_dir / "%(id)s.%(ext)s")},
                # grava direto no nome final (sem .part) para o stream ler o mesmo arquivo
                "nopart": True,
                "continuedl": False,
                "overwrites": True,
                "noplaylist": True,
                # bytes do stream == bytes do cache: nenhuma correção pós-download
                "fixup": "never",
                "progress_hooks": [hook],
            }
            if client != "default":
                opts = with_player_client(opts, client)
            try:
                with YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(f"https://www.youtube.com/watch?v={job.video_id}", download=True)
            except Exception as exc:
                code = classify_error(str(exc))
                if code in ("youtube_blocked", "rate_limited"):
                    self.last_error = (code, time.time())
                # depois que bytes foram gravados não dá para trocar de fonte sem
                # quebrar quem já está ouvindo
                if started_writing or code not in RETRYABLE_WITH_OTHER_CLIENT or index == len(order) - 1:
                    raise
                log.info("%s: cliente '%s' falhou [%s]; tentando '%s'", job.video_id, client, code, order[index + 1])
                continue
            if index > 0:
                self._sticky_client, self._sticky_until = client, time.time() + STICKY_CLIENT_FOR
                log.info("usando cliente '%s' do YouTube pelos próximos %d min", client, STICKY_CLIENT_FOR // 60)
            break
        if not info:
            raise RuntimeError("yt-dlp não retornou informações")
        download = (info.get("requested_downloads") or [info])[0]
        filepath = download.get("filepath") or download.get("_filename")
        if not filepath:
            raise RuntimeError("yt-dlp não informou o arquivo baixado")
        return filepath, {k: download.get(k, info.get(k)) for k in ("ext", "acodec", "abr", "tbr")}

    def _apply_info(self, job: DownloadJob, filename: str | None, info: dict[str, Any]) -> None:
        if job.ext is None:
            job.ext = info.get("ext") or (Path(filename).suffix.lstrip(".") if filename else None) or "webm"
            job.mime = MIME_BY_EXT.get(job.ext, "application/octet-stream")
        job.codec = job.codec or info.get("acodec")
        job.bitrate = job.bitrate or info.get("abr") or info.get("tbr")

    def _on_progress(self, job: DownloadJob, filename: str | None, total: Any,
                     downloaded: Any, info: dict[str, Any]) -> None:
        if job.staging_path is None and filename:
            job.staging_path = Path(filename)
            self._apply_info(job, filename, info)
        if total and not job.total:
            job.total = int(total)
        job.downloaded = max(job.downloaded, int(downloaded))
        if job.state == "resolving":
            job.state = "downloading"
        if job.staging_path is not None and not job.ready.is_set():
            job.ready.set()
        job.notify()

    def _promote(self, job: DownloadJob, owner: str | None) -> None:
        """Uma prévia passou a ser "de verdade" (a versão foi escolhida e tocada)."""
        job.persist = True
        job.owner = job.owner or owner
        if job.state == "done" and not job.cached and job.staging_path is not None:
            async def finalize_now() -> None:
                try:
                    await self._finalize(job)
                    # o download tinha "terminado" na hora da prévia; marcar agora faz o
                    # /api/live avisar o app de que a música passou a estar salva
                    job.finished_at = time.time()
                except Exception as exc:
                    log.warning("não consegui salvar a prévia %s: %s", job.video_id, exc)
                finally:
                    job.notify()
            self._spawn(finalize_now())

    async def _finalize(self, job: DownloadJob) -> None:
        src = job.staging_path
        assert src is not None
        if not self.storage_available():
            log.warning("storagebox indisponível: %s tocou mas NÃO foi salvo", job.video_id)
            return
        dest = self.final_path(job.video_id, job.ext or "webm")
        await asyncio.to_thread(_copy_atomic, src, dest)
        await self.db.save_media(
            job.video_id, dest.relative_to(self.settings.media_dir).as_posix(),
            job.total or 0, job.mime, job.codec, job.bitrate, job.owner,
        )
        job.final_path = dest
        job.cached = True
        # quem está ouvindo segue lendo pelo descritor já aberto
        try:
            src.unlink()
        except OSError:
            pass
        log.info("salvo no storagebox: %s", dest)

    async def delete_files(self, rows: list[aiosqlite.Row]) -> tuple[int, int]:
        """Apaga áudios do storagebox (e da tabela media). Devolve (arquivos, bytes)."""
        files = freed = 0
        for row in rows:
            path = self.settings.media_dir / row["path"]
            try:
                await asyncio.to_thread(path.unlink)
            except FileNotFoundError:
                pass
            except OSError as exc:
                log.warning("não consegui apagar %s: %s", path, exc)
                continue
            await self.db.delete_media(row["video_id"])
            # job concluído na memória ainda diria "salva"
            job = self.jobs.get(row["video_id"])
            if job is not None and not job.active:
                del self.jobs[row["video_id"]]
            files += 1
            freed += row["size"] or 0
        return files, freed

    async def _expire(self, job: DownloadJob) -> None:
        await asyncio.sleep(JOB_TTL)
        if self.jobs.get(job.video_id) is job:
            del self.jobs[job.video_id]
        if job.staging_path is not None:
            try:
                job.staging_path.unlink()
            except OSError:
                pass
