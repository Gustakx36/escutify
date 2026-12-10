"""Persistência em SQLite (disco local do servidor, nunca no storagebox:
SQLite em disco de rede corrompe por causa de locks)."""

from __future__ import annotations

import json
import secrets
import time
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

import aiosqlite

from .text import normalize

SCHEMA = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS playlists (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    owner         TEXT,
    image         TEXT,
    color         TEXT,
    created_at    REAL NOT NULL,
    synced_at     REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    artist        TEXT NOT NULL,
    duration_ms   INTEGER,
    explicit      INTEGER NOT NULL DEFAULT 0,
    image         TEXT,
    color         TEXT,
    enriched      INTEGER NOT NULL DEFAULT 0,
    search_text   TEXT NOT NULL,
    created_at    REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id   TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position      INTEGER NOT NULL,
    track_id      TEXT NOT NULL REFERENCES tracks(id),
    PRIMARY KEY (playlist_id, position)
);
CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks(track_id);

-- de quem é cada playlist: cada pessoa vê só as suas (a mesma playlist pode ser de várias)
CREATE TABLE IF NOT EXISTS user_playlists (
    user          TEXT NOT NULL,
    playlist_id   TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    added_at      REAL NOT NULL,
    PRIMARY KEY (user, playlist_id)
);

