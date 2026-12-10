"""Cliente HTTP da API Escutify."""

from __future__ import annotations

from typing import Any

import httpx


class EscutifyError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class EscutifyClient:
    def __init__(self, base_url: str, token: str) -> None:
        self._base = base_url.rstrip("/")
        self._token = token

    @property
    def auth_header(self) -> str:
        return f"Bearer {self._token}"

    def stream_url(self, track_id: str) -> str:
        return f"{self._base}/api/tracks/{track_id}/stream"

    async def _request(self, method: str, path: str, *, timeout: float | None = None, **kwargs: Any) -> Any:
        t = timeout or 90.0
        try:
            async with httpx.AsyncClient(
                base_url=self._base,
                headers={"Authorization": self.auth_header},
                timeout=httpx.Timeout(t, connect=10.0),
            ) as client:
                r = await client.request(method, path, **kwargs)
        except httpx.TimeoutException:
            raise EscutifyError(0, "timeout", f"A API demorou demais ({self._base}).") from None
        except httpx.RequestError as exc:
            raise EscutifyError(0, "network", f"Sem conexão com a API: {exc}") from None

        if r.status_code >= 400:
            body: Any = {}
            if r.headers.get("content-type", "").startswith("application/json"):
                try:
                    body = r.json()
                except ValueError:
                    body = {}
            err = body.get("detail", body) if isinstance(body, dict) else {}
            if isinstance(err, dict) and "message" in err:
                raise EscutifyError(
                    r.status_code,
                    str(err.get("code", "error")),
                    str(err["message"]),
                )
            if r.status_code == 502:
                raise EscutifyError(502, "bad_gateway", f"Servidor fora do ar em {self._base} (502).")
            if r.status_code == 404:
                raise EscutifyError(
                    404,
                    "not_found",
                    "A API não tem `/api/resolve` — atualize o servidor Escutify e tente de novo.",
                )
            raise EscutifyError(r.status_code, "error", r.text[:200] if r.text else f"HTTP {r.status_code}")
        if r.status_code == 204:
            return None
        if not r.content:
            return None
        return r.json()

    async def system(self) -> dict[str, Any]:
        return await self._request("GET", "/api/system", timeout=15.0)

    async def resolve(self, q: str, limit: int = 5) -> list[dict[str, Any]]:
        """Link → 1 faixa; texto → até `limit` opções."""
        data = await self._request(
            "GET",
            "/api/resolve",
            params={"q": q, "limit": limit},
            timeout=90.0,
        )
        if not isinstance(data, dict):
            raise EscutifyError(0, "invalid_response", "Resposta inválida da API.")
        tracks = data.get("tracks")
        if not isinstance(tracks, list) or not tracks:
            raise EscutifyError(0, "invalid_response", "Nenhuma faixa na resposta.")
        return tracks

    async def mark_played(self, track_id: str) -> None:
        await self._request("POST", f"/api/tracks/{track_id}/played", json={})
