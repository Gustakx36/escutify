"""Fluxo completo da API sem rede: Spotify, YouTube Music e yt-dlp são simulados."""

import hashlib
import time
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from escutify import spotify
from escutify.config import Settings
from escutify.main import create_app
from escutify.matcher import Matcher
from escutify.media import MediaManager

EMBED_HTML = (Path(__file__).parent / "fixtures" / "embed_playlist.html").read_text(encoding="utf-8")
PLAYLIST_URL = "https://open.spotify.com/playlist/4ksH6Esaxd98nvUg0RTdf9?si=f927b373d2a24a32"
TOKEN = "token-de-teste-gustavo-1234"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
FIRST_TRACK = "6gGBL1uMBcNUOzSYfKreID"


def fake_audio(video_id: str) -> bytes:
    seed = hashlib.sha256(video_id.encode()).digest()
    return seed * 4096  # 128 KB


@pytest.fixture
def settings(tmp_path):
    media = tmp_path / "storagebox" / "Escutify"
    media.mkdir(parents=True)
    (media / ".escutify-storage").touch()
    return Settings(
        tokens={"token-de-teste-namorada-123": "namorada"},
        admin_tokens={TOKEN: "gustavo"},
        data_dir=tmp_path / "data",
        media_dir=media,
        max_downloads=2,
        bulk_interval=0,
        match_workers=1,
        match_interval=0,
        ytdlp_clients=["default"],
        ytdlp_cookies=None,
        ytdlp_proxy=None,
        log_level="WARNING",
        app_dir=tmp_path / "appliance",
    )


@pytest.fixture
def downloads():
    return []


@pytest.fixture(autouse=True)
def offline(monkeypatch, downloads):
    async def fetch_playlist(_client, playlist_id):
        return spotify.parse_embed(playlist_id, EMBED_HTML)

    async def track_artwork(_client, _track_id):
        return None

    def find(_self, title, artist, duration_ms, explicit):
        video_id = hashlib.md5(title.encode()).hexdigest()[:11]
        cand = {"video_id": video_id, "title": title, "artist": artist, "album": None,
                "duration": (duration_ms or 0) // 1000, "explicit": explicit, "thumbnail": None,
                "kind": "song", "score": 1.0}
        alt = {**cand, "video_id": "altvideo123", "title": f"{title} (Live)", "score": 0.4}
        return cand, [cand, alt]

    def lookup(_self, video_id):
        return {"video_id": video_id, "title": "Escolhido", "artist": "Alguém", "album": None,
                "duration": 100, "explicit": None, "thumbnail": None, "kind": "manual", "score": None}

    def download_blocking(self, job, loop):
        """Imita o yt-dlp: grava em pedaços e chama o hook de progresso."""
        data = fake_audio(job.video_id)
        path = self.settings.staging_dir / f"{job.video_id}.webm"
        info = {"ext": "webm", "acodec": "opus", "abr": 130.0, "filesize": len(data)}
        downloads.append(job.video_id)
        with open(path, "wb") as fh:
            for i in range(0, len(data), 16 * 1024):
                fh.write(data[i:i + 16 * 1024])
                fh.flush()
                loop.call_soon_threadsafe(self._on_progress, job, str(path), len(data), i + 16 * 1024, info)
                time.sleep(0.005)
        return str(path), info

    monkeypatch.setattr(spotify, "fetch_playlist", fetch_playlist)
    monkeypatch.setattr(spotify, "track_artwork", track_artwork)
    monkeypatch.setattr(Matcher, "find", find)
    monkeypatch.setattr(Matcher, "lookup", lookup)
    monkeypatch.setattr(MediaManager, "_download_blocking", download_blocking)


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as c:
        yield c


def import_playlist(client):
    r = client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=AUTH)
    assert r.status_code == 201, r.text
    return r.json()


def test_auth(client):
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/playlists").status_code == 401
    assert client.get("/api/playlists", headers={"Authorization": "Bearer errado-errado-errado"}).status_code == 401
    assert client.get("/api/playlists", headers=AUTH).status_code == 200
    assert client.get(f"/api/playlists?t={TOKEN}").status_code == 200


def test_import_playlist(client):
    data = import_playlist(client)
    assert data["name"] == "Eletronicsssss"
    assert data["track_count"] == 71 and len(data["tracks"]) == 71
    assert data["tracks"][0]["id"] == FIRST_TRACK
    assert client.get("/api/playlists", headers=AUTH).json()[0]["id"] == data["id"]


def test_invalid_link(client):
    r = client.post("/api/playlists", json={"url": "https://example.com/qualquer"}, headers=AUTH)
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "invalid_url"


def test_stream_then_cache(client, settings, downloads):
    import_playlist(client)
    expected = fake_audio(hashlib.md5(b"Had Some Drinks").hexdigest()[:11])

    first = client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    assert first.status_code == 200
    assert first.headers["x-escutify-source"] == "live"
    assert first.headers["content-type"] == "audio/webm"
    assert first.content == expected

    status = {}
    for _ in range(100):
        status = client.post("/api/tracks/status", json={"ids": [FIRST_TRACK]}, headers=AUTH).json()[FIRST_TRACK]
        if status["status"] == "cached":
            break
        time.sleep(0.02)
    assert status["status"] == "cached"
    saved = list((settings.media_dir / "audio").rglob("*.webm"))
    assert len(saved) == 1 and saved[0].read_bytes() == expected
    assert not list(settings.staging_dir.iterdir())

    second = client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers={**AUTH, "Range": "bytes=1000-1999"})
    assert second.status_code == 206
    assert second.headers["x-escutify-source"] == "cache"
    assert second.content == expected[1000:2000]
    assert downloads == [hashlib.md5(b"Had Some Drinks").hexdigest()[:11]]  # yt-dlp só uma vez


def test_range_during_live_download(client):
    import_playlist(client)
    expected = fake_audio(hashlib.md5(b"Had Some Drinks").hexdigest()[:11])
    r = client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers={**AUTH, "Range": "bytes=100000-"})
    assert r.status_code == 206
    assert r.headers["content-range"] == f"bytes 100000-{len(expected) - 1}/{len(expected)}"
    assert r.content == expected[100000:]


