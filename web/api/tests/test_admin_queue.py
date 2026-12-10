"""Fila de downloads do servidor vista pelo admin (/api/admin/queue)."""

import pytest
from starlette.testclient import TestClient

from escutify.main import create_app

from test_api import AUTH, PLAYLIST_URL, downloads, offline, settings  # noqa: F401  (fixtures)

USER = {"Authorization": "Bearer token-de-teste-namorada-123"}


@pytest.fixture
def client(settings):  # noqa: F811
    with TestClient(create_app(settings)) as c:
        yield c


def stop_worker(client):
    """Segura o worker do "salvar tudo" para a fila ficar parada durante o teste."""
    library = client.app.state.svc.library
    for task in library._tasks:
        task.cancel()


def test_only_admin(client):
    assert client.get("/api/admin/queue").status_code == 401
    assert client.get("/api/admin/queue", headers=USER).status_code == 403
    assert client.get("/api/admin/queue", headers=AUTH).status_code == 200


def test_queue_lists_and_removes(client):
    stop_worker(client)
    playlist = client.post("/api/playlists", json={"url": PLAYLIST_URL}, headers=USER).json()
    queued = client.post(f"/api/playlists/{playlist['id']}/download", headers=USER).json()["queued"]
    assert queued == 71

    data = client.get("/api/admin/queue", headers=AUTH).json()
    assert data["queued"] == 71 and len(data["items"]) == 71
    assert data["items"][0]["id"] == playlist["tracks"][0]["id"]  # ordem da fila
    assert data["items"][0]["owner"] == "namorada" and data["items"][0]["title"]
    assert data["saved_total"] == 0

    first = data["items"][0]["id"]
    assert client.delete(f"/api/admin/queue/{first}", headers=AUTH).json() == {"removed": 1}
    assert client.delete(f"/api/admin/queue/{first}", headers=AUTH).status_code == 404
    after = client.get("/api/admin/queue", headers=AUTH).json()
    assert after["queued"] == 70 and first not in [i["id"] for i in after["items"]]
    # a pessoa vê a própria fila diminuir, como no "parar download"
    assert client.get("/api/downloads", headers=USER).json()["queued"] == 70

    assert client.delete("/api/admin/queue", headers=AUTH).json() == {"removed": 70}
    assert client.get("/api/admin/queue", headers=AUTH).json()["queued"] == 0
