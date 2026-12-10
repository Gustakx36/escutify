"""Fila e reprodução em canal de voz (FFmpeg → PCM para o Discord)."""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

import discord

if TYPE_CHECKING:
    from .escutify import EscutifyClient


def _ffmpeg_before_options(auth_header: str) -> str:
    """Bearer na API Escutify (discord.py 2.x não tem parâmetro headers= no FFmpegPCMAudio)."""
    line = f"Authorization: {auth_header}\r\n".replace('"', '\\"')
    return (
        "-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5 -nostdin "
        f'-headers "{line}"'
    )


@dataclass
class QueueItem:
    track_id: str
    title: str
    artist: str

    @classmethod
    def from_api(cls, row: dict[str, Any]) -> QueueItem:
        return cls(
            track_id=str(row["id"]),
            title=str(row.get("title") or "Sem título"),
            artist=str(row.get("artist") or ""),
        )

    def label(self) -> str:
        return f"{self.title}" + (f" — {self.artist}" if self.artist else "")


class GuildPlayer:
    def __init__(self, guild_id: int, client: EscutifyClient) -> None:
        self.guild_id = guild_id
        self.api = client
        self.queue: deque[QueueItem] = deque()
        self.current: QueueItem | None = None
        self.voice: discord.VoiceClient | None = None
        self._lock = asyncio.Lock()

    def is_busy(self) -> bool:
        return self.voice is not None and (self.voice.is_playing() or self.voice.is_paused())

    async def ensure_voice(self, channel: discord.abc.Connectable) -> discord.VoiceClient:
        if self.voice and self.voice.is_connected():
            if getattr(self.voice.channel, "id", None) != getattr(channel, "id", None):
                await self.voice.move_to(channel)
            return self.voice
        self.voice = await channel.connect()
        return self.voice

    async def enqueue(self, item: QueueItem, channel: discord.abc.Connectable) -> None:
        async with self._lock:
            self.queue.append(item)
            start = not self.is_busy()
        await self.ensure_voice(channel)
        if start:
            async with self._lock:
                if not self.is_busy():
                    await self._play_next()

    async def skip(self) -> bool:
        async with self._lock:
            voice = self.voice
            playing = voice is not None and voice.is_playing()
            advance = not playing and bool(self.queue)
            if not playing and not advance:
                return False
        if playing and voice:
            voice.stop()
            return True
        async with self._lock:
            await self._play_next()
        return True

    async def stop(self) -> None:
        async with self._lock:
            self.queue.clear()
            self.current = None
            voice = self.voice
            self.voice = None
        if voice:
            if voice.is_playing() or voice.is_paused():
                voice.stop()
            await voice.disconnect()

    async def pause(self, paused: bool) -> None:
        if not self.voice:
            return
        if paused and self.voice.is_playing():
            self.voice.pause()
        elif not paused and self.voice.is_paused():
            self.voice.resume()

    async def _play_next(self) -> None:
        if not self.voice or not self.voice.is_connected():
            return
        if not self.queue:
            self.current = None
            return
        item = self.queue.popleft()
        self.current = item
        url = self.api.stream_url(item.track_id)
        loop = self.voice.loop

        def after(error: Exception | None) -> None:
            if error:
                print(f"[guild {self.guild_id}] playback error: {error}")
            asyncio.run_coroutine_threadsafe(self._after_track(), loop)

        try:
            await self.api.mark_played(item.track_id)
        except Exception as exc:
            print(f"[guild {self.guild_id}] played: {exc}")

        source = discord.FFmpegPCMAudio(
            url,
            before_options=_ffmpeg_before_options(self.api.auth_header),
            options="-vn",
        )
        self.voice.play(source, after=after)

    async def _after_track(self) -> None:
        async with self._lock:
            if self.queue:
                await self._play_next()


class PlayerRegistry:
    def __init__(self, api: EscutifyClient) -> None:
        self._api = api
        self._players: dict[int, GuildPlayer] = {}

    def get(self, guild_id: int) -> GuildPlayer:
        if guild_id not in self._players:
            self._players[guild_id] = GuildPlayer(guild_id, self._api)
        return self._players[guild_id]