def test_without_storagebox_plays_but_does_not_save(client, settings):
    (settings.media_dir / ".escutify-storage").unlink()
    import_playlist(client)
    r = client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    assert r.status_code == 200 and len(r.content) > 0
    time.sleep(0.2)
    assert not list(settings.media_dir.rglob("*.webm"))
    track = client.get(f"/api/tracks/{FIRST_TRACK}", headers=AUTH).json()
    assert track["status"] != "cached"


def test_likes_history_search_and_manual_match(client):
    playlist = import_playlist(client)
    assert client.put(f"/api/tracks/{FIRST_TRACK}/like", json={"liked": True}, headers=AUTH).json() == {"liked": True}
    assert [t["id"] for t in client.get("/api/likes", headers=AUTH).json()] == [FIRST_TRACK]
    # curtidas são por pessoa
    other = {"Authorization": "Bearer token-de-teste-namorada-123"}
    assert client.get("/api/likes", headers=other).json() == []

    r = client.post(f"/api/tracks/{FIRST_TRACK}/played", json={"playlist_id": playlist["id"]}, headers=AUTH)
    assert r.status_code == 204
    home = client.get("/api/home", headers=AUTH).json()
    assert home["recent_tracks"][0]["id"] == FIRST_TRACK
    assert home["recent_playlists"][0]["id"] == playlist["id"]
    assert home["liked_count"] == 1

    found = client.get("/api/search", params={"q": "drinks two"}, headers=AUTH).json()
    assert [t["id"] for t in found["tracks"]] == [FIRST_TRACK]

    candidates = client.get(f"/api/tracks/{FIRST_TRACK}/candidates", headers=AUTH).json()
    assert len(candidates) == 2
    chosen = client.put(f"/api/tracks/{FIRST_TRACK}/match",
                        json={"video": "https://youtu.be/altvideo123"}, headers=AUTH).json()
    assert chosen["match"]["video_id"] == "altvideo123" and chosen["match"]["manual"] is True
    chosen = client.put(f"/api/tracks/{FIRST_TRACK}/match",
                        json={"video": "https://www.youtube.com/watch?v=zzzzzzzzzzz"}, headers=AUTH).json()
    assert chosen["match"]["title"] == "Escolhido"


def test_bulk_download(client, downloads):
    playlist = import_playlist(client)
    r = client.post(f"/api/playlists/{playlist['id']}/download", headers=AUTH)
    assert r.json()["queued"] == 71
    for _ in range(400):
        if client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["cached_count"] == 71:
            break
        time.sleep(0.05)
    assert client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["cached_count"] == 71
    assert len(downloads) == 71
    # a lista diz quais dá para salvar: todas salvas → o app mostra a nuvem verde
    listed = next(p for p in client.get("/api/playlists", headers=AUTH).json() if p["id"] == playlist["id"])
    assert len(listed["available_ids"]) == 71 and listed["cached_count"] == 71


def test_catalog_search_plays_like_any_track(client, monkeypatch):
    calls = []

    def search_catalog(_self, query, limit=20):
        calls.append(query)
        return [{"video_id": "abcdefghijk", "title": "Numb", "artist": "Linkin Park", "album": "Meteora",
                 "duration": 187, "explicit": False, "thumbnail": None, "kind": "song"}]

    monkeypatch.setattr(Matcher, "search_catalog", search_catalog)
    found = client.get("/api/catalog/search", params={"q": "numb"}, headers=AUTH).json()
    assert [t["id"] for t in found] == ["yt_abcdefghijk"]
    assert found[0]["status"] == "ready" and found[0]["match"]["confident"] is True
    # mesma busca de novo: sai do cache, sem bater no YouTube
    client.get("/api/catalog/search", params={"q": "  NUMB "}, headers=AUTH)
    assert calls == ["numb"]

    stream = client.get("/api/tracks/yt_abcdefghijk/stream", headers=AUTH)
    assert stream.status_code == 200 and stream.content == fake_audio("abcdefghijk")

    # resultado do catálogo não aparece na busca da biblioteca… até ser curtido
    assert client.get("/api/search", params={"q": "numb"}, headers=AUTH).json()["tracks"] == []
    client.put("/api/tracks/yt_abcdefghijk/like", json={"liked": True}, headers=AUTH)
    library = client.get("/api/search", params={"q": "numb"}, headers=AUTH).json()["tracks"]
    assert [t["id"] for t in library] == ["yt_abcdefghijk"]


def test_radio_lists_similar_songs_after_the_seed(client, monkeypatch):
    def search_catalog(_self, query, limit=20):
        return [{"video_id": "abcdefghijk", "title": "Numb", "artist": "Linkin Park", "album": "Meteora",
                 "duration": 187, "explicit": False, "thumbnail": None, "kind": "song"}]

    calls = []

    def get_radio(_self, video_id, limit=50):
        calls.append(video_id)
        return [{"video_id": f"radio{i:06d}", "title": f"Parecida {i}", "artist": "Outra Banda", "album": None,
                 "duration": 200, "explicit": False, "thumbnail": None, "kind": "song"} for i in range(3)]

    monkeypatch.setattr(Matcher, "search_catalog", search_catalog)
    monkeypatch.setattr(Matcher, "get_radio", get_radio)
    client.get("/api/catalog/search", params={"q": "numb"}, headers=AUTH)

    radio = client.get("/api/catalog/radio/yt_abcdefghijk", headers=AUTH).json()
    assert radio["name"] == "Rádio de Numb" and radio["seed"]["id"] == "yt_abcdefghijk"
    assert [t["id"] for t in radio["tracks"]] == ["yt_radio000000", "yt_radio000001", "yt_radio000002"]
    assert calls == ["abcdefghijk"]
    # de novo: sai do cache
    client.get("/api/catalog/radio/yt_abcdefghijk", headers=AUTH)
    assert calls == ["abcdefghijk"]
    # as parecidas tocam como qualquer faixa do catálogo
    stream = client.get("/api/tracks/yt_radio000001/stream", headers=AUTH)
    assert stream.status_code == 200 and stream.content == fake_audio("radio000001")

    assert client.get("/api/catalog/radio/nao_existe", headers=AUTH).status_code == 404


