import json
from pathlib import Path

import pytest

from escutify.matcher import ACCEPT_SCORE, CONFIDENT_SCORE, Matcher, clean_title, parse_video_id, score_candidate

# candidatos reais do YouTube Music para faixas da playlist de exemplo
CASES = json.loads((Path(__file__).parent / "fixtures" / "candidates.json").read_text(encoding="utf-8"))


def ranked(case_title):
    case = CASES[case_title]
    scored = [
        (score_candidate(case["title"], case["artist"], case["duration_ms"], case["explicit"], c), c)
        for c in case["candidates"]
    ]
    return sorted(scored, key=lambda x: x[0], reverse=True)


@pytest.mark.parametrize("title,expected", [
    ("Lean On (feat. MØ & DJ Snake)", "Lean On"),
    ("Opr - Original Mix", "Opr - Original Mix"),
    ("Song (Remastered 2011)", "Song"),
    ("Song - Remastered 2009", "Song"),
    ("Song - Radio Edit", "Song"),
    ("Lalalalala - Gaullin Remix", "Lalalalala - Gaullin Remix"),
    ("Track feat. Someone", "Track"),
])
def test_clean_title(title, expected):
    assert clean_title(title) == expected


@pytest.mark.parametrize("text,expected", [
    ("https://www.youtube.com/watch?v=xj-izU6w7S4&t=3", "xj-izU6w7S4"),
    ("https://music.youtube.com/watch?v=_mmHxzGjUZQ&si=abc", "_mmHxzGjUZQ"),
    ("https://youtu.be/xj-izU6w7S4", "xj-izU6w7S4"),
    ("https://www.youtube.com/shorts/xj-izU6w7S4", "xj-izU6w7S4"),
    ("xj-izU6w7S4", "xj-izU6w7S4"),
    ("https://example.com/nada", None),
])
def test_parse_video_id(text, expected):
    assert parse_video_id(text) == expected


def test_exact_studio_track_is_confident():
    score, best = ranked("Had Some Drinks")[0]
    assert best["video_id"] == "xj-izU6w7S4"
    assert score >= CONFIDENT_SCORE


def test_featured_artist_missing_in_youtube_still_matches():
    score, best = ranked("Lean On (feat. MØ & DJ Snake)")[0]
    assert "Lean On" in best["title"]
    assert score >= CONFIDENT_SCORE


def test_remix_requested_picks_remix():
    score, best = ranked("Heads Will Roll - A-Trak Remix")[0]
    assert "A-Trak" in best["title"]
    assert score >= CONFIDENT_SCORE


def test_slowed_original_rejects_non_slowed_version():
    # o Spotify pede a versão "SUPER slowed"; a "jumpstyle version" é outra música
    for score, cand in ranked("#voyuitwaaien - SUPER slowed -pitch"):
        if "jumpstyle" in cand["title"]:
            assert score < ACCEPT_SCORE


def test_no_good_candidate_means_no_match():
    assert ranked("Crawler - slowed")[0][0] < ACCEPT_SCORE


def test_live_version_penalized():
    base = {"title": "Warriors", "artist": "Imagine Dragons", "duration": 170, "explicit": False, "kind": "song"}
    studio = score_candidate("Warriors", "Imagine Dragons", 170_000, False, base)
    live = score_candidate("Warriors", "Imagine Dragons", 170_000, False, {**base, "title": "Warriors (Live)"})
    assert studio - live >= 0.25


def test_far_duration_is_rejected():
    cand = {"title": "Warriors", "artist": "Imagine Dragons", "duration": 600, "explicit": False, "kind": "video"}
    assert score_candidate("Warriors", "Imagine Dragons", 170_000, False, cand) < ACCEPT_SCORE


