"""Normalização de texto para busca e comparação de títulos."""

from __future__ import annotations

import re
import unicodedata

_PUNCT = re.compile(r"[^\w\s]", re.UNICODE)
_SPACES = re.compile(r"\s+")


def normalize(text: str | None) -> str:
    """'Ação & Reação (Ao Vivo)' -> 'acao and reacao ao vivo'"""
    if not text:
        return ""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.lower().replace("&", " and ").replace("_", " ")
    text = _PUNCT.sub(" ", text)
    return _SPACES.sub(" ", text).strip()


def split_artists(display: str) -> list[str]:
    """O embed só entrega 'Major Lazer, MØ, DJ Snake'. A divisão é heurística
    ('Tyler, The Creator' vira duas partes), por isso a string original é
    mantida para exibição e só a lista é usada na pontuação de matches."""
    return [a.strip() for a in display.split(",") if a.strip()]
