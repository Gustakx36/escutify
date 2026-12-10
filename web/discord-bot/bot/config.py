from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Config:
    discord_token: str
    escutify_token: str
    escutify_url: str
    guild_ids: tuple[int, ...]

    @classmethod
    def load(cls) -> Config:
        discord_token = os.getenv("DISCORD_TOKEN", "").strip()
        escutify_token = os.getenv("ESCUTIFY_TOKEN", "").strip()
        escutify_url = os.getenv("ESCUTIFY_URL", "https://escutify.cutwise.site").strip().rstrip("/")
        raw_guilds = os.getenv("DISCORD_GUILD_IDS", "").strip()
        guild_ids = tuple(int(x.strip()) for x in raw_guilds.split(",") if x.strip())

        missing = []
        if not discord_token:
            missing.append("DISCORD_TOKEN")
        if not escutify_token:
            missing.append("ESCUTIFY_TOKEN")
        if missing:
            raise SystemExit(f"Defina no .env: {', '.join(missing)}")

        return cls(
            discord_token=discord_token,
            escutify_token=escutify_token,
            escutify_url=escutify_url,
            guild_ids=guild_ids,
        )