def test_player_state_survives_and_follows_the_person(client, monkeypatch):
    def search_catalog(_self, query, limit=20):
        return [{"video_id": f"vid{i:08d}", "title": f"Música {i}", "artist": "Banda", "album": None,
                 "duration": 180, "explicit": False, "thumbnail": None, "kind": "song"} for i in range(3)]

    monkeypatch.setattr(Matcher, "search_catalog", search_catalog)
    client.get("/api/catalog/search", params={"q": "musica"}, headers=AUTH)
    assert client.get("/api/player/state", headers=AUTH).json() is None

    body = {"track_ids": ["yt_vid00000000", "yt_vid00000001", "yt_nao_existe", "yt_vid00000002"], "index": 3,
            "position": 42.5, "playing": True, "source": {"type": "search", "name": "Busca"},
            "shuffle": True, "repeat": "all", "auto_ids": ["yt_vid00000002"], "device": "web"}
    saved = client.put("/api/player/state", json=body, headers=AUTH)
    assert saved.status_code == 200 and saved.json()["updated_at"] > 0

    state = client.get("/api/player/state", headers=AUTH).json()
    # a faixa que não existe sai; o índice continua apontando para a mesma música
    assert [t["id"] for t in state["tracks"]] == ["yt_vid00000000", "yt_vid00000001", "yt_vid00000002"]
    assert state["index"] == 2 and state["position"] == 42.5 and state["playing"] is True
    assert state["repeat"] == "all" and state["shuffle"] is True and state["source"]["name"] == "Busca"
    assert state["auto_ids"] == ["yt_vid00000002"] and state["updated_at"] == saved.json()["updated_at"]

    assert client.put("/api/player/state", json={**body, "index": 9}, headers=AUTH).status_code == 400
    assert client.put("/api/player/state", json={**body, "repeat": "x"}, headers=AUTH).status_code == 422


def test_cancel_playlist_download(client, downloads):
    playlist = import_playlist(client)
    assert client.post(f"/api/playlists/{playlist['id']}/download", headers=AUTH).json()["queued"] == 71
    assert client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["queued"] > 0
    removed = client.delete(f"/api/playlists/{playlist['id']}/download", headers=AUTH).json()["removed"]
    assert removed >= 69
    time.sleep(0.5)
    detail = client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()
    assert detail["queued"] == 0
    assert len(downloads) <= 3  # só o que já tinha começado


NAMORADA = {"Authorization": "Bearer token-de-teste-namorada-123"}


def test_each_person_sees_only_their_playlists(client):
    playlist = import_playlist(client)
    assert client.get("/api/playlists", headers=NAMORADA).json() == []
    assert client.get(f"/api/playlists/{playlist['id']}", headers=NAMORADA).status_code == 404
    assert client.get("/api/home", headers=NAMORADA).json()["playlists"] == []
    assert client.get("/api/search", params={"q": "drinks"}, headers=NAMORADA).json()["tracks"] == []
    assert client.post(f"/api/playlists/{playlist['id']}/download", headers=NAMORADA).status_code == 404

    # ela importa a mesma playlist: ganha a cópia dela (outro id); apagar não afeta a do outro
    r = client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=NAMORADA)
    assert r.status_code == 201
    mine = r.json()["id"]
    assert mine != playlist["id"]
    assert [p["id"] for p in client.get("/api/playlists", headers=NAMORADA).json()] == [mine]
    assert client.delete(f"/api/playlists/{playlist['id']}", headers=NAMORADA).status_code == 404
    assert client.delete(f"/api/playlists/{mine}", headers=NAMORADA).status_code == 200
    assert client.get("/api/playlists", headers=NAMORADA).json() == []
    assert len(client.get("/api/playlists", headers=AUTH).json()) == 1


def test_admin_generates_and_revokes_access(client):
    assert client.get("/api/system", headers=AUTH).json()["role"] == "admin"
    assert client.get("/api/system", headers=NAMORADA).json()["role"] == "user"
    assert client.post("/api/admin/tokens", json={"name": "Ana"}, headers=NAMORADA).status_code == 403
    assert client.get("/api/admin/people", headers=NAMORADA).status_code == 403

    created = client.post("/api/admin/tokens", json={"name": "  Ana  "}, headers=AUTH).json()
    assert created["name"] == "Ana" and created["token"].startswith("esc_")
    ana = {"Authorization": f"Bearer {created['token']}"}
    me = client.get("/api/system", headers=ana).json()
    assert me["user"] == "Ana" and me["role"] == "user"

    people = {p["name"]: p for p in client.get("/api/admin/people", headers=AUTH).json()}
    assert people["gustavo"]["role"] == "admin"
    assert people["Ana"]["tokens"][0]["hint"] == created["token"][-4:]
    assert "token" not in people["Ana"]["tokens"][0]  # o token em si nunca volta

    assert client.delete(f"/api/admin/tokens/{created['id']}", headers=AUTH).status_code == 204
    assert client.get("/api/system", headers=ana).status_code == 401


def test_storage_counts_for_who_downloaded(client):
    import_playlist(client)
    client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=NAMORADA)
    lean_on = "4vS8VaBwJJV5Ry7UFIQuoo"

    def wait_cached(track_id):
        for _ in range(100):
            status = client.post("/api/tracks/status", json={"ids": [track_id]}, headers=AUTH).json()[track_id]
            if status["status"] == "cached":
                return
            time.sleep(0.02)
        raise AssertionError("não salvou")

    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    wait_cached(FIRST_TRACK)
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=NAMORADA)  # já salva: não conta para ela
    client.get(f"/api/tracks/{lean_on}/stream", headers=NAMORADA)
    wait_cached(lean_on)

    people = {p["name"]: p for p in client.get("/api/admin/people", headers=AUTH).json()}
    size = len(fake_audio("x"))
    assert (people["gustavo"]["files"], people["gustavo"]["bytes"]) == (1, size)
    assert (people["namorada"]["files"], people["namorada"]["bytes"]) == (1, size)

    detail = client.get("/api/admin/people/namorada", headers=AUTH).json()
    assert [t["id"] for t in detail["saved_tracks"]] == [lean_on]
    assert [p["name"] for p in detail["playlists"]] == ["Eletronicsssss"]
    # o admin abre a playlist dela pela tela de Acessos
    assert client.get(f"/api/playlists/{detail['playlists'][0]['id']}", headers=AUTH).status_code == 200