def test_get_artist_parses_ytmusic_page(monkeypatch):
    raw = {
        "name": "Legiao Urbana", "description": "Banda.", "subscribers": "1.8M", "monthlyListeners": "6.89M",
        "thumbnails": [{"url": "https://x/a=w60-h60"}, {"url": "https://x/a=w540-h540"}],
        "songs": {"browseId": "VLOLAK5uy_l2LvuqfUOOic00oLQYRuJqWX_dSoMgnrc", "results": [
            {"videoId": "zpzoG5KGaHg", "title": "Tempo Perdido", "album": {"name": "Dois", "id": "MPREb_x"},
             "artists": [{"name": "Legiao Urbana", "id": "UC7j6BgbBpZ5oOZAoX-gIHFQ"}], "thumbnails": []},
            {"title": "sem vídeo"}]},
        "albums": {"results": [
            {"title": "Dois", "browseId": "MPREb_x", "audioPlaylistId": "OLAK5uy_dois", "year": "1986",
             "thumbnails": [{"url": "https://x/d=w226-h226"}]},
            {"title": "Sem playlist", "browseId": "MPREb_y"}]},
        "related": {"results": [{"title": "O Rappa", "browseId": "UCnRE3QCv2q6hSdpNHnucbSw", "subscribers": "7.53M"},
                                {"title": "Playlist", "browseId": "VLPLxxxx"}]},
    }

    class FakeYT:
        def get_artist(self, channel_id):
            return raw

    m = Matcher()
    monkeypatch.setattr(m, "_client", lambda: FakeYT())
    page = m.get_artist("UC7j6BgbBpZ5oOZAoX-gIHFQ")
    assert page["songs_playlist_id"] == "OLAK5uy_l2LvuqfUOOic00oLQYRuJqWX_dSoMgnrc"
    assert [t["video_id"] for t in page["tracks"]] == ["zpzoG5KGaHg"]
    assert page["tracks"][0]["artists"] == [{"name": "Legiao Urbana", "id": "UC7j6BgbBpZ5oOZAoX-gIHFQ"}]
    assert [a["id"] for a in page["albums"]] == ["OLAK5uy_dois"] and page["singles"] == []
    assert [r["name"] for r in page["related"]] == ["O Rappa"]
    assert page["thumbnail"] == "https://x/a=w540-h540" and page["monthly_listeners"] == "6.89M"


def test_album_playlist_without_cover_uses_first_track_art(monkeypatch):
    raw = {"title": "Dois (Remasterizado)", "thumbnails": [], "author": None, "tracks": [
        {"videoId": "zpzoG5KGaHg", "title": "Tempo Perdido", "artists": [{"name": "Legião Urbana", "id": None}],
         "thumbnails": [{"url": "https://yt3.googleusercontent.com/capa=w60-h60-l90-rj"},
                        {"url": "https://yt3.googleusercontent.com/capa=w120-h120-l90-rj"}]}]}

    class FakeYT:
        def get_playlist(self, playlist_id, limit=None):
            return raw

    m = Matcher()
    monkeypatch.setattr(m, "_client", lambda: FakeYT())
    data = m.get_playlist("OLAK5uy_dois")
    assert data["thumbnail"] == "https://yt3.googleusercontent.com/capa=w120-h120-l90-rj"
    assert data["author"] == "Legião Urbana"
    raw["thumbnails"] = [{"url": "https://yt3.ggpht.com/propria=s1200"}]  # capa da playlist tem prioridade
    assert m.get_playlist("PLbarrywhite")["thumbnail"] == "https://yt3.ggpht.com/propria=s1200"


def test_watch_song_parses_radio_items():
    from escutify.matcher import _watch_song

    item = {
        "videoId": "i_Q88T1HI_w", "title": "Together Forever", "length": "3:26",
        "thumbnail": [{"url": "https://yt3.googleusercontent.com/x=w60-h60-l90-rj"},
                      {"url": "https://yt3.googleusercontent.com/x=w544-h544-l90-rj"}],
        "videoType": "MUSIC_VIDEO_TYPE_ATV",
        "artists": [{"name": "Rick Astley", "id": "UCwZEU0wAwIyZb4x5G_KJp2w"}],
        "album": {"name": "Whenever You Need Somebody", "id": "MPREb_x"},
    }
    song = _watch_song(item)
    assert song["video_id"] == "i_Q88T1HI_w" and song["duration"] == 206 and song["kind"] == "song"
    assert song["artists"] == [{"name": "Rick Astley", "id": "UCwZEU0wAwIyZb4x5G_KJp2w"}]
    assert song["album"] == "Whenever You Need Somebody" and song["thumbnail"].endswith("w544-h544-l90-rj")
    assert _watch_song({"videoId": "x" * 11, "length": "1:02:10", "videoType": "MUSIC_VIDEO_TYPE_OMV"})["kind"] == "video"
    assert _watch_song({"title": "sem id"}) is None
