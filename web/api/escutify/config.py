"""Configuração via variáveis de ambiente (ESCUTIFY_*).

Em produção elas vêm de /etc/escutify/escutify.env (ver DEPLOY.md).
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(f"ESCUTIFY_{name}")
    return value if value not in (None, "") else default


def _parse_tokens(raw: str) -> dict[str, str]:
    """'gustavo:abc123,namorada:def456' -> {'abc123': 'gustavo', 'def456': 'namorada'}"""
    tokens: dict[str, str] = {}
    for index, item in enumerate(p.strip() for p in raw.split(",")):
        if not item:
            continue
        name, sep, token = item.partition(":")
        if not sep:
            name, token = f"user{index + 1}", item
        if len(token.strip()) < 16:
            raise ValueError(f"Token de '{name}' muito curto (mínimo 16 caracteres)")
        tokens[token.strip()] = name.strip()
    return tokens


@dataclass(frozen=True)
class Settings:
    # tokens fixos de usuário comum (opcional; o normal é o admin gerar pelo app)
    tokens: dict[str, str]
    # disco LOCAL: SQLite + staging dos downloads em andamento
    data_dir: Path
    # storagebox (disco de rede): onde ficam os áudios prontos
    media_dir: Path
    max_downloads: int
    bulk_interval: float
    match_workers: int
    match_interval: float
    # ordem dos "clientes" do YouTube no yt-dlp; o próximo é tentado quando o
    # anterior é bloqueado ("not a bot", 429) ou não tem o formato
    ytdlp_clients: list[str]
    ytdlp_cookies: Path | None
    ytdlp_proxy: str | None
    log_level: str
    # tokens de administrador: podem gerar/revogar acessos pelo app
    admin_tokens: dict[str, str] = field(default_factory=dict)
    # argumentos extras do yt-dlp, como na linha de comando (ex.: PO Token do bgutil)
    ytdlp_args: str | None = None
    # pasta com os APKs publicados (escutify1.2.0.apk…) para a atualização automática
    app_dir: Path = Path("/mnt/appliance")
    # Concord (música no app do Windows): onde conferir a chave de cada pessoa
    concord_url: str = "https://concord.cutwise.site"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "escutify.db"

    @property
    def staging_dir(self) -> Path:
        return self.data_dir / "staging"

    @property
    def ytdlp_cache_dir(self) -> Path:
        return self.data_dir / "ytdlp-cache"

    @property
    def audio_dir(self) -> Path:
        return self.media_dir / "audio"

    @property
    def storage_marker(self) -> Path:
        # Só existe se o storagebox estiver montado: sem ele, a pasta vazia do
        # ponto de montagem estaria no disco local e encheríamos o SSD do VPS.
        return self.media_dir / ".escutify-storage"


def load_settings() -> Settings:
    tokens = _parse_tokens(_env("TOKENS", "") or "")
    admin_tokens = _parse_tokens(_env("ADMIN_TOKENS", "") or "")
    if not tokens and not admin_tokens:
        raise RuntimeError("Defina ESCUTIFY_ADMIN_TOKENS (ex.: 'gustavo:<token>')")
    cookies = _env("YTDLP_COOKIES")
    return Settings(
        tokens=tokens,
        admin_tokens=admin_tokens,
        data_dir=Path(_env("DATA_DIR", "/var/lib/escutify")),
        media_dir=Path(_env("MEDIA_DIR", "/mnt/storagebox/Escutify")),
        max_downloads=int(_env("MAX_DOWNLOADS", "2")),
        bulk_interval=float(_env("BULK_INTERVAL", "8")),
        # buscas em rajada no YouTube Music fazem o YouTube marcar o IP como robô
        match_workers=int(_env("MATCH_WORKERS", "1")),
        match_interval=float(_env("MATCH_INTERVAL", "2.5")),
        ytdlp_clients=[c.strip() for c in (_env("YTDLP_CLIENTS", "default;web_embedded") or "").split(";")
                       if c.strip()] or ["default"],
        ytdlp_cookies=Path(cookies) if cookies else None,
        ytdlp_proxy=_env("YTDLP_PROXY"),
        ytdlp_args=_env("YTDLP_ARGS"),
        app_dir=Path(_env("APP_DIR", "/mnt/appliance") or "/mnt/appliance"),
        concord_url=_env("CONCORD_URL", "https://concord.cutwise.site") or "https://concord.cutwise.site",
        log_level=(_env("LOG_LEVEL", "INFO") or "INFO").upper(),
    )
