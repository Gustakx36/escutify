"""Bot Discord do Escutify — /tocar link ou texto na API Escutify."""

from __future__ import annotations

import discord
from discord import app_commands

from .config import Config
from .escutify import EscutifyClient, EscutifyError
from .music import PlayerRegistry, QueueItem
from .pick import PickTrackView


def _user_voice(interaction: discord.Interaction) -> discord.VoiceChannel | None:
    if not interaction.user or not isinstance(interaction.user, discord.Member):
        return None
    if interaction.user.voice and interaction.user.voice.channel:
        ch = interaction.user.voice.channel
        if isinstance(ch, discord.VoiceChannel):
            return ch
    return None


class EscutifyBot(discord.Client):
    def __init__(self, config: Config) -> None:
        intents = discord.Intents.default()
        intents.guilds = True
        intents.voice_states = True
        super().__init__(intents=intents)
        self.config = config
        self.api = EscutifyClient(config.escutify_url, config.escutify_token)
        self.players = PlayerRegistry(self.api)
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        self._register_commands()
        try:
            info = await self.api.system()
            user = info.get("user", "?") if isinstance(info, dict) else "?"
            print(f"[escutify] API ok em {self.config.escutify_url} · usuário {user}")
        except EscutifyError as err:
            print(f"[escutify] AVISO: API falhou na subida: {err.message}")
        try:
            await self.api._request("GET", "/api/resolve", params={"q": "numb", "limit": 1}, timeout=15.0)
            print("[escutify] /api/resolve disponível")
        except EscutifyError as err:
            print(f"[escutify] AVISO: /api/resolve indisponível: {err.message}")
        if self.config.guild_ids:
            synced_global = await self.tree.sync()
            print(f"[discord] comandos globais: {[c.name for c in synced_global]}")
            for gid in self.config.guild_ids:
                guild = discord.Object(id=gid)
                self.tree.copy_global_to(guild=guild)
                synced = await self.tree.sync(guild=guild)
                names = [c.name for c in synced]
                print(f"[discord] comandos no servidor {gid}: {names}")
        else:
            synced = await self.tree.sync()
            print(f"[discord] comandos globais: {[c.name for c in synced]}")

    def _register_commands(self) -> None:
        async def play(interaction: discord.Interaction, consulta: str) -> None:
            print(f"[play] guild={interaction.guild_id} user={interaction.user} q={consulta!r}")
            channel = _user_voice(interaction)
            if channel is None:
                await interaction.response.send_message(
                    "**Primeiro:** entre num **canal de voz** (Entrar). Depois rode o comando de novo.",
                )
                return
            await interaction.response.defer()
            try:
                tracks = await self.api.resolve(consulta, limit=5)
                player = self.players.get(interaction.guild_id or 0)
                if len(tracks) == 1:
                    item = QueueItem.from_api(tracks[0])
                    await player.enqueue(item, channel)
                    pos = len(player.queue) + (1 if player.is_busy() else 0)
                    extra = f" (fila: {pos})" if pos > 1 else ""
                    await interaction.followup.send(f"**{item.label()}**{extra}")
                else:
                    view = PickTrackView(tracks, player, channel)
                    await interaction.followup.send(
                        f"**{len(tracks)} resultados** — escolha no menu:",
                        view=view,
                    )
            except EscutifyError as err:
                await interaction.followup.send(err.message)
            except Exception as err:
                await interaction.followup.send(f"Erro: {err}")

        @self.tree.command(name="tocar", description="Toca: link do YouTube ou busca (até 5 opções)")
        @app_commands.describe(consulta="Link ou nome da música")
        async def tocar(interaction: discord.Interaction, consulta: str) -> None:
            await play(interaction, consulta)

        @self.tree.command(name="fila", description="O que está tocando e a fila")
        async def fila(interaction: discord.Interaction) -> None:
            player = self.players.get(interaction.guild_id or 0)
            lines: list[str] = []
            if player.current:
                lines.append(f"**Agora:** {player.current.label()}")
            if player.queue:
                lines.append("**A seguir:**")
                for i, q in enumerate(player.queue, 1):
                    lines.append(f"{i}. {q.label()}")
            if not lines:
                await interaction.response.send_message("Nada na fila.", ephemeral=True)
                return
            await interaction.response.send_message("\n".join(lines))

        @self.tree.command(name="pular", description="Pula a faixa atual")
        async def pular(interaction: discord.Interaction) -> None:
            player = self.players.get(interaction.guild_id or 0)
            if await player.skip():
                await interaction.response.send_message("Pulado.")
            else:
                await interaction.response.send_message("Nada tocando.", ephemeral=True)

        @self.tree.command(name="parar", description="Para e sai da call")
        async def parar(interaction: discord.Interaction) -> None:
            player = self.players.get(interaction.guild_id or 0)
            await player.stop()
            await interaction.response.send_message("Parado.")


def main() -> None:
    config = Config.load()
    bot = EscutifyBot(config)

    @bot.event
    async def on_ready() -> None:
        print(f"[discord] logado como {bot.user} (id {bot.user and bot.user.id})")

    bot.run(config.discord_token)


if __name__ == "__main__":
    main()
