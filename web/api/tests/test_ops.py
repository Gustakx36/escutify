"""Ajustes de operação: argumentos extras do yt-dlp, importação instável, backup."""

import sqlite3
import subprocess
import sys
from pathlib import Path

import httpx

from escutify.media import parse_ytdlp_args, with_player_client
from escutify.spotify import fetch_playlist

EMBED_HTML = (Path(__file__).parent / "fixtures" / "embed_playlist.html").read_text(encoding="utf-8")
BACKUP = Path(__file__).parent.parent / "deploy" / "backup_db.py"


def test_ytdlp_args_and_player_client_keep_po_token():
    opts = parse_ytdlp_args('--extractor-args "youtubepot-bgutilhttp:base_url=http://bgutil:4416" --cookies /c.txt')
    assert opts == {
        "extractor_args": {"youtubepot-bgutilhttp": {"base_url": ["http://bgutil:4416"]}},
        "cookiefile": "/c.txt",
    }
    merged = with_player_client(opts, "web_embedded")
    assert merged["extractor_args"]["youtube"] == {"player_client": ["web_embedded"]}
    assert merged["extractor_args"]["youtubepot-bgutilhttp"] == {"base_url": ["http://bgutil:4416"]}
    assert "youtube" not in opts["extractor_args"]  # não altera o original


async def test_fetch_playlist_retries_when_embed_comes_empty():
    calls = []

    def handler(request):
        calls.append(request.url)
        return httpx.Response(200, text="<html>vazio</html>" if len(calls) == 1 else EMBED_HTML)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        playlist, tracks = await fetch_playlist(client, "4ksH6Esaxd98nvUg0RTdf9", retry_delay=0)
    assert len(calls) == 2 and len(tracks) == 71 and playlist["name"] == "Eletronicsssss"


def test_backup_writes_locally_then_copies(tmp_path):
    db = tmp_path / "data" / "escutify.db"
    db.parent.mkdir()
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE t (x)")
        conn.execute("INSERT INTO t VALUES (42)")
    media = tmp_path / "Escutify"
    media.mkdir()
    (media / ".escutify-storage").touch()
    subprocess.run([sys.executable, str(BACKUP), str(db), str(media / "backups")], check=True, capture_output=True)
    [backup] = list((media / "backups").glob("escutify-*.db"))
    assert sqlite3.connect(backup).execute("SELECT x FROM t").fetchone() == (42,)
    assert not list(db.parent.glob("tmp*"))  # cópia local temporária foi limpa


async def test_migration_splits_shared_playlist(tmp_path):
    from escutify.db import Database

    db = Database(tmp_path / "escutify.db")
    await db.connect()
    # como estava no servidor: playlist sem dono, ligada a duas pessoas
    await db.conn.execute(
        "INSERT INTO playlists (id, name, owner, created_at, synced_at) VALUES ('sp1', 'Mix', 'Gusta', 1, 1)"
    )
    await db.conn.execute(
        "INSERT INTO tracks (id, title, artist, search_text, created_at) VALUES ('t1', 'A', 'B', 'a b', 1)"
    )
    await db.conn.execute("INSERT INTO playlist_tracks VALUES ('sp1', 0, 't1')")
    await db.conn.execute("INSERT INTO user_playlists VALUES ('gustavo', 'sp1', 1), ('namorada', 'sp1', 2)")
    await db.conn.commit()
    await db.close()

    await db.connect()  # a migração roda ao conectar
    mine = await db.list_playlists("gustavo")
    hers = await db.list_playlists("namorada")
    assert [p["id"] for p in mine] == ["sp1"]
    assert len(hers) == 1 and hers[0]["id"] != "sp1" and hers[0]["source_id"] == "sp1"
    assert hers[0]["owner"] == "Gusta" and hers[0]["track_count"] == 1
    # cada uma independente: tirar a faixa de uma não mexe na outra
    assert await db.remove_playlist_track(hers[0]["id"], "t1")
    assert (await db.list_playlists("gustavo"))[0]["track_count"] == 1
    await db.close()
