"""Quem é quem: tokens fixos do .env (admin/usuário) + acessos gerados pelo admin no app.

Os acessos gerados ficam no SQLite só como hash SHA-256: o token aparece uma
única vez, na resposta de quem gerou.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass

from .config import Settings
from .db import Database

TOKEN_PREFIX = "esc_"
TOUCH_EVERY = 300  # atualiza "último uso" no máximo a cada 5 min por token


@dataclass(frozen=True)
class Identity:
    user: str
    role: str  # "admin" | "user"
    token_id: int | None = None  # None = token fixo do .env

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(24)


class Auth:
    def __init__(self, settings: Settings, db: Database):
        self.settings = settings
        self.db = db
        self._cache: dict[str, Identity] = {}
        self._touched: dict[int, float] = {}

    async def resolve(self, token: str) -> Identity | None:
        if not token:
            return None
        for known, user in self.settings.admin_tokens.items():
            if hmac.compare_digest(token.encode(), known.encode()):
                return Identity(user, "admin")
        for known, user in self.settings.tokens.items():
            if hmac.compare_digest(token.encode(), known.encode()):
                return Identity(user, "user")
        digest = hash_token(token)
        identity = self._cache.get(digest)
        if identity is None:
            row = await self.db.find_access_token(digest)
            if row is None:
                return None
            identity = Identity(row["name"], "user", row["id"])
            self._cache[digest] = identity
        if identity.token_id is not None:
            now = time.time()
            if now - self._touched.get(identity.token_id, 0) > TOUCH_EVERY:
                self._touched[identity.token_id] = now
                await self.db.touch_access_token(identity.token_id)
        return identity

    async def create(self, name: str, created_by: str) -> tuple[int, str]:
        token = new_token()
        token_id = await self.db.create_access_token(name, hash_token(token), token[-4:], created_by)
        return token_id, token

    async def revoke(self, token_id: int) -> bool:
        revoked = await self.db.revoke_access_token(token_id)
        # tira do cache na hora: o próximo request com esse token já é recusado
        self._cache = {h: i for h, i in self._cache.items() if i.token_id != token_id}
        return revoked

    async def revoke_all(self, name: str) -> int:
        ids = set(await self.db.revoke_tokens_of(name))
        self._cache = {h: i for h, i in self._cache.items() if i.token_id not in ids}
        return len(ids)

    def is_fixed(self, name: str) -> bool:
        """Nome com token fixo no .env (não dá para revogar/regerar pelo app)."""
        return name in self.settings.admin_tokens.values() or name in self.settings.tokens.values()
