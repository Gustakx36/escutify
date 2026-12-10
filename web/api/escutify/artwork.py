"""Variações de tamanho de capas e cor predominante (para os gradientes do app)."""

from __future__ import annotations

import colorsys
import io
import re

from PIL import Image

# Capas de álbum do Spotify: mesmo hash, prefixo muda com o tamanho
_SPOTIFY_ALBUM_RE = re.compile(r"/image/ab67616d0000(?:4851|1e02|b273)([0-9a-f]{24})$")
_SPOTIFY_SIZES = {"small": "ab67616d00004851", "medium": "ab67616d00001e02", "large": "ab67616d0000b273"}
# Mosaico de playlist: mosaic.scdn.co/{60|300|640}/…
_MOSAIC_RE = re.compile(r"^(https://mosaic\.scdn\.co/)(\d+)(/.+)$")
_MOSAIC_SIZES = {"small": 60, "medium": 300, "large": 640}
# Google (YouTube Music): …=w120-h120-l90-rj
_GOOGLE_RE = re.compile(r"=w\d+-h\d+")
_GOOGLE_SIZES = {"small": 120, "medium": 300, "large": 544}


def variants(url: str | None) -> dict[str, str | None]:
    if not url:
        return {"small": None, "medium": None, "large": None}
    match = _SPOTIFY_ALBUM_RE.search(url)
    if match:
        return {k: f"https://i.scdn.co/image/{prefix}{match.group(1)}" for k, prefix in _SPOTIFY_SIZES.items()}
    match = _MOSAIC_RE.match(url)
    if match:
        return {k: f"{match.group(1)}{size}{match.group(3)}" for k, size in _MOSAIC_SIZES.items()}
    if _GOOGLE_RE.search(url):
        return {k: _GOOGLE_RE.sub(f"=w{size}-h{size}", url) for k, size in _GOOGLE_SIZES.items()}
    return {"small": url, "medium": url, "large": url}


def dominant_color(data: bytes) -> str | None:
    """Cor marcante da capa, já ajustada para servir de fundo num tema escuro."""
    try:
        image = Image.open(io.BytesIO(data)).convert("RGB")
    except Exception:
        return None
    image.thumbnail((64, 64))
    quantized = image.quantize(colors=8, method=Image.Quantize.MEDIANCUT)
    palette = quantized.getpalette() or []
    best: tuple[float, tuple[float, float, float]] | None = None
    for count, index in quantized.getcolors() or []:
        r, g, b = (c / 255 for c in palette[index * 3: index * 3 + 3])
        h, light, sat = colorsys.rgb_to_hls(r, g, b)
        # favorece cores vivas e frequentes; quase-preto e quase-branco valem pouco
        weight = count * (0.25 + sat) * (0.2 if light < 0.08 or light > 0.92 else 1.0)
        if best is None or weight > best[0]:
            best = (weight, (h, light, sat))
    if best is None:
        return None
    h, light, sat = best[1]
    light = min(max(light, 0.28), 0.42)
    sat = min(sat, 0.75) if sat > 0.12 else sat
    r, g, b = colorsys.hls_to_rgb(h, light, sat)
    return "#{:02x}{:02x}{:02x}".format(round(r * 255), round(g * 255), round(b * 255))