def _wait_cached(client, track_id, headers=AUTH):
    for _ in range(100):
        status = client.post("/api/tracks/status", json={"ids": [track_id]}, headers=headers).json()[track_id]
        if status["status"] == "cached":
            return
        time.sleep(0.02)
    raise AssertionError("não salvou")


def _new_person(client, name):
    created = client.post("/api/admin/tokens", json={"name": name}, headers=AUTH).json()
    return {"Authorization": f"Bearer {created['token']}"}


def test_regenerate_token(client):
    ana = _new_person(client, "Ana")
    fresh = client.post("/api/admin/people/Ana/token", headers=AUTH).json()
    assert fresh["revoked"] == 1
    assert client.get("/api/system", headers=ana).status_code == 401
    assert client.get("/api/system", headers={"Authorization": f"Bearer {fresh['token']}"}).json()["user"] == "Ana"
    # admin e tokens do .env não mudam pelo app
    assert client.post("/api/admin/people/gustavo/token", headers=AUTH).status_code == 409
    assert client.delete("/api/admin/people/gustavo", headers=AUTH).status_code == 409


def test_delete_person_keeping_music(client, settings):
    ana = _new_person(client, "Ana")
    client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=ana)
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=ana)
    _wait_cached(client, FIRST_TRACK, ana)
    result = client.delete("/api/admin/people/Ana", params={"media": "keep"}, headers=AUTH).json()
    assert result == {"revoked": 1, "deleted_files": 0, "freed_bytes": 0}
    assert client.get("/api/system", headers=ana).status_code == 401
    people = {p["name"]: p for p in client.get("/api/admin/people", headers=AUTH).json()}
    assert "Ana" not in people and people["gustavo"]["files"] == 1  # o arquivo passou para o admin
    assert len(list((settings.media_dir / "audio").rglob("*.webm"))) == 1


def test_delete_person_and_music(client, settings):
    ana = _new_person(client, "Ana")
    client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=ana)
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=ana)
    _wait_cached(client, FIRST_TRACK, ana)
    result = client.delete("/api/admin/people/Ana", params={"media": "delete"}, headers=AUTH).json()
    assert result["deleted_files"] == 1 and result["freed_bytes"] > 0
    assert not list((settings.media_dir / "audio").rglob("*.webm"))
    assert client.get("/api/playlists", headers=AUTH).json() == []  # a playlist só era dela


def test_remove_playlist_deleting_only_unshared_music(client, settings):
    playlist = import_playlist(client)
    hers = client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=NAMORADA).json()["id"]
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    _wait_cached(client, FIRST_TRACK)
    # a namorada ainda tem a playlist: nada é apagado
    r = client.delete(f"/api/playlists/{playlist['id']}", params={"audio": "delete"}, headers=AUTH).json()
    assert r["deleted_files"] == 0
    # agora ninguém mais tem: o áudio sai do storagebox
    r = client.delete(f"/api/admin/people/namorada/playlists/{hers}", params={"audio": "delete"},
                      headers=AUTH).json()
    assert r["deleted_files"] == 1
    assert not list((settings.media_dir / "audio").rglob("*.webm"))


def test_delete_track_audio_permissions(client, settings):
    import_playlist(client)
    client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=NAMORADA)
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    _wait_cached(client, FIRST_TRACK)
    track = client.get(f"/api/tracks/{FIRST_TRACK}", headers=NAMORADA).json()
    assert track["saved_by"] == "gustavo"
    assert client.delete(f"/api/tracks/{FIRST_TRACK}/audio", headers=NAMORADA).status_code == 403
    # nem quem baixou apaga: só o admin
    client.get(f"/api/tracks/4vS8VaBwJJV5Ry7UFIQuoo/stream", headers=NAMORADA)
    _wait_cached(client, "4vS8VaBwJJV5Ry7UFIQuoo", NAMORADA)
    assert client.delete("/api/tracks/4vS8VaBwJJV5Ry7UFIQuoo/audio", headers=NAMORADA).status_code == 403
    hers = client.get("/api/playlists", headers=NAMORADA).json()[0]["id"]
    assert client.delete(f"/api/playlists/{hers}", params={"audio": "delete"}, headers=NAMORADA).status_code == 403
    assert client.delete(f"/api/tracks/{FIRST_TRACK}/audio", headers=AUTH).json()["deleted_files"] == 1
    assert client.get(f"/api/tracks/{FIRST_TRACK}", headers=AUTH).json()["status"] == "ready"
    assert client.delete(f"/api/tracks/{FIRST_TRACK}/audio", headers=AUTH).status_code == 404


def test_imported_playlist_is_mine_to_edit(client, monkeypatch):
    playlist = import_playlist(client)
    # importar de novo não duplica: devolve a mesma cópia
    again = client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=AUTH).json()
    assert again["id"] == playlist["id"] and again["existing"] is True
    assert client.post(f"/api/playlists/{playlist['id']}/sync", headers=AUTH).status_code in (404, 405)

    def search_catalog(_self, query, limit=20):
        return [{"video_id": "abcdefghijk", "title": "Numb", "artist": "Linkin Park", "album": None,
                 "duration": 187, "explicit": False, "thumbnail": None, "kind": "song"}]

    monkeypatch.setattr(Matcher, "search_catalog", search_catalog)
    client.get("/api/catalog/search", params={"q": "numb"}, headers=AUTH)
    url = f"/api/playlists/{playlist['id']}/tracks"
    assert client.post(url, json={"track_id": "yt_abcdefghijk"}, headers=AUTH).status_code == 201
    assert client.post(url, json={"track_id": "yt_abcdefghijk"}, headers=AUTH).status_code == 409
    assert client.post(url, json={"track_id": "yt_abcdefghijk"}, headers=NAMORADA).status_code == 404
    tracks = client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["tracks"]
    assert len(tracks) == 72 and tracks[-1]["id"] == "yt_abcdefghijk"
    # entrou na biblioteca (busca e "todas as músicas"), mesmo sem download
    library = client.get("/api/library/tracks", headers=AUTH).json()
    assert len(library) == 72 and {t["status"] for t in library} <= {"pending", "ready", "unavailable"}
    assert client.delete(f"{url}/{FIRST_TRACK}", headers=AUTH).json() == {"removed": True}
    assert len(client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["tracks"]) == 71


