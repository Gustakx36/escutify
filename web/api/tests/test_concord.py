"""Música no Concord: fila única, papéis, quem transmite e troca de anfitrião, sem rede
(o /api/me do Concord é simulado)."""

import time

import httpx
import pytest
from starlette.testclient import TestClient

from escutify import concord
from escutify.config import Settings
from escutify.main import create_app
from escutify.matcher import Matcher

ESC = "token-do-concord-no-escutify-123"
# chave do Concord → (nome, admin)
SUFFIX = "-chave-de-teste"
PEOPLE = {
    "k-gustavo" + SUFFIX: ("gustavo", True),
    "k-ana" + SUFFIX: ("ana", False),
    "k-bia" + SUFFIX: ("bia", False),
    "k-bot" + SUFFIX: ("Escutify", False),
}


def h(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {ESC}", "X-Concord-Key": key + SUFFIX}


@pytest.fixture
def settings(tmp_path):
    media = tmp_path / "storagebox" / "Escutify"
    media.mkdir(parents=True)
    (media / ".escutify-storage").touch()
    return Settings(
        tokens={ESC: "Concord"},
        admin_tokens={"token-de-admin-do-escutify-1234": "gustavo"},
        data_dir=tmp_path / "data",
        media_dir=media,
        max_downloads=1,
        bulk_interval=0,
        match_workers=1,
        match_interval=0,
        ytdlp_clients=["default"],
        ytdlp_cookies=None,
        ytdlp_proxy=None,
        log_level="WARNING",
        app_dir=tmp_path / "appliance",
        concord_url="http://concord.test",
    )


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def lookup(_self, video_id):
        return {"video_id": video_id, "title": f"Música {video_id}", "artist": "Alguém", "album": None,
                "duration": 200, "explicit": None, "thumbnail": None, "kind": "manual", "score": None}

    monkeypatch.setattr(Matcher, "lookup", lookup)


@pytest.fixture
def client(settings):
    calls = []

    def me(request: httpx.Request) -> httpx.Response:
        calls.append(request.headers.get("authorization"))
        key = request.headers.get("authorization", "")[7:]
        if request.url.path != "/api/me" or key not in PEOPLE:
            return httpx.Response(401, json={"code": "unauthorized", "message": "x"})
        name, admin = PEOPLE[key]
        return httpx.Response(200, json={"name": name, "admin": admin, "powers": 0})

    with TestClient(create_app(settings)) as c:
        hub = c.app.state.concord
        hub.http = httpx.AsyncClient(transport=httpx.MockTransport(me))
        c.calls = calls
        yield c


def track(client, video_id: str) -> str:
    r = client.get(f"/api/resolve?q=https://youtu.be/{video_id}", headers={"Authorization": f"Bearer {ESC}"})
    assert r.status_code == 200, r.text
    return r.json()["tracks"][0]["id"]


def tick(client, at: float) -> None:
    client.portal.call(client.app.state.concord.tick, at)


def setup_bot(client):
    r = client.put("/api/concord/bot", json={"key": "k-bot" + SUFFIX}, headers=h("k-gustavo"))
    assert r.status_code == 200, r.text
    assert r.json() == {"configured": True, "name": "Escutify"}


def test_auth_needs_both_keys(client):
    assert client.get("/api/concord/state").status_code == 401
    assert client.get("/api/concord/state", headers={"Authorization": f"Bearer {ESC}"}).status_code == 401
    assert client.get("/api/concord/state", headers=h("k-errada")).status_code == 401
    r = client.get("/api/concord/state", headers=h("k-ana"))
    assert r.status_code == 200
    assert r.json()["me"] == {"name": "ana", "role": "listener", "concord_admin": False}
    # a chave fica em cache: a segunda consulta não vai ao Concord
    n = len(client.calls)
    client.get("/api/concord/state", headers=h("k-ana"))
    assert len(client.calls) == n


def test_roles(client):
    tid = track(client, "aaaaaaaaaaa")
    # ouvinte não escolhe música
    r = client.post("/api/concord/queue", json={"track_id": tid, "channel": 7}, headers=h("k-ana"))
    assert r.status_code == 403
    # admin do Concord é admin aqui e dá DJ
    assert client.put("/api/concord/roles/ana", json={"role": "dj"}, headers=h("k-gustavo")).status_code == 200
    assert client.get("/api/concord/state", headers=h("k-ana")).json()["me"]["role"] == "dj"
    # DJ não mexe em papéis nem tira o bot
    assert client.put("/api/concord/roles/bia", json={"role": "dj"}, headers=h("k-ana")).status_code == 403
    assert client.post("/api/concord/stop", headers=h("k-ana")).status_code == 403
    # admin do Escutify dá DJ, mas não nomeia admin
    assert client.put("/api/concord/roles/bia", json={"role": "admin"}, headers=h("k-gustavo")).status_code == 200
    assert client.put("/api/concord/roles/ana", json={"role": "listener"}, headers=h("k-bia")).status_code == 200
    assert client.put("/api/concord/roles/ana", json={"role": "admin"}, headers=h("k-bia")).status_code == 403
    roles = client.get("/api/concord/roles", headers=h("k-gustavo")).json()
    assert [(r["name"], r["role"]) for r in roles] == [("bia", "admin")]
    # só o admin do Concord configura o bot; chave de admin não serve de bot
    assert client.put("/api/concord/bot", json={"key": "k-bot" + SUFFIX}, headers=h("k-bia")).status_code == 403
    assert client.put("/api/concord/bot", json={"key": "k-gustavo" + SUFFIX}, headers=h("k-gustavo")).status_code == 400
    assert client.put("/api/concord/bot", json={"key": "k-nada-nada" + SUFFIX}, headers=h("k-gustavo")).status_code == 400


def test_queue_in_arrival_order(client):
    client.put("/api/concord/roles/ana", json={"role": "dj"}, headers=h("k-gustavo"))
    a, b, c = (track(client, v) for v in ("aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"))
    # fora da voz e com o bot parado: não tem onde tocar
    r = client.post("/api/concord/queue", json={"track_id": a}, headers=h("k-ana"))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "not_in_voice"
    st = client.post("/api/concord/queue", json={"track_id": a, "channel": 7}, headers=h("k-ana")).json()
    assert st["channel"] == 7 and st["current"]["track"]["id"] == a and st["current"]["by"] == "ana"
    # quem pede de outro canal entra na mesma fila (o bot continua no 7)
    client.post("/api/concord/queue", json={"track_id": b, "channel": 9}, headers=h("k-gustavo"))
    st = client.post("/api/concord/queue", json={"track_id": c, "channel": 7}, headers=h("k-ana")).json()
    assert st["channel"] == 7
    assert [e["track"]["id"] for e in st["queue"]] == [b, c]
    # mudar a posição
    last = st["queue"][1]["entry"]
    st = client.post("/api/concord/queue/move", json={"entry": last, "index": 0}, headers=h("k-ana")).json()
    assert [e["track"]["id"] for e in st["queue"]] == [c, b]
    # tirar da fila; tirar a que toca = pular
    st = client.delete(f"/api/concord/queue/{st['queue'][1]['entry']}", headers=h("k-ana")).json()
    assert [e["track"]["id"] for e in st["queue"]] == [c]
    st = client.delete(f"/api/concord/queue/{st['current']['entry']}", headers=h("k-ana")).json()
    assert st["current"]["track"]["id"] == c and st["queue"] == []
    assert client.post("/api/concord/queue", json={"track_id": "nao-existe", "channel": 7}, headers=h("k-ana")).status_code == 404


def test_host_lifecycle(client):
    setup_bot(client)
    a, b = track(client, "aaaaaaaaaaa"), track(client, "bbbbbbbbbbb")
    client.post("/api/concord/queue", json={"track_id": a, "channel": 7}, headers=h("k-gustavo"))
    client.post("/api/concord/queue", json={"track_id": b, "channel": 7}, headers=h("k-gustavo"))
    # só quem está no canal do bot transmite
    assert client.post("/api/concord/host", json={"channel": 9}, headers=h("k-ana")).status_code == 409
    r = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana"))
    assert r.status_code == 200, r.text
    host = r.json()
    assert host["bot"] == {"name": "Escutify", "key": "k-bot" + SUFFIX}
    # outro app não toma o lugar enquanto o anfitrião dá sinal
    r = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-bia"))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "taken"
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["host"]["name"] == "ana" and "session" not in str(st)
    entry = st["current"]["entry"]
    s = host["session"]
    assert client.post("/api/concord/host/beat", json={"session": "outra", "entry": entry, "position_ms": 1}, headers=h("k-ana")).status_code == 409
    assert client.post("/api/concord/host/beat", json={"session": s, "entry": entry, "position_ms": 42_000}, headers=h("k-ana")).status_code == 200
    pos = client.get("/api/concord/state", headers=h("k-bia")).json()["current"]["position_ms"]
    assert 42_000 <= pos < 44_000
    # pausa: a posição para
    client.post("/api/concord/control", json={"action": "pause"}, headers=h("k-gustavo"))
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["current"]["paused"] and 42_000 <= st["current"]["position_ms"] < 44_000
    client.post("/api/concord/control", json={"action": "resume"}, headers=h("k-gustavo"))

    # o app do anfitrião some: sem sinal, outro na call assume do mesmo ponto
    tick(client, time.time() + concord.LEASE + 1)
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["host"] is None and 42_000 <= st["current"]["position_ms"] < 45_000
    assert client.post("/api/concord/host/beat", json={"session": s}, headers=h("k-ana")).status_code == 409
    host2 = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-bia")).json()
    # a música acabou: vai para a próxima
    st = client.post("/api/concord/host/ended", json={"session": host2["session"], "entry": entry}, headers=h("k-bia"))
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["current"]["track"]["id"] == b and st["current"]["position_ms"] < 1000
    # a mesma música informada de novo (atrasada) não pula a seguinte
    client.post("/api/concord/host/ended", json={"session": host2["session"], "entry": entry}, headers=h("k-bia"))
    assert client.get("/api/concord/state", headers=h("k-bia")).json()["current"]["track"]["id"] == b
    # falhou: aparece o erro e segue
    client.post("/api/concord/host/ended", json={"session": host2["session"], "entry": st["current"]["entry"], "error": "não deu"}, headers=h("k-bia"))
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["current"] is None and st["error"]["text"] == "não deu" and st["channel"] == 7

    # fila vazia por 5 min: o bot sai
    tick(client, time.time() + concord.IDLE + 5)
    tick(client, time.time() + concord.IDLE * 2 + 10)
    assert client.get("/api/concord/state", headers=h("k-bia")).json()["channel"] is None


def test_admin_removes_bot_and_queue_resets(client):
    setup_bot(client)
    client.put("/api/concord/roles/bia", json={"role": "admin"}, headers=h("k-gustavo"))
    a, b = track(client, "aaaaaaaaaaa"), track(client, "bbbbbbbbbbb")
    client.post("/api/concord/queue", json={"track_id": a, "channel": 7}, headers=h("k-gustavo"))
    client.post("/api/concord/queue", json={"track_id": b, "channel": 7}, headers=h("k-gustavo"))
    host = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana")).json()
    st = client.post("/api/concord/stop", headers=h("k-bia")).json()
    assert st["channel"] is None and st["current"] is None and st["queue"] == [] and st["host"] is None
    # o anfitrião percebe que perdeu o posto
    assert client.post("/api/concord/host/beat", json={"session": host["session"]}, headers=h("k-ana")).status_code == 409


def test_kicked_by_moderator_resets(client):
    setup_bot(client)
    client.post("/api/concord/queue", json={"track_id": track(client, "aaaaaaaaaaa"), "channel": 7}, headers=h("k-gustavo"))
    client.post("/api/concord/queue", json={"track_id": track(client, "bbbbbbbbbbb"), "channel": 7}, headers=h("k-gustavo"))
    host = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana")).json()
    # moderador do Concord levou o bot para o canal 8: a sala segue lá
    client.post("/api/concord/host/beat", json={"session": host["session"], "channel": 8}, headers=h("k-ana"))
    assert client.get("/api/concord/state", headers=h("k-ana")).json()["channel"] == 8
    # desconectaram o bot: a fila zera
    client.post("/api/concord/host/release", json={"session": host["session"], "reason": "kicked"}, headers=h("k-ana"))
    st = client.get("/api/concord/state", headers=h("k-ana")).json()
    assert st["channel"] is None and st["queue"] == []


def test_closing_hands_over(client):
    setup_bot(client)
    client.post("/api/concord/queue", json={"track_id": track(client, "aaaaaaaaaaa"), "channel": 7}, headers=h("k-gustavo"))
    host = client.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana")).json()
    client.post("/api/concord/host/release", json={"session": host["session"], "reason": "closing"}, headers=h("k-ana"))
    st = client.get("/api/concord/state", headers=h("k-bia")).json()
    assert st["host"] is None and st["current"] is not None
    assert client.post("/api/concord/host", json={"channel": 7}, headers=h("k-bia")).status_code == 200
    # sem bot configurado ninguém transmite (outra conta do Escutify, outra sala)


def test_bring_bot_to_other_channel(client):
    setup_bot(client)
    client.post("/api/concord/queue", json={"track_id": track(client, "aaaaaaaaaaa"), "channel": 7}, headers=h("k-gustavo"))
    client.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana"))
    st = client.post("/api/concord/channel", json={"channel": 9}, headers=h("k-gustavo")).json()
    assert st["channel"] == 9 and st["host"] is None
    assert client.post("/api/concord/host", json={"channel": 9}, headers=h("k-bia")).status_code == 200


def test_long_poll_wakes_on_change(client):
    import threading

    client.put("/api/concord/roles/ana", json={"role": "dj"}, headers=h("k-gustavo"))
    rev = client.get("/api/concord/state", headers=h("k-bia")).json()["rev"]
    tid = track(client, "aaaaaaaaaaa")
    result = {}

    def wait():
        t = time.monotonic()
        result["state"] = client.get(f"/api/concord/state?since={rev}", headers=h("k-bia")).json()
        result["took"] = time.monotonic() - t

    th = threading.Thread(target=wait)
    th.start()
    time.sleep(0.4)
    client.post("/api/concord/queue", json={"track_id": tid, "channel": 7}, headers=h("k-ana"))
    th.join(10)
    assert result["state"]["rev"] > rev and result["state"]["current"]["track"]["id"] == tid
    assert result["took"] < 5


def test_room_survives_restart(settings):
    def me(request):
        key = request.headers.get("authorization", "")[7:]
        name, admin = PEOPLE[key]
        return httpx.Response(200, json={"name": name, "admin": admin})

    with TestClient(create_app(settings)) as c:
        c.app.state.concord.http = httpx.AsyncClient(transport=httpx.MockTransport(me))
        setup_bot(c)
        c.post("/api/concord/queue", json={"track_id": track(c, "aaaaaaaaaaa"), "channel": 7}, headers=h("k-gustavo"))
        c.post("/api/concord/queue", json={"track_id": track(c, "bbbbbbbbbbb"), "channel": 7}, headers=h("k-gustavo"))
        host = c.post("/api/concord/host", json={"channel": 7}, headers=h("k-ana")).json()
    with TestClient(create_app(settings)) as c:
        c.app.state.concord.http = httpx.AsyncClient(transport=httpx.MockTransport(me))
        st = c.get("/api/concord/state", headers=h("k-ana")).json()
        assert st["channel"] == 7 and len(st["queue"]) == 1 and st["bot"] == {"name": "Escutify"}
        # o anfitrião continua valendo
        assert c.post("/api/concord/host/beat", json={"session": host["session"]}, headers=h("k-ana")).status_code == 200
