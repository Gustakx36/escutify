"""Menu para escolher uma das faixas devolvidas pela API."""

from __future__ import annotations

from typing import Any

import discord

from .music import GuildPlayer, QueueItem


class PickTrackView(discord.ui.View):
    def __init__(self, tracks: list[dict[str, Any]], player: GuildPlayer, channel: discord.abc.Connectable) -> None:
        super().__init__(timeout=120)
        self.player = player
        self.channel = channel
        self.by_id = {str(t["id"]): t for t in tracks}

        menu = discord.ui.Select(placeholder="Escolha a música")
        for t in tracks[:5]:
            title = str(t.get("title") or "?")[:100]
            artist = str(t.get("artist") or "")
            menu.add_option(
                label=title,
                value=str(t["id"]),
                description=artist[:100] if artist else None,
            )
        menu.callback = self._picked
        self.add_item(menu)

    async def _picked(self, interaction: discord.Interaction) -> None:
        raw = interaction.data.get("values") if interaction.data else None
        if not raw:
            await interaction.response.send_message("Nada selecionado.", ephemeral=True)
            return
        track = self.by_id.get(raw[0])
        if track is None:
            await interaction.response.send_message("Faixa inválida.", ephemeral=True)
            return
        item = QueueItem.from_api(track)
        await interaction.response.send_message(f"Tocando **{item.label()}**")
        self.stop()
        await self.player.enqueue(item, self.channel)

    async def on_timeout(self) -> None:
        self.stop()