-- status: pending | matched | manual | failed
CREATE TABLE IF NOT EXISTS matches (
    track_id       TEXT PRIMARY KEY REFERENCES tracks(id),
    status         TEXT NOT NULL,
    video_id       TEXT,
    video_title    TEXT,
    video_artist   TEXT,
    video_duration INTEGER,
    album          TEXT,
    thumbnail      TEXT,
    score          REAL,
    candidates     TEXT,
    error          TEXT,
    updated_at     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_matches_video ON matches(video_id);

-- áudio pronto no storagebox (path relativo a MEDIA_DIR)
CREATE TABLE IF NOT EXISTS media (
    video_id      TEXT PRIMARY KEY,
    path          TEXT NOT NULL,
    size          INTEGER NOT NULL,
    mime          TEXT NOT NULL,
    codec         TEXT,
    bitrate       REAL,
    created_at    REAL NOT NULL,
    last_played   REAL,
    play_count    INTEGER NOT NULL DEFAULT 0,
    -- quem fez o download (o espaço ocupado conta para essa pessoa)
    owner         TEXT
);

-- faixas salvas no servidor: a faixa só aparece "salva" se ELA foi tocada ou baixada
-- (o áudio pode existir porque outra faixa escolheu o mesmo vídeo como versão)
CREATE TABLE IF NOT EXISTS saved_tracks (
    track_id      TEXT PRIMARY KEY REFERENCES tracks(id),
    video_id      TEXT NOT NULL,
    saved_at      REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saved_tracks_video ON saved_tracks(video_id);

CREATE TABLE IF NOT EXISTS image_colors (
    url           TEXT PRIMARY KEY,
    color         TEXT
);

CREATE TABLE IF NOT EXISTS likes (
    user          TEXT NOT NULL,
    track_id      TEXT NOT NULL REFERENCES tracks(id),
    created_at    REAL NOT NULL,
    PRIMARY KEY (user, track_id)
);

CREATE TABLE IF NOT EXISTS plays (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user          TEXT NOT NULL,
    track_id      TEXT NOT NULL REFERENCES tracks(id),
    playlist_id   TEXT,
    played_at     REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plays_user ON plays(user, played_at DESC);

-- artistas que a pessoa segue (aba Artistas da biblioteca); nome e foto guardados para listar
-- sem consultar o YouTube Music
CREATE TABLE IF NOT EXISTS followed_artists (
    user          TEXT NOT NULL,
    artist_id     TEXT NOT NULL,
    name          TEXT NOT NULL,
    thumbnail     TEXT,
    created_at    REAL NOT NULL,
    PRIMARY KEY (user, artist_id)
);

-- o que cada pessoa estava ouvindo (fila, posição…): web, celular e desktop voltam daqui
CREATE TABLE IF NOT EXISTS player_state (
    user          TEXT PRIMARY KEY,
    state         TEXT NOT NULL,
    updated_at    REAL NOT NULL
);

-- acessos gerados pelo admin no app; só o hash do token fica guardado
CREATE TABLE IF NOT EXISTS access_tokens (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    token_hash    TEXT NOT NULL UNIQUE,
    hint          TEXT NOT NULL,
    created_by    TEXT,
    created_at    REAL NOT NULL,
    last_used_at  REAL,
    revoked_at    REAL
);
"""

TRACK_SELECT = """
SELECT t.id, t.title, t.artist, t.artists, t.duration_ms, t.explicit, t.image, t.color, t.enriched,
       m.status AS match_status, m.video_id, m.video_title, m.video_artist,
       m.video_duration, m.album, m.thumbnail, m.score,
       st.video_id AS saved_video,
       md.path AS media_path, md.size AS media_size, md.owner AS media_owner
FROM tracks t
LEFT JOIN matches m ON m.track_id = t.id
LEFT JOIN saved_tracks st ON st.track_id = t.id AND st.video_id = m.video_id
LEFT JOIN media md ON md.video_id = st.video_id
"""


# colunas adicionadas depois da primeira versão: (tabela, coluna, definição)
MIGRATIONS = [
    ("media", "owner", "TEXT"),
    # playlist importada vira da pessoa, sem vínculo: de quem é + de onde veio
    # ("owner" já existe e é o nome do dono no Spotify)
    ("playlists", "user", "TEXT"),
    ("playlists", "source_id", "TEXT"),
    # playlist criada no app: ícone (silhueta) enquanto não tem músicas
    ("playlists", "icon", "TEXT"),
    # artistas com id do YouTube Music, JSON [{name, id}] (só faixas do catálogo; NULL = só o nome)
    ("tracks", "artists", "TEXT"),
]


def new_playlist_id() -> str:
    return "pl_" + secrets.token_hex(8)


class Database:
    def __init__(self, path: Path):
        self.path = path
        self._conn: aiosqlite.Connection | None = None

    @property
    def conn(self) -> aiosqlite.Connection:
        assert self._conn is not None, "Database não conectado"
        return self._conn

    async def connect(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(self.path)
        self._conn.row_factory = aiosqlite.Row
        async with self._conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'saved_tracks'"
        ) as cur:
            had_saved_tracks = await cur.fetchone() is not None
        await self._conn.executescript(SCHEMA)
        for table, column, definition in MIGRATIONS:
            async with self._conn.execute(f"PRAGMA table_info({table})") as cur:
                columns = {row["name"] for row in await cur.fetchall()}
            if column not in columns:
                await self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
        await self._conn.execute("CREATE INDEX IF NOT EXISTS idx_playlists_user ON playlists(user)")
        await self._conn.commit()
        await self._split_shared_playlists()
        if not had_saved_tracks:
            await self._backfill_saved_tracks()

    async def _backfill_saved_tracks(self) -> None:
        """Versão antiga: "salva" era só o áudio do vídeo existir. Vídeo usado por uma faixa só:
        ela é a salva. Usado por várias: as que já foram tocadas (nenhuma tocada: todas)."""
        rows = await self._all(
            """SELECT m.track_id, m.video_id,
                      EXISTS (SELECT 1 FROM plays pl WHERE pl.track_id = m.track_id) AS played
               FROM matches m JOIN media md ON md.video_id = m.video_id"""
        )
        by_video: dict[str, list[aiosqlite.Row]] = {}
        for row in rows:
            by_video.setdefault(row["video_id"], []).append(row)
        now = time.time()
        for video_id, tracks in by_video.items():
            chosen = [t for t in tracks if t["played"]] or tracks
            await self.conn.executemany(
                "INSERT OR IGNORE INTO saved_tracks (track_id, video_id, saved_at) VALUES (?, ?, ?)",
                [(t["track_id"], video_id, now) for t in chosen],
            )
        await self.conn.commit()

    async def _split_shared_playlists(self) -> None:
        """Versão antiga: a mesma playlist ligada a várias pessoas (user_playlists).
        Agora cada pessoa tem a sua cópia independente."""
        links = await self._all(
            """SELECT up.user, up.playlist_id FROM user_playlists up
               JOIN playlists p ON p.id = up.playlist_id
               WHERE p.user IS NULL ORDER BY up.added_at"""
        )
        owners: dict[str, list[str]] = {}
        for link in links:
            owners.setdefault(link["playlist_id"], []).append(link["user"])
        for playlist_id, users in owners.items():
            await self.conn.execute(
                "UPDATE playlists SET user = ?, source_id = COALESCE(source_id, id) WHERE id = ?",
                (users[0], playlist_id),
            )
            for user in users[1:]:
                copy_id = new_playlist_id()
                await self.conn.execute(
                    """INSERT INTO playlists (id, name, owner, image, color, created_at, synced_at, user, source_id)
                       SELECT ?, name, owner, image, color, created_at, synced_at, ?, COALESCE(source_id, id)
                       FROM playlists WHERE id = ?""",
                    (copy_id, user, playlist_id),
                )
                await self.conn.execute(
                    """INSERT INTO playlist_tracks (playlist_id, position, track_id)
                       SELECT ?, position, track_id FROM playlist_tracks WHERE playlist_id = ?""",
                    (copy_id, playlist_id),
                )
        if owners:
            await self.conn.execute("DELETE FROM user_playlists")
            await self.conn.commit()

    async def adopt_orphans(self, user: str) -> None:
        """Banco de antes da separação por pessoa: playlists e áudios sem dono vão para o admin."""
        await self.conn.execute(
            "UPDATE playlists SET user = ?, source_id = COALESCE(source_id, id) WHERE user IS NULL", (user,)
        )
        await self.conn.execute("UPDATE media SET owner = ? WHERE owner IS NULL", (user,))
        await self.conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    async def _all(self, sql: str, params: Sequence[Any] = ()) -> list[aiosqlite.Row]:
        async with self.conn.execute(sql, params) as cur:
            return list(await cur.fetchall())

    async def _one(self, sql: str, params: Sequence[Any] = ()) -> aiosqlite.Row | None:
        async with self.conn.execute(sql, params) as cur:
            return await cur.fetchone()

    # ── playlists ──────────────────────────────────────────────────────────────

    async def create_playlist(self, playlist: dict[str, Any], tracks: list[dict[str, Any]], user: str) -> str:
        """Cria a cópia da pessoa (id próprio, sem vínculo com o Spotify). Devolve o id."""
        now = time.time()
        playlist_id = new_playlist_id()
        await self.conn.execute(
            """INSERT INTO playlists (id, name, owner, image, color, created_at, synced_at, user, source_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (playlist_id, playlist["name"], playlist.get("owner"), playlist.get("image"),
             playlist.get("color"), now, now, user, playlist["id"]),
        )
        await self.upsert_tracks(tracks)
        await self.conn.executemany(
            "INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?, ?, ?)",
            [(playlist_id, pos, t["id"]) for pos, t in enumerate(tracks)],
        )
        await self.conn.commit()
        return playlist_id

    async def upsert_tracks(self, tracks: list[dict[str, Any]]) -> None:
        now = time.time()
        await self.conn.executemany(
            """INSERT INTO tracks (id, title, artist, duration_ms, explicit, search_text, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET title=excluded.title, artist=excluded.artist,
                 duration_ms=excluded.duration_ms, explicit=excluded.explicit,
                 search_text=excluded.search_text""",
            [(t["id"], t["title"], t["artist"], t.get("duration_ms"), int(bool(t.get("explicit"))),
              normalize(f"{t['title']} {t['artist']}"), now) for t in tracks],
        )
        await self.conn.executemany(
            "INSERT OR IGNORE INTO matches (track_id, status, updated_at) VALUES (?, 'pending', ?)",
            [(t["id"], now) for t in tracks],
        )

    async def create_empty_playlist(self, user: str, name: str, icon: str | None) -> str:
        now = time.time()
        playlist_id = new_playlist_id()
        await self.conn.execute(
            """INSERT INTO playlists (id, name, owner, image, color, created_at, synced_at, user, source_id, icon)
               VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, NULL, ?)""",
            (playlist_id, name, user, now, now, user, icon),
        )
        await self.conn.commit()
        return playlist_id

    async def rename_playlist(self, user: str, playlist_id: str, name: str) -> bool:
        cur = await self.conn.execute(
            "UPDATE playlists SET name = ? WHERE id = ? AND user = ?", (name, playlist_id, user)
        )
        await self.conn.commit()
        return cur.rowcount > 0

    async def has_playlist_named(self, user: str, name: str) -> bool:
        wanted = " ".join(name.split()).casefold()
        rows = await self._all("SELECT name FROM playlists WHERE user = ?", (user,))
        return any(" ".join((r["name"] or "").split()).casefold() == wanted for r in rows)

    async def playlist_covers(self, playlist_ids: list[str], limit: int = 4) -> dict[str, list[str]]:
        """Capas das primeiras músicas (distintas) de cada playlist, para o mosaico."""
        if not playlist_ids:
            return {}
        marks = ",".join("?" * len(playlist_ids))
        rows = await self._all(
            f"""SELECT pt.playlist_id, COALESCE(t.image, m.thumbnail) AS cover
                FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
                LEFT JOIN matches m ON m.track_id = t.id
                WHERE pt.playlist_id IN ({marks}) ORDER BY pt.playlist_id, pt.position""",
            playlist_ids,
        )
        covers: dict[str, list[str]] = {}
        for r in rows:
            found = covers.setdefault(r["playlist_id"], [])
            if r["cover"] and r["cover"] not in found and len(found) < limit:
                found.append(r["cover"])
        return covers

    async def find_imported(self, user: str, source_id: str) -> str | None:
        """A pessoa já importou essa playlist do Spotify? (evita cópia duplicada)"""
        row = await self._one(
            "SELECT id FROM playlists WHERE user = ? AND source_id = ? ORDER BY created_at LIMIT 1", (user, source_id)
        )
        return row["id"] if row else None

    async def add_playlist_track(self, playlist_id: str, track_id: str) -> bool:
        """Adiciona no fim da playlist. False se a música já está nela."""
        exists = await self._one(
            "SELECT 1 FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?", (playlist_id, track_id)
        )
        if exists:
            return False
        await self.conn.execute(
            """INSERT INTO playlist_tracks (playlist_id, position, track_id)
               SELECT ?, COALESCE(MAX(position), -1) + 1, ? FROM playlist_tracks WHERE playlist_id = ?""",
            (playlist_id, track_id, playlist_id),
        )
        await self.conn.commit()
        return True

    async def remove_playlist_track(self, playlist_id: str, track_id: str) -> bool:
        cur = await self.conn.execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?", (playlist_id, track_id)
        )
        await self.conn.commit()
        return cur.rowcount > 0

    async def list_playlists(self, user: str | None = None, playlist_id: str | None = None) -> list[aiosqlite.Row]:
        """Playlists de uma pessoa (user) ou todas (user=None, uso interno/admin)."""
        conditions, params_list = [], []
        if user is not None:
            conditions.append("p.user = ?")
            params_list.append(user)
        if playlist_id is not None:
            conditions.append("p.id = ?")
            params_list.append(playlist_id)
        where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
        params = tuple(params_list)
        return await self._all(
            f"""SELECT p.*, COUNT(pt.track_id) AS track_count,
                      COALESCE(SUM(t.duration_ms), 0) AS duration_ms,
                      COUNT(md.video_id) AS cached_count,
                      SUM(CASE WHEN m.status IN ('matched','manual') THEN 1 ELSE 0 END) AS matched_count,
                      SUM(CASE WHEN m.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                      SUM(CASE WHEN t.enriched = 0 THEN 1 ELSE 0 END) AS unenriched_count
               FROM playlists p
               LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
               LEFT JOIN tracks t ON t.id = pt.track_id
               LEFT JOIN matches m ON m.track_id = pt.track_id
               LEFT JOIN saved_tracks st ON st.track_id = pt.track_id AND st.video_id = m.video_id
               LEFT JOIN media md ON md.video_id = st.video_id
               {where}
               GROUP BY p.id
               -- a que teve música tocada por último vem primeiro (nunca tocada: pela importação)
               ORDER BY COALESCE((SELECT MAX(pl.played_at) FROM plays pl
                                  WHERE pl.playlist_id = p.id AND pl.user = p.user), p.created_at) DESC""",
            params,
        )

    async def get_playlist(self, playlist_id: str, user: str | None = None) -> aiosqlite.Row | None:
        rows = await self.list_playlists(user, playlist_id)
        return rows[0] if rows else None

    async def playlist_tracks(self, playlist_id: str) -> list[aiosqlite.Row]:
        return await self._all(
            TRACK_SELECT
            + " JOIN playlist_tracks pt ON pt.track_id = t.id WHERE pt.playlist_id = ? ORDER BY pt.position",
            (playlist_id,),
        )

    async def playlist_track_ids(self, playlist_id: str) -> list[str]:
        rows = await self._all(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position", (playlist_id,)
        )
        return [r["track_id"] for r in rows]

    async def remove_playlist(self, user: str, playlist_id: str) -> bool:
        """Apaga a playlist da pessoa (as faixas e os áudios continuam existindo)."""
        cur = await self.conn.execute("DELETE FROM playlists WHERE id = ? AND user = ?", (playlist_id, user))
        await self.conn.commit()
        return cur.rowcount > 0

    # ── tracks ─────────────────────────────────────────────────────────────────

    async def get_track(self, track_id: str) -> aiosqlite.Row | None:
        return await self._one(TRACK_SELECT + " WHERE t.id = ?", (track_id,))

    async def get_tracks(self, track_ids: Iterable[str]) -> list[aiosqlite.Row]:
        ids = list(dict.fromkeys(track_ids))
        if not ids:
            return []
        marks = ",".join("?" * len(ids))
        rows = await self._all(TRACK_SELECT + f" WHERE t.id IN ({marks})", ids)
        order = {tid: i for i, tid in enumerate(ids)}
        return sorted(rows, key=lambda r: order[r["id"]])

    async def tracks_to_enrich(self) -> list[str]:
        rows = await self._all("SELECT id FROM tracks WHERE enriched = 0 ORDER BY created_at")
        return [r["id"] for r in rows]

    async def set_track_artwork(self, track_id: str, image: str | None, color: str | None) -> None:
        await self.conn.execute(
            "UPDATE tracks SET image = COALESCE(?, image), color = COALESCE(?, color), enriched = 1 WHERE id = ?",
            (image, color, track_id),
        )
        await self.conn.commit()

    async def search_tracks(self, user: str, query: str, limit: int = 50) -> list[aiosqlite.Row]:
        """Busca na biblioteca da pessoa: faixas das playlists dela ou curtidas por ela
        (resultados de buscas no catálogo não entram)."""
        terms = normalize(query).split()
        if not terms:
            return []
        where = " AND ".join("t.search_text LIKE ?" for _ in terms)
        return await self._all(
            TRACK_SELECT
            + f""" WHERE {where}
                   AND (t.id IN (SELECT pt.track_id FROM playlist_tracks pt
                                 JOIN playlists p ON p.id = pt.playlist_id WHERE p.user = ?)
                        OR t.id IN (SELECT track_id FROM likes WHERE user = ?))
                   ORDER BY t.title LIMIT ?""",
            [f"%{term}%" for term in terms] + [user, user, limit],
        )

    async def save_catalog_tracks(self, candidates: list[dict[str, Any]]) -> list[str]:
        """Registra resultados do YouTube Music como faixas tocáveis (id 'yt_<videoId>'),
        já com o vídeo definido: o stream usa o mesmo caminho das faixas do Spotify."""
        now = time.time()
        ids = [f"yt_{c['video_id']}" for c in candidates]
        await self.conn.executemany(
            """INSERT INTO tracks (id, title, artist, artists, duration_ms, explicit, image, enriched, search_text,
                                   created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
               ON CONFLICT(id) DO UPDATE SET artists = COALESCE(tracks.artists, excluded.artists)""",
            [(tid, c["title"], c.get("artist") or "", json.dumps(c["artists"]) if c.get("artists") else None,
              (c["duration"] * 1000) if c.get("duration") else None,
              int(bool(c.get("explicit"))), c.get("thumbnail"), normalize(f"{c['title']} {c.get('artist') or ''}"), now)
             for tid, c in zip(ids, candidates)],
        )
        await self.conn.executemany(
            """INSERT INTO matches (track_id, status, video_id, video_title, video_artist, video_duration,
                                    album, thumbnail, score, candidates, updated_at)
               VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, NULL, '[]', ?)
               ON CONFLICT(track_id) DO NOTHING""",
            [(tid, c["video_id"], c["title"], c.get("artist"), c.get("duration"), c.get("album"),
              c.get("thumbnail"), now) for tid, c in zip(ids, candidates)],
        )
        await self.conn.commit()
        return ids

    async def tracks_without_color(self, track_ids: list[str]) -> list[aiosqlite.Row]:
        if not track_ids:
            return []
        marks = ",".join("?" * len(track_ids))
        return await self._all(f"SELECT id, image FROM tracks WHERE color IS NULL AND id IN ({marks})", track_ids)

    # ── matches ────────────────────────────────────────────────────────────────

    async def pending_matches(self) -> list[str]:
        rows = await self._all("SELECT track_id FROM matches WHERE status = 'pending' ORDER BY updated_at")
        return [r["track_id"] for r in rows]

    async def get_match(self, track_id: str) -> aiosqlite.Row | None:
        return await self._one("SELECT * FROM matches WHERE track_id = ?", (track_id,))

    async def save_match(self, track_id: str, status: str, best: dict[str, Any] | None,
                         candidates: list[dict[str, Any]], error: str | None = None) -> None:
        best = best or {}
        await self.conn.execute(
            """INSERT INTO matches (track_id, status, video_id, video_title, video_artist, video_duration,
                                    album, thumbnail, score, candidates, error, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(track_id) DO UPDATE SET status=excluded.status, video_id=excluded.video_id,
                 video_title=excluded.video_title, video_artist=excluded.video_artist,
                 video_duration=excluded.video_duration, album=excluded.album,
                 thumbnail=excluded.thumbnail, score=excluded.score,
                 candidates=excluded.candidates, error=excluded.error, updated_at=excluded.updated_at""",
            (track_id, status, best.get("video_id"), best.get("title"), best.get("artist"),
             best.get("duration"), best.get("album"), best.get("thumbnail"), best.get("score"),
             json.dumps(candidates, ensure_ascii=False), error, time.time()),
        )
        await self.conn.commit()

    async def track_ids_for_video(self, video_id: str) -> list[str]:
        """Faixas que pediram esse vídeo (tocaram/baixaram) e ainda usam ele como versão."""
        rows = await self._all(
            """SELECT st.track_id FROM saved_tracks st
               JOIN matches m ON m.track_id = st.track_id AND m.video_id = st.video_id
               WHERE st.video_id = ?""",
            (video_id,),
        )
        return [r["track_id"] for r in rows]

    async def mark_saved(self, track_id: str, video_id: str) -> bool:
        """A faixa foi tocada/baixada com esse vídeo. True se é novidade."""
        cur = await self.conn.execute(
            """INSERT INTO saved_tracks (track_id, video_id, saved_at) VALUES (?, ?, ?)
               ON CONFLICT(track_id) DO UPDATE SET video_id = excluded.video_id, saved_at = excluded.saved_at
               WHERE saved_tracks.video_id != excluded.video_id""",
            (track_id, video_id, time.time()),
        )
        await self.conn.commit()
        return cur.rowcount > 0

    async def move_saved(self, track_id: str, video_id: str) -> None:
        """Trocou a versão de uma faixa salva: continua salva, agora com o vídeo novo."""
        await self.conn.execute(
            "UPDATE saved_tracks SET video_id = ?, saved_at = ? WHERE track_id = ?",
            (video_id, time.time(), track_id),
        )
        await self.conn.commit()

    # ── media (áudio no storagebox) ────────────────────────────────────────────

    async def get_media(self, video_id: str) -> aiosqlite.Row | None:
        return await self._one("SELECT * FROM media WHERE video_id = ?", (video_id,))

    async def save_media(self, video_id: str, path: str, size: int, mime: str,
                         codec: str | None, bitrate: float | None, owner: str | None = None) -> None:
        await self.conn.execute(
            """INSERT INTO media (video_id, path, size, mime, codec, bitrate, created_at, owner)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(video_id) DO UPDATE SET path=excluded.path, size=excluded.size,
                 mime=excluded.mime, codec=excluded.codec, bitrate=excluded.bitrate,
                 owner=COALESCE(media.owner, excluded.owner)""",
            (video_id, path, size, mime, codec, bitrate, time.time(), owner),
        )
        await self.conn.commit()

    async def delete_media(self, video_id: str) -> None:
        # áudio apagado: as faixas que usavam ele deixam de estar salvas
        await self.conn.execute("DELETE FROM media WHERE video_id = ?", (video_id,))
        await self.conn.execute("DELETE FROM saved_tracks WHERE video_id = ?", (video_id,))
        await self.conn.commit()

    async def touch_media(self, video_id: str) -> None:
        await self.conn.execute("UPDATE media SET last_played = ? WHERE video_id = ?", (time.time(), video_id))
        await self.conn.commit()

    async def count_media_play(self, video_id: str) -> None:
        await self.conn.execute("UPDATE media SET play_count = play_count + 1 WHERE video_id = ?", (video_id,))
        await self.conn.commit()

    async def media_stats(self) -> aiosqlite.Row:
        row = await self._one("SELECT COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM media")
        assert row is not None
        return row

    async def loose_recent(self, user: str, limit: int) -> list[str]:
        """Últimas tocadas pela pessoa que não estão em playlist dela nem nas curtidas."""
        rows = await self._all(
            """SELECT pl.track_id, MAX(pl.played_at) AS last FROM plays pl
               WHERE pl.user = ?
                 AND pl.track_id NOT IN (SELECT pt.track_id FROM playlist_tracks pt
                                         JOIN playlists p ON p.id = pt.playlist_id WHERE p.user = ?)
                 AND pl.track_id NOT IN (SELECT track_id FROM likes WHERE user = ?)
               GROUP BY pl.track_id ORDER BY last DESC LIMIT ?""",
            (user, user, user, limit),
        )
        return [r["track_id"] for r in rows]

    async def library_tracks(self, user: str) -> list[aiosqlite.Row]:
        """Todas as músicas da pessoa: das playlists dela e curtidas (salvas ou não)."""
        return await self._all(
            TRACK_SELECT
            + """ WHERE t.id IN (SELECT pt.track_id FROM playlist_tracks pt
                                JOIN playlists p ON p.id = pt.playlist_id WHERE p.user = ?)
                     OR t.id IN (SELECT track_id FROM likes WHERE user = ?)
                  ORDER BY t.title COLLATE NOCASE""",
            (user, user),
        )

    async def playlist_cached_counts(self, user: str) -> dict[str, int]:
        rows = await self._all(
            """SELECT p.id, COUNT(md.video_id) AS cached FROM playlists p
               LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
               LEFT JOIN matches m ON m.track_id = pt.track_id
               LEFT JOIN saved_tracks st ON st.track_id = pt.track_id AND st.video_id = m.video_id
               LEFT JOIN media md ON md.video_id = st.video_id
               WHERE p.user = ? GROUP BY p.id""",
            (user,),
        )
        return {r["id"]: r["cached"] for r in rows}

    async def playlist_available_ids(self, playlist_ids: list[str]) -> dict[str, list[str]]:
        """Faixas de cada playlist que dá para tocar/baixar (fora as que não achamos no YouTube)."""
        if not playlist_ids:
            return {}
        marks = ",".join("?" * len(playlist_ids))
        rows = await self._all(
            f"""SELECT pt.playlist_id, pt.track_id FROM playlist_tracks pt
                LEFT JOIN matches m ON m.track_id = pt.track_id
                WHERE pt.playlist_id IN ({marks})
                  AND (m.video_id IS NOT NULL OR m.status IS NULL OR m.status = 'pending')
                ORDER BY pt.playlist_id, pt.position""",
            playlist_ids,
        )
        result: dict[str, list[str]] = {}
        for r in rows:
            result.setdefault(r["playlist_id"], []).append(r["track_id"])
        return result

    async def playlist_track_map(self, user: str) -> dict[str, list[str]]:
        rows = await self._all(
            """SELECT pt.playlist_id, pt.track_id FROM playlist_tracks pt
               JOIN playlists p ON p.id = pt.playlist_id WHERE p.user = ?""",
            (user,),
        )
        result: dict[str, list[str]] = {}
        for r in rows:
            result.setdefault(r["playlist_id"], []).append(r["track_id"])
        return result

    async def people_overview(self) -> dict[str, dict[str, Any]]:
        """Por pessoa: espaço ocupado (downloads dela), playlists, curtidas e último play."""
        people: dict[str, dict[str, Any]] = {}

        def person(name: str) -> dict[str, Any]:
            return people.setdefault(name, {"files": 0, "bytes": 0, "playlists": 0, "likes": 0, "last_played": None})

        for row in await self._all(
            "SELECT owner, COUNT(*) AS files, SUM(size) AS bytes FROM media WHERE owner IS NOT NULL GROUP BY owner"
        ):
            person(row["owner"]).update(files=row["files"], bytes=row["bytes"] or 0)
        for row in await self._all("SELECT user, COUNT(*) AS n FROM playlists WHERE user IS NOT NULL GROUP BY user"):
            person(row["user"])["playlists"] = row["n"]
        for row in await self._all("SELECT user, COUNT(*) AS n FROM likes GROUP BY user"):
            person(row["user"])["likes"] = row["n"]
        for row in await self._all("SELECT user, MAX(played_at) AS last FROM plays GROUP BY user"):
            person(row["user"])["last_played"] = row["last"]
        return people

    async def media_owned_by(self, owner: str, limit: int = 50) -> list[aiosqlite.Row]:
        """Últimas músicas que a pessoa salvou no servidor (para a tela de Acessos)."""
        return await self._all(
            TRACK_SELECT + """ WHERE md.owner = ? AND t.id = (
                   SELECT st2.track_id FROM saved_tracks st2
                   JOIN matches m2 ON m2.track_id = st2.track_id AND m2.video_id = st2.video_id
                   WHERE st2.video_id = md.video_id ORDER BY st2.saved_at LIMIT 1)
               ORDER BY md.created_at DESC LIMIT ?""",
            (owner, limit),
        )

    # ── cores de capa ──────────────────────────────────────────────────────────

    async def get_color(self, url: str) -> tuple[bool, str | None]:
        row = await self._one("SELECT color FROM image_colors WHERE url = ?", (url,))
        return (row is not None, row["color"] if row else None)

    async def set_color(self, url: str, color: str | None) -> None:
        await self.conn.execute("INSERT OR REPLACE INTO image_colors (url, color) VALUES (?, ?)", (url, color))
        await self.conn.commit()

    # ── acessos (tokens gerados pelo admin) ────────────────────────────────────

    async def create_access_token(self, name: str, token_hash: str, hint: str, created_by: str) -> int:
        cur = await self.conn.execute(
            "INSERT INTO access_tokens (name, token_hash, hint, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
            (name, token_hash, hint, created_by, time.time()),
        )
        await self.conn.commit()
        return int(cur.lastrowid or 0)

    async def find_access_token(self, token_hash: str) -> aiosqlite.Row | None:
        return await self._one(
            "SELECT * FROM access_tokens WHERE token_hash = ? AND revoked_at IS NULL", (token_hash,)
        )

    async def list_access_tokens(self) -> list[aiosqlite.Row]:
        return await self._all("SELECT * FROM access_tokens WHERE revoked_at IS NULL ORDER BY created_at DESC")

    async def revoke_access_token(self, token_id: int) -> bool:
        cur = await self.conn.execute(
            "UPDATE access_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", (time.time(), token_id)
        )
        await self.conn.commit()
        return cur.rowcount > 0

    async def revoke_tokens_of(self, name: str) -> list[int]:
        rows = await self._all("SELECT id FROM access_tokens WHERE name = ? AND revoked_at IS NULL", (name,))
        await self.conn.execute(
            "UPDATE access_tokens SET revoked_at = ? WHERE name = ? AND revoked_at IS NULL", (time.time(), name)
        )
        await self.conn.commit()
        return [r["id"] for r in rows]

    async def delete_person_data(self, name: str) -> None:
        """Apaga a biblioteca da pessoa (playlists dela, curtidas, histórico).
        Playlists que ninguém mais tem somem junto."""
        await self.conn.execute("DELETE FROM playlists WHERE user = ?", (name,))
        await self.conn.execute("DELETE FROM likes WHERE user = ?", (name,))
        await self.conn.execute("DELETE FROM followed_artists WHERE user = ?", (name,))
        await self.conn.execute("DELETE FROM plays WHERE user = ?", (name,))
        await self.conn.execute("DELETE FROM player_state WHERE user = ?", (name,))
        await self.conn.commit()

    async def media_of(self, owner: str) -> list[aiosqlite.Row]:
        return await self._all("SELECT video_id, path, size FROM media WHERE owner = ?", (owner,))

    async def transfer_media(self, from_owner: str, to_owner: str) -> None:
        await self.conn.execute("UPDATE media SET owner = ? WHERE owner = ?", (to_owner, from_owner))
        await self.conn.commit()

    async def unused_media(self, track_ids: list[str]) -> list[aiosqlite.Row]:
        """Áudios dessas faixas que não estão em nenhuma playlist de ninguém nem
        nas curtidas: dá para apagar sem quebrar a biblioteca de outra pessoa."""
        if not track_ids:
            return []
        marks = ",".join("?" * len(track_ids))
        return await self._all(
            f"""SELECT md.video_id, md.path, md.size FROM media md
                WHERE md.video_id IN (SELECT video_id FROM matches WHERE track_id IN ({marks}))
                  AND NOT EXISTS (
                    SELECT 1 FROM matches m2
                    WHERE m2.video_id = md.video_id AND (
                      m2.track_id IN (SELECT track_id FROM playlist_tracks)
                      OR m2.track_id IN (SELECT track_id FROM likes)))""",
            track_ids,
        )

    async def touch_access_token(self, token_id: int) -> None:
        await self.conn.execute("UPDATE access_tokens SET last_used_at = ? WHERE id = ?", (time.time(), token_id))
        await self.conn.commit()

    # ── curtidas / histórico (por usuário do token) ────────────────────────────

    async def set_like(self, user: str, track_id: str, liked: bool) -> None:
        if liked:
            await self.conn.execute(
                "INSERT OR IGNORE INTO likes (user, track_id, created_at) VALUES (?, ?, ?)",
                (user, track_id, time.time()),
            )
        else:
            await self.conn.execute("DELETE FROM likes WHERE user = ? AND track_id = ?", (user, track_id))
        await self.conn.commit()

    # ── artistas seguidos ──────────────────────────────────────────────────────

    async def follow_artist(self, user: str, artist_id: str, name: str, thumbnail: str | None) -> None:
        """Segue (ou atualiza nome/foto, mantendo a data em que começou a seguir)."""
        await self.conn.execute(
            """INSERT INTO followed_artists (user, artist_id, name, thumbnail, created_at) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(user, artist_id) DO UPDATE SET name = excluded.name, thumbnail = excluded.thumbnail""",
            (user, artist_id, name, thumbnail, time.time()),
        )
        await self.conn.commit()

    async def unfollow_artist(self, user: str, artist_id: str) -> None:
        await self.conn.execute("DELETE FROM followed_artists WHERE user = ? AND artist_id = ?", (user, artist_id))
        await self.conn.commit()

    async def is_following(self, user: str, artist_id: str) -> bool:
        return await self._one(
            "SELECT 1 FROM followed_artists WHERE user = ? AND artist_id = ?", (user, artist_id)
        ) is not None

    async def followed_artists(self, user: str) -> list[aiosqlite.Row]:
        return await self._all(
            "SELECT artist_id, name, thumbnail, created_at FROM followed_artists WHERE user = ? ORDER BY created_at DESC",
            (user,),
        )

    # ── estado do player (última coisa que a pessoa ouvia) ─────────────────────

    async def get_player_state(self, user: str) -> tuple[dict[str, Any], float] | None:
        row = await self._one("SELECT state, updated_at FROM player_state WHERE user = ?", (user,))
        if row is None:
            return None
        try:
            return json.loads(row["state"]), row["updated_at"]
        except ValueError:
            return None

    async def save_player_state(self, user: str, state: dict[str, Any]) -> float:
        now = time.time()
        await self.conn.execute(
            """INSERT INTO player_state (user, state, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(user) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at""",
            (user, json.dumps(state), now),
        )
        await self.conn.commit()
        return now

    async def liked_ids(self, user: str) -> set[str]:
        rows = await self._all("SELECT track_id FROM likes WHERE user = ?", (user,))
        return {r["track_id"] for r in rows}

    async def liked_tracks(self, user: str) -> list[aiosqlite.Row]:
        return await self._all(
            TRACK_SELECT + " JOIN likes l ON l.track_id = t.id WHERE l.user = ? ORDER BY l.created_at DESC",
            (user,),
        )

    async def add_play(self, user: str, track_id: str, playlist_id: str | None) -> None:
        await self.conn.execute(
            "INSERT INTO plays (user, track_id, playlist_id, played_at) VALUES (?, ?, ?, ?)",
            (user, track_id, playlist_id, time.time()),
        )
        await self.conn.commit()

    async def recent_tracks(self, user: str, limit: int = 30) -> list[aiosqlite.Row]:
        rows = await self._all(
            """SELECT track_id, MAX(played_at) AS last FROM plays WHERE user = ?
               GROUP BY track_id ORDER BY last DESC LIMIT ?""",
            (user, limit),
        )
        return await self.get_tracks(r["track_id"] for r in rows)

    async def recent_playlist_ids(self, user: str, limit: int = 8) -> list[str]:
        rows = await self._all(
            """SELECT playlist_id, MAX(played_at) AS last FROM plays
               WHERE user = ? AND playlist_id IS NOT NULL
               GROUP BY playlist_id ORDER BY last DESC LIMIT ?""",
            (user, limit),
        )
        return [r["playlist_id"] for r in rows]