def test_live_reports_progress_and_counters(client):
    playlist = import_playlist(client)
    first = client.get("/api/live", headers=AUTH).json()
    assert first["active"] == [] and first["playlists"][playlist["id"]] == {"cached": 0, "queued": 0}
    client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH)
    for _ in range(100):
        live = client.get("/api/live", params={"since": first["now"]}, headers=AUTH).json()
        if live["done"]:
            break
        time.sleep(0.02)
    assert live["done"] == [{"track_ids": [FIRST_TRACK], "cached": True}]
    assert live["playlists"][playlist["id"]]["cached"] == 1
    # outra pessoa não vê os contadores das minhas playlists
    assert playlist["id"] not in client.get("/api/live", headers=NAMORADA).json()["playlists"]
    # depois de `now`, o mesmo download não volta como novidade
    assert client.get("/api/live", params={"since": live["now"]}, headers=AUTH).json()["done"] == []


def test_last_played_lists_20_and_never_deletes(client, settings, monkeypatch):
    found = [{"video_id": f"vid{i:08d}", "title": f"Solta {i}", "artist": "X", "album": None,
              "duration": 100, "explicit": False, "thumbnail": None, "kind": "song"} for i in range(23)]
    monkeypatch.setattr(Matcher, "search_catalog", lambda _self, query, limit=20: found)
    client.get("/api/catalog/search", params={"q": "solta"}, headers=AUTH)
    playlist = import_playlist(client)

    # 22 músicas soltas tocadas (a 0 é a mais antiga); a 22 só pré-carregada, nunca tocada
    for i in range(23):
        track_id = f"yt_vid{i:08d}"
        client.get(f"/api/tracks/{track_id}/stream", headers=AUTH)
        _wait_cached(client, track_id)
        if i < 22:
            client.post(f"/api/tracks/{track_id}/played", json={}, headers=AUTH)
            time.sleep(0.002)
    # a 1 entra numa playlist: deixa de ser solta e não pode ser apagada
    client.post(f"/api/playlists/{playlist['id']}/tracks", json={"track_id": "yt_vid00000001"}, headers=AUTH)

    last = [t["id"] for t in client.get("/api/last-played", headers=AUTH).json()]
    assert len(last) == 20 and last[0] == "yt_vid00000021" and "yt_vid00000001" not in last

    # é só uma lista: nada sai do servidor sozinho
    ids = [f"yt_vid{i:08d}" for i in range(23)]
    status = client.post("/api/tracks/status", json={"ids": ids}, headers=AUTH).json()
    assert {s["status"] for s in status.values()} == {"cached"}


def test_playlists_ordered_by_last_listened(client, monkeypatch):
    monkeypatch.setattr(spotify, "resolve_playlist_id", _fake_resolve)
    first = client.post("/api/playlists", json={"url": "playlist-a"}, headers=AUTH).json()["id"]
    second = client.post("/api/playlists", json={"url": "playlist-b", "allow_duplicate_name": True},
                         headers=AUTH).json()["id"]
    order = lambda: [p["id"] for p in client.get("/api/playlists", headers=AUTH).json()]  # noqa: E731
    assert order() == [second, first]  # nenhuma tocada: a importada por último em cima
    client.post(f"/api/tracks/{FIRST_TRACK}/played", json={"playlist_id": first}, headers=AUTH)
    assert order() == [first, second]  # tocou uma música da de baixo: sobe
    assert [p["id"] for p in client.get("/api/home", headers=AUTH).json()["playlists"]] == [first, second]


def test_saved_only_if_that_track_played_or_downloaded(client, monkeypatch, downloads):
    """Faixa A escolhe como versão o vídeo da faixa B (achada na busca): baixar A não deixa B "salva"."""
    import_playlist(client)
    monkeypatch.setattr(Matcher, "search_catalog", lambda _s, q, limit=20: [
        {"video_id": "TK7CyL500pM", "title": "Baixo Rio", "artist": "Alguém", "album": None,
         "duration": 200, "explicit": False, "thumbnail": None, "kind": "song"}])
    other = "yt_TK7CyL500pM"
    assert [t["id"] for t in client.get("/api/catalog/search", params={"q": "baixo rio"}, headers=AUTH).json()] == [other]

    since = client.get("/api/live", headers=AUTH).json()["now"]
    client.put(f"/api/tracks/{FIRST_TRACK}/match", json={"video": "TK7CyL500pM"}, headers=AUTH)
    assert client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH).content == fake_audio("TK7CyL500pM")
    _wait_cached(client, FIRST_TRACK)
    status = client.post("/api/tracks/status", json={"ids": [other]}, headers=AUTH).json()[other]
    assert status["status"] == "ready"
    live = client.get("/api/live", params={"since": since}, headers=AUTH).json()
    assert live["done"] == [{"track_ids": [FIRST_TRACK], "cached": True}]

    # tocou B: sai do arquivo que já existe (sem baixar de novo) e B passa a ser salva na hora
    since = live["now"]
    stream = client.get(f"/api/tracks/{other}/stream", headers=AUTH)
    assert stream.headers["X-Escutify-Source"] == "cache"
    assert client.post("/api/tracks/status", json={"ids": [other]}, headers=AUTH).json()[other]["status"] == "cached"
    assert client.get("/api/live", params={"since": since}, headers=AUTH).json()["done"] == [
        {"track_ids": [other], "cached": True}]
    assert downloads.count("TK7CyL500pM") == 1


