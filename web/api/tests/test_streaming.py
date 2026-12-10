import asyncio

import pytest

from escutify.media import DownloadJob, classify_error
from escutify.streaming import RangeNotSatisfiable, follow, parse_range


@pytest.mark.parametrize("header,expected", [
    (None, None),
    ("bytes=0-", (0, 999)),
    ("bytes=100-199", (100, 199)),
    ("bytes=900-5000", (900, 999)),
    ("bytes=-100", (900, 999)),
    ("bytes=10-20, 30-40", (10, 20)),
    ("items=0-1", None),
    ("bytes=abc-", None),
])
def test_parse_range(header, expected):
    assert parse_range(header, 1000) == expected


@pytest.mark.parametrize("header", ["bytes=1000-", "bytes=500-100", "bytes=-0"])
def test_parse_range_unsatisfiable(header):
    with pytest.raises(RangeNotSatisfiable):
        parse_range(header, 1000)


@pytest.mark.parametrize("message,code", [
    ("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies", "youtube_blocked"),
    ("ERROR: [youtube] x: Sign in to confirm your age", "video_unavailable"),
    ("ERROR: [youtube] x: Video unavailable", "video_unavailable"),
    ("HTTP Error 429: Too Many Requests", "rate_limited"),
    ("ERROR: [youtube] x: Requested format is not available", "video_unavailable"),
    ("algo inesperado", "download_failed"),
])
def test_classify_error(message, code):
    assert classify_error(message) == code


async def test_follow_streams_while_file_grows(tmp_path):
    """O leitor entrega bytes antes de o download terminar e espera pelo resto."""
    payload = bytes(range(256)) * 1000  # 256 KB
    path = tmp_path / "audio.webm"
    path.write_bytes(b"")
    job = DownloadJob("abc")
    job.staging_path, job.total, job.state = path, len(payload), "downloading"

    async def writer():
        with open(path, "ab") as fh:
            for i in range(0, len(payload), 32 * 1024):
                fh.write(payload[i:i + 32 * 1024])
                fh.flush()
                job.downloaded = i + 32 * 1024
                job.notify()
                await asyncio.sleep(0.02)
        job.download_done = True
        job.notify()

    received = bytearray()
    first_chunk_before_done = None
    task = asyncio.create_task(writer())
    async for chunk in follow(job, 0, len(payload) - 1):
        if first_chunk_before_done is None:
            first_chunk_before_done = not job.download_done
        received += chunk
    await task
    assert bytes(received) == payload
    assert first_chunk_before_done is True


async def test_follow_range_waits_for_bytes_not_downloaded_yet(tmp_path):
    payload = b"x" * 100_000 + b"y" * 100_000
    path = tmp_path / "audio.webm"
    path.write_bytes(payload[:50_000])
    job = DownloadJob("abc")
    job.staging_path, job.total, job.state = path, len(payload), "downloading"

    async def finish_later():
        await asyncio.sleep(0.1)
        with open(path, "ab") as fh:
            fh.write(payload[50_000:])
        job.download_done = True
        job.notify()

    task = asyncio.create_task(finish_later())
    data = b"".join([c async for c in follow(job, 150_000, 150_009)])
    await task
    assert data == b"y" * 10


async def test_follow_stops_on_error(tmp_path):
    path = tmp_path / "audio.webm"
    path.write_bytes(b"a" * 10)
    job = DownloadJob("abc")
    job.staging_path, job.total, job.state = path, 1000, "downloading"

    async def fail():
        await asyncio.sleep(0.05)
        job.state = "error"
        job.notify()

    task = asyncio.create_task(fail())
    data = b"".join([c async for c in follow(job, 0, 999)])
    await task
    assert data == b"a" * 10
