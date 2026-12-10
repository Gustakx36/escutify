from pathlib import Path

import pytest

from escutify import artwork
from escutify.spotify import SpotifyError, parse_embed, parse_playlist_id

EMBED_HTML = (Path(__file__).parent / "fixtures" / "embed_playlist.html").read_text(encoding="utf-8")


@pytest.mark.parametrize("text", [
    "https://open.spotify.com/playlist/4ksH6Esaxd98nvUg0RTdf9?si=f927b373d2a24a32",
    "https://open.spotify.com/intl-pt/playlist/4ksH6Esaxd98nvUg0RTdf9",
    "https://open.spotify.com/embed/playlist/4ksH6Esaxd98nvUg0RTdf9?utm_source=generator",
    "spotify:playlist:4ksH6Esaxd98nvUg0RTdf9",
    "  4ksH6Esaxd98nvUg0RTdf9  ",
])
def test_parse_playlist_id(text):
    assert parse_playlist_id(text) == "4ksH6Esaxd98nvUg0RTdf9"


@pytest.mark.parametrize("text", [
    "https://open.spotify.com/track/6gGBL1uMBcNUOzSYfKreID",
    "https://example.com/playlist/curta",
    "",
])
def test_parse_playlist_id_rejects(text):
    assert parse_playlist_id(text) is None


def test_parse_embed_real_page():
    playlist, tracks = parse_embed("4ksH6Esaxd98nvUg0RTdf9", EMBED_HTML)
    assert playlist["name"] == "Eletronicsssss"
    assert playlist["owner"] == "Gusta"
    assert playlist["color"] == "#485656"
    assert playlist["image"].startswith("https://mosaic.scdn.co/640/")
    assert len(tracks) == 71
    first = tracks[0]
    assert first == {
        "id": "6gGBL1uMBcNUOzSYfKreID",
        "title": "Had Some Drinks",
        "artist": "Two Feet",
        "duration_ms": 140973,
        "explicit": True,
    }
    assert len({t["id"] for t in tracks}) == len(tracks)


def test_parse_embed_changed_layout():
    with pytest.raises(SpotifyError) as exc:
        parse_embed("x", "<html>sem dados</html>")
    assert exc.value.code == "parse_error"


def test_artwork_variants_spotify_album():
    url = "https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02f31382d7bd220e2c6b3f7f14"
    v = artwork.variants(url)
    assert v["small"] == "https://i.scdn.co/image/ab67616d00004851f31382d7bd220e2c6b3f7f14"
    assert v["large"] == "https://i.scdn.co/image/ab67616d0000b273f31382d7bd220e2c6b3f7f14"


def test_artwork_variants_mosaic_and_google():
    assert artwork.variants("https://mosaic.scdn.co/640/abc")["medium"] == "https://mosaic.scdn.co/300/abc"
    g = artwork.variants("https://lh3.googleusercontent.com/xyz=w120-h120-l90-rj")
    assert g["large"] == "https://lh3.googleusercontent.com/xyz=w544-h544-l90-rj"