def test_bulk_download_marks_track_whose_audio_already_exists(client, monkeypatch, downloads):
    playlist = import_playlist(client)
    # outra faixa (fora da playlist) já baixou o vídeo da primeira música
    video = client.get(f"/api/tracks/{FIRST_TRACK}", headers=AUTH).json()
    first_video = client.get(f"/api/tracks/{FIRST_TRACK}/candidates", headers=AUTH).json()[0]["video_id"]
    monkeypatch.setattr(Matcher, "search_catalog", lambda _s, q, limit=20: [
        {"video_id": first_video, "title": video["title"], "artist": video["artist"], "album": None,
         "duration": 200, "explicit": False, "thumbnail": None, "kind": "song"}])
    client.get("/api/catalog/search", params={"q": "outra"}, headers=AUTH)
    client.get(f"/api/tracks/yt_{first_video}/stream", headers=AUTH)
    _wait_cached(client, f"yt_{first_video}")
    assert client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["cached_count"] == 0

    client.post(f"/api/playlists/{playlist['id']}/download", headers=AUTH)
    for _ in range(400):
        if client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["cached_count"] == 71:
            break
        time.sleep(0.05)
    assert client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["cached_count"] == 71
    assert len(downloads) == 71  # a primeira não baixou de novo


async def test_migration_marks_saved_tracks(tmp_path):
    from escutify.db import Database

    db = Database(tmp_path / "escutify.db")
    await db.connect()
    await db.conn.execute("DROP TABLE saved_tracks")  # como era antes
    for track_id in ("t1", "t2", "t3"):
        await db.conn.execute(
            "INSERT INTO tracks (id, title, artist, search_text, created_at) VALUES (?, 'A', 'B', 'a b', 1)",
            (track_id,),
        )
    # t1 e t2 usam o mesmo vídeo (t1 foi tocada); t3 é a única com o vídeo dela
    await db.conn.execute(
        "INSERT INTO matches (track_id, status, video_id, updated_at) VALUES "
        "('t1', 'manual', 'v1', 1), ('t2', 'matched', 'v1', 1), ('t3', 'matched', 'v3', 1)"
    )
    await db.conn.execute(
        "INSERT INTO media (video_id, path, size, mime, created_at) VALUES "
        "('v1', 'a', 1, 'audio/webm', 1), ('v3', 'b', 1, 'audio/webm', 1)"
    )
    await db.conn.execute("INSERT INTO plays (user, track_id, played_at) VALUES ('gustavo', 't1', 1)")
    await db.conn.commit()
    await db.close()

    await db.connect()
    saved = {r["id"]: r["media_path"] for r in await db.get_tracks(["t1", "t2", "t3"])}
    assert saved == {"t1": "a", "t2": None, "t3": "b"}
    await db.close()


async def _fake_resolve(_client, text):
    return {"playlist-a": "A" * 22, "playlist-b": "B" * 22}[text]


def test_preview_does_not_save_until_chosen(client, settings, downloads):
    import_playlist(client)
    r = client.get("/api/preview/altvideo123", headers={**AUTH, "Range": "bytes=1000-1999"})
    assert r.status_code == 206 and r.content == fake_audio("altvideo123")[1000:2000]
    time.sleep(0.2)
    assert not list(settings.media_dir.rglob("*.webm"))  # prévia não vai para o storagebox
    assert client.get("/api/preview/nao-e-id", headers=AUTH).status_code == 400

    # escolheu essa versão e tocou: aproveita o download da prévia e salva
    since = client.get("/api/live", headers=AUTH).json()["now"]
    client.put(f"/api/tracks/{FIRST_TRACK}/match", json={"video": "altvideo123"}, headers=AUTH)
    assert client.get(f"/api/tracks/{FIRST_TRACK}/stream", headers=AUTH).content == fake_audio("altvideo123")
    _wait_cached(client, FIRST_TRACK)
    # e o tempo real avisa o app (senão a música seguia "apagada" na lista)
    done = client.get("/api/live", params={"since": since}, headers=AUTH).json()["done"]
    assert {"track_ids": [FIRST_TRACK], "cached": True} in done
    assert downloads.count("altvideo123") == 1
    assert len(list(settings.media_dir.rglob("*.webm"))) == 1


def test_duplicate_name_asks_to_rename_or_keep(client, monkeypatch):
    monkeypatch.setattr(spotify, "resolve_playlist_id", _fake_resolve)
    assert client.post("/api/playlists", json={"url": "playlist-a"}, headers=AUTH).status_code == 201
    r = client.post("/api/playlists", json={"url": "playlist-b"}, headers=AUTH)
    assert r.status_code == 409
    assert r.json()["detail"] == {"code": "name_exists", "name": "Eletronicsssss",
                                  "message": "Você já tem uma playlist chamada “Eletronicsssss”."}
    renamed = client.post("/api/playlists", json={"url": "playlist-b", "name": "Eletro 2"}, headers=AUTH).json()
    assert renamed["name"] == "Eletro 2"
    monkeypatch.setattr(spotify, "resolve_playlist_id", lambda _c, _t: _async("C" * 22))
    kept = client.post("/api/playlists", json={"url": "playlist-c", "allow_duplicate_name": True},
                       headers=AUTH).json()
    assert kept["name"] == "Eletronicsssss"
    # a mesma regra vale para criar (nome igual ignora maiúsculas/espaços)
    assert client.post("/api/playlists/new", json={"name": "  eletro 2 "}, headers=AUTH).status_code == 409


def test_create_rename_and_mosaic(client):
    created = client.post("/api/playlists/new", json={"name": "Treino", "icon": "rocket"}, headers=AUTH).json()
    assert created["track_count"] == 0 and created["icon"] == "rocket" and created["covers"] == []
    assert created["source"] is None and created["source_url"] is None
    client.patch(f"/api/playlists/{created['id']}", json={"name": "Treino pesado"}, headers=AUTH)
    assert client.patch(f"/api/playlists/{created['id']}", json={"name": "x"}, headers=NAMORADA).status_code == 404

    playlist = import_playlist(client)
    tracks = client.get(f"/api/playlists/{playlist['id']}", headers=AUTH).json()["tracks"]
    import_db = client.app.state.svc.db
    for t in tracks[:5]:  # capas das faixas (o oEmbed é simulado e não traz capa)
        client.portal.call(import_db.set_track_artwork, t["id"], f"https://img/{t['id']}", None)
        client.post(f"/api/playlists/{created['id']}/tracks", json={"track_id": t["id"]}, headers=AUTH)
    mine = {p["id"]: p for p in client.get("/api/playlists", headers=AUTH).json()}[created["id"]]
    assert mine["name"] == "Treino pesado" and mine["track_count"] == 5
    assert mine["covers"] == [f"https://img/{t['id']}" for t in tracks[:4]]  # mosaico: as 4 primeiras
    assert mine["icon"] == "rocket"
    assert {p["id"]: p for p in client.get("/api/playlists", headers=AUTH).json()}[playlist["id"]]["covers"] == []


YTM_PLAYLIST = {
    "id": "PLabcdefghij",
    "title": "Eletrônica 2010",
    "author": "alguém",
    "thumbnail": None,
    "tracks": [{"video_id": f"ytm{i:08d}", "title": f"Faixa {i}", "artist": "DJ", "album": None, "duration": 200,
                "explicit": False, "thumbnail": None, "kind": "song"} for i in range(130)],
}


def test_youtube_music_playlists(client, monkeypatch, downloads):
    calls = []
    monkeypatch.setattr(Matcher, "search_playlists", lambda _s, q, limit=20: calls.append(q) or [
        {"id": "PLabcdefghij", "title": "Eletrônica 2010", "author": "alguém", "count": 130, "thumbnail": None}])
    monkeypatch.setattr(Matcher, "get_playlist", lambda _s, pid: calls.append(pid) or YTM_PLAYLIST)

    found = client.get("/api/catalog/playlists", params={"q": "eletronica"}, headers=AUTH).json()
    assert found[0]["id"] == "PLabcdefghij" and found[0]["count"] == 130

    opened = client.get("/api/catalog/playlists/PLabcdefghij", headers=AUTH).json()
    assert opened["track_count"] == 130 and opened["saved_id"] is None  # sem o limite de 100
    assert opened["tracks"][0]["id"] == "yt_ytm00000000" and opened["tracks"][0]["status"] == "ready"
    assert client.get("/api/playlists", headers=AUTH).json() == []  # abrir não salva

    # baixar no servidor sem salvar a playlist
    assert client.post("/api/catalog/playlists/PLabcdefghij/download", headers=AUTH).json() == {"queued": 130}
    client.delete("/api/downloads", headers=AUTH)

    # salvar = importar pelo link do YouTube Music (cópia na biblioteca)
    saved = client.post("/api/playlists", json={"url": opened["url"]}, headers=AUTH).json()
    assert saved["name"] == "Eletrônica 2010" and saved["track_count"] == 130 and saved["source"] == "youtube"
    assert client.get("/api/catalog/playlists/PLabcdefghij", headers=AUTH).json()["saved_id"] == saved["id"]
    again = client.post("/api/playlists", json={"url": "https://youtube.com/playlist?list=PLabcdefghij"},
                        headers=AUTH).json()
    assert again["existing"] is True and again["id"] == saved["id"]
    assert calls.count("PLabcdefghij") == 1  # cache: o YouTube Music foi consultado uma vez


def test_app_update_routes(client, settings):
    assert client.get("/api/app/latest", headers=AUTH).json() == {"version": None}
    settings.app_dir.mkdir()
    for name in ("escutify1.0.0.apk", "escutify1.10.0.apk", "escutify1.9.3.apk", "outro.apk"):
        (settings.app_dir / name).write_bytes(name.encode())
    latest = client.get("/api/app/latest", headers=AUTH).json()
    assert latest["version"] == "1.10.0" and latest["file"] == "escutify1.10.0.apk"  # 1.10 > 1.9
    r = client.get("/api/app/download", params={"t": TOKEN})
    assert r.status_code == 200 and r.content == b"escutify1.10.0.apk"
    assert r.headers["content-type"] == "application/vnd.android.package-archive"
    assert client.get("/api/app/latest").status_code == 401



def test_app_update_reads_mobile_folder(client, settings):
    (settings.app_dir / "mobile").mkdir(parents=True)
    (settings.app_dir / "escutify9.0.0.apk").write_bytes(b"raiz")  # mobile/ tem prioridade
    for name in ("escutify1.2.0.apk", "escutify1.3.0.apk"):
        (settings.app_dir / "mobile" / name).write_bytes(name.encode())
    assert client.get("/api/app/latest", headers=AUTH).json()["file"] == "escutify1.3.0.apk"
    assert client.get("/api/app/download", params={"t": TOKEN}).content == b"escutify1.3.0.apk"


def test_desktop_download_routes(client, settings):
    assert client.get("/api/app/desktop/latest", headers=AUTH).json() == {"version": None}
    assert client.get("/api/app/desktop/download", headers=AUTH).status_code == 404
    desktop = settings.app_dir / "desktop"
    desktop.mkdir(parents=True)
    for name in ("Escutify-Setup-1.2.0.exe", "Escutify-Setup-1.10.0.exe", "Escutify-Setup-1.11.0.exe.filepart",
                 ".DS_Store"):
        (desktop / name).write_bytes(name.encode())
    latest = client.get("/api/app/desktop/latest", headers=AUTH).json()
    assert latest["version"] == "1.10.0" and latest["file"] == "Escutify-Setup-1.10.0.exe"
    assert latest["download"] == "/api/app/desktop/download"
    r = client.get("/api/app/desktop/download", params={"t": TOKEN})
    assert r.status_code == 200 and r.content == b"Escutify-Setup-1.10.0.exe"
    assert "Escutify-Setup-1.10.0.exe" in r.headers["content-disposition"]
    assert client.get("/api/app/desktop/latest").status_code == 401

async def _async(value):
    return value


ARTIST_ID = "UC7j6BgbBpZ5oOZAoX-gIHFQ"
ARTIST = {
    "id": ARTIST_ID,
    "name": "Legiao Urbana",
    "description": "Banda de Brasília.",
    "subscribers": "1.8M",
    "monthly_listeners": "6.89M",
    "thumbnail": None,
    "songs_playlist_id": "OLAK5uy_todasasmusicas",
    "tracks": [{"video_id": "zpzoG5KGaHg", "title": "Tempo Perdido", "artist": "Legiao Urbana",
                "artists": [{"name": "Legiao Urbana", "id": ARTIST_ID}], "album": "Dois", "duration": None,
                "explicit": False, "thumbnail": None, "kind": "song"}],
    "albums": [{"id": "OLAK5uy_dois", "title": "Dois", "year": "1986", "type": "album", "explicit": False,
                "thumbnail": "https://lh3.googleusercontent.com/x=w226-h226-l90-rj"}],
    "singles": [],
    "related": [{"id": "UCnRE3QCv2q6hSdpNHnucbSw", "name": "O Rappa", "subscribers": "7.53M", "thumbnail": None}],
}


def test_artist_search_and_page(client, monkeypatch):
    calls = []
    monkeypatch.setattr(Matcher, "search_artists", lambda _s, q, limit=20: calls.append(q) or [
        {"id": "UCoutroartistaxxxxxxxxx1", "name": "Legião Urbana Cover", "subscribers": None, "thumbnail": None},
        {"id": ARTIST_ID, "name": "Legião Urbana", "subscribers": None, "thumbnail": None}])
    monkeypatch.setattr(Matcher, "get_artist", lambda _s, cid: calls.append(cid) or ARTIST)

    found = client.get("/api/catalog/artists", params={"q": "legiao"}, headers=AUTH).json()
    assert [a["id"] for a in found] == ["UCoutroartistaxxxxxxxxx1", ARTIST_ID]
    assert client.get("/api/catalog/artists", params={"q": "l"}, headers=AUTH).json() == []

    # nome igual (sem acento) ganha do primeiro resultado
    resolved = client.get("/api/catalog/artists/resolve", params={"name": "Legiao Urbana"}, headers=AUTH).json()
    assert resolved["id"] == ARTIST_ID

    page = client.get(f"/api/catalog/artists/{ARTIST_ID}", headers=AUTH).json()
    assert page["name"] == "Legiao Urbana" and page["monthly_listeners"] == "6.89M"
    assert page["songs_playlist_id"] == "OLAK5uy_todasasmusicas"
    top = page["top_tracks"][0]
    assert top["id"] == "yt_zpzoG5KGaHg" and top["status"] == "ready"
    assert top["artists"] == [{"name": "Legiao Urbana", "id": ARTIST_ID}]
    assert page["albums"][0] == {"id": "OLAK5uy_dois", "name": "Dois", "year": "1986", "type": "album",
                                 "explicit": False, "image": "https://lh3.googleusercontent.com/x=w544-h544-l90-rj",
                                 "image_small": "https://lh3.googleusercontent.com/x=w300-h300-l90-rj"}
    assert page["related"][0]["name"] == "O Rappa"

    client.get(f"/api/catalog/artists/{ARTIST_ID}", headers=AUTH)
    assert calls.count(ARTIST_ID) == 1  # cache
    assert calls.count("Legiao Urbana") == 1 and calls.count("legiao") == 1

    assert client.get("/api/catalog/artists/nao-e-um-canal", headers=AUTH).status_code == 404
    monkeypatch.setattr(Matcher, "get_artist", lambda _s, cid: None)
    missing = client.get("/api/catalog/artists/UCaaaaaaaaaaaaaaaaaaaaaa", headers=AUTH)
    assert missing.status_code == 404 and missing.json()["detail"]["code"] == "not_found"
    assert client.get(f"/api/catalog/artists/{ARTIST_ID}").status_code == 401


def test_artist_resolve_not_found(client, monkeypatch):
    monkeypatch.setattr(Matcher, "search_artists", lambda _s, q, limit=20: [])
    r = client.get("/api/catalog/artists/resolve", params={"name": "ninguém mesmo"}, headers=AUTH)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "not_found"


def test_tracks_without_artist_ids_split_names(client):
    client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=AUTH)
    track = client.get(f"/api/tracks/{FIRST_TRACK}", headers=AUTH).json()
    assert track["artists"] and all(a["id"] is None for a in track["artists"])
    assert ", ".join(a["name"] for a in track["artists"]) == track["artist"]


def test_saved_playlist_without_cover_uses_first_track_art(client, monkeypatch):
    art = "https://yt3.googleusercontent.com/capa-do-album=w120-h120-l90-rj"
    album = {**YTM_PLAYLIST, "id": "OLAK5uy_semcapa", "thumbnail": None,
             "tracks": [{**t, "thumbnail": art} for t in YTM_PLAYLIST["tracks"][:3]]}
    monkeypatch.setattr(Matcher, "get_playlist", lambda _s, pid: album)
    saved = client.post("/api/playlists", json={"url": "https://music.youtube.com/playlist?list=OLAK5uy_semcapa"},
                        headers=AUTH).json()
    listed = next(p for p in client.get("/api/playlists", headers=AUTH).json() if p["id"] == saved["id"])
    assert listed["image"] == "https://yt3.googleusercontent.com/capa-do-album=w544-h544-l90-rj"
    assert listed["image_small"] == "https://yt3.googleusercontent.com/capa-do-album=w300-h300-l90-rj"


def test_follow_artist_shows_in_library(client, monkeypatch):
    monkeypatch.setattr(Matcher, "get_artist", lambda _s, cid: ARTIST)
    assert client.get(f"/api/catalog/artists/{ARTIST_ID}", headers=AUTH).json()["followed"] is False
    assert client.get("/api/artists/followed", headers=AUTH).json() == []

    r = client.put(f"/api/artists/{ARTIST_ID}/follow", json={"followed": True}, headers=AUTH)
    assert r.status_code == 200 and r.json() == {"followed": True}
    # de novo não duplica
    client.put(f"/api/artists/{ARTIST_ID}/follow", json={"followed": True}, headers=AUTH)
    followed = client.get("/api/artists/followed", headers=AUTH).json()
    assert [(a["id"], a["name"]) for a in followed] == [(ARTIST_ID, "Legiao Urbana")]
    assert client.get(f"/api/catalog/artists/{ARTIST_ID}", headers=AUTH).json()["followed"] is True
    assert [a["id"] for a in client.get("/api/home", headers=AUTH).json()["artists"]] == [ARTIST_ID]

    # cada pessoa tem os seus
    other = _new_person(client, "namorada")
    assert client.get("/api/artists/followed", headers=other).json() == []

    # artista que não existe não entra
    assert client.put("/api/artists/nao-e-um-canal/follow", json={"followed": True}, headers=AUTH).status_code == 404

    client.put(f"/api/artists/{ARTIST_ID}/follow", json={"followed": False}, headers=AUTH)
    assert client.get("/api/artists/followed", headers=AUTH).json() == []
    assert client.put(f"/api/artists/{ARTIST_ID}/follow", json={"followed": True}).status_code == 401
