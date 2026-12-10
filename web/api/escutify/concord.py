"""Música no Concord (app do Windows): fila única, acessos e quem transmite o bot na call.

O bot é um usuário comum do Concord ("Escutify") que entra na call. Quem transmite é o app
do Windows de uma das pessoas que estão na call (o anfitrião): ele lê o estado daqui, toca o
stream de sempre (`/api/tracks/{id}/stream`) e repassa o Opus para a chamada, sem reconverter.
Se esse app sair, outro app na mesma call assume e continua do ponto em que parou.

Quem é quem: além do token do Escutify (o da conta do Concord), cada pedido traz a chave do
Concord da pessoa em `X-Concord-Key`. O Escutify confere a chave no `/api/me` do Concord
(nome e se é admin) e guarda o resultado só em memória, pelo hash, por 60 s. Os papéis ficam
aqui, no Escutify:
- ouvinte: todo mundo (ouvir não passa por aqui: o bot é só mais uma pessoa na call);
- dj: buscar, pôr na fila, mudar a ordem, tirar da fila, pausar e pular;
- admin: o que o DJ faz + tirar o bot da call (a fila zera), trazer o bot para outro canal e
  dar/tirar DJ. O admin do Concord é sempre admin aqui e é quem nomeia admins e configura o bot.

A fila é uma só por conta do Escutify (o bot é um usuário só no Concord, então está em um
canal por vez), em ordem de chegada.

GET    /api/concord/state?since=N          estado (espera até 25 s por mudança depois de N)
POST   /api/concord/queue                  {track_id, channel} põe no fim (começa se parado)
POST   /api/concord/queue/move             {entry, index} muda a posição
DELETE /api/concord/queue/{entry}          tira da fila (a que toca = pular)
POST   /api/concord/control                {action: pause|resume|skip}
POST   /api/concord/stop                   tira o bot da call e zera a fila (admin)
POST   /api/concord/channel                {channel} leva o bot para outro canal (admin)
GET    /api/concord/roles                  papéis dados (admin)
PUT    /api/concord/roles/{person}         {role: listener|dj|admin}
GET    /api/concord/bot                    bot configurado? (admin do Concord)
PUT    /api/concord/bot                    {key} chave do login do bot no Concord (admin do Concord)
POST   /api/concord/host                   {channel} assumir a transmissão (devolve a chave do bot)
POST   /api/concord/host/beat              {session, entry, position_ms, channel?} sinal de vida
POST   /api/concord/host/ended             {session, entry, error?} a música acabou (ou falhou)
POST   /api/concord/host/release           {session, reason} parei de transmitir
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import secrets
import time
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

log = logging.getLogger("escutify.concord")

# o anfitrião manda sinal a cada 2 s; 10 s sem sinal e outro app na call assume
LEASE = 10.0
# fila vazia por 5 min: o bot sai da call
IDLE = 5 * 60.0
# ninguém transmitindo por 3 min (ninguém com o app na call): a sala fecha
ORPHAN = 3 * 60.0
# long-poll do estado
WAIT = 25.0
QUEUE_MAX = 200
AUTH_TTL = 60.0
AUTH_FAIL_TTL = 10.0
# posição salva no disco no máximo a cada 15 s (o resto vai em memória)
SAVE_EVERY = 15.0

SCHEMA = """
CREATE TABLE IF NOT EXISTS concord_rooms (
    owner       TEXT PRIMARY KEY,
    data        TEXT NOT NULL,
    updated_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS concord_roles (
    owner       TEXT NOT NULL,
    person      TEXT NOT NULL,
    role        TEXT NOT NULL,
    granted_by  TEXT,
    granted_at  REAL NOT NULL,
    PRIMARY KEY (owner, person)
);
CREATE TABLE IF NOT EXISTS concord_bot (
    owner       TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    key         TEXT NOT NULL,
    set_by      TEXT,
    set_at      REAL NOT NULL
);
"""

RANK = {"listener": 0, "dj": 1, "admin": 2}


def error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def now_ms() -> int:
    return int(time.time() * 1000)


# ── estado ────────────────────────────────────────────────────────────────────

@dataclass
class Entry:
    id: int
    track: dict[str, Any]
    by: str
    at: int

    def as_dict(self) -> dict[str, Any]:
        return {"entry": self.id, "track": self.track, "by": self.by, "at": self.at}


@dataclass
class Room:
    owner: str
    rev: int = 0
    channel: int | None = None
    queue: list[Entry] = field(default_factory=list)
    current: Entry | None = None
    # posição da música atual: `position_ms` no instante `position_at` (time.time())
    position_ms: int = 0
    position_at: float = 0.0
    paused: bool = False
    host_id: str | None = None
    host_session: str | None = None
    host_name: str | None = None
    host_until: float = 0.0
    next_id: int = 1
    idle_since: float | None = None
    orphan_since: float | None = None
    error: dict[str, Any] | None = None
    saved_at: float = 0.0
    dirty: bool = False
    changed: asyncio.Event = field(default_factory=asyncio.Event)

    def position(self, now: float | None = None) -> int:
        """Onde a música está agora. Parada (pausa ou ninguém transmitindo) não anda."""
        if self.current is None:
            return 0
        if self.paused or self.host_id is None:
            return self.position_ms
        now = time.time() if now is None else now
        pos = self.position_ms + int((now - self.position_at) * 1000)
        duration = self.current.track.get("duration_ms") or 0
        return min(pos, duration) if duration else pos

    def freeze(self, now: float) -> None:
        self.position_ms = self.position(now)
        self.position_at = now

    def clear_host(self) -> None:
        self.host_id = self.host_session = self.host_name = None
        self.host_until = 0.0

    def advance(self, now: float) -> None:
        self.current = self.queue.pop(0) if self.queue else None
        self.position_ms = 0
        self.position_at = now
        self.paused = False

    def reset(self) -> None:
        """Bot fora da call, fila zerada."""
        self.channel = None
        self.queue.clear()
        self.current = None
        self.position_ms = 0
        self.paused = False
        self.clear_host()
        self.idle_since = self.orphan_since = None

    def bump(self) -> None:
        self.rev += 1
        self.dirty = True
        self.changed.set()
        self.changed = asyncio.Event()

    def to_json(self) -> str:
        return json.dumps({
            "rev": self.rev, "channel": self.channel,
            "queue": [e.__dict__ for e in self.queue],
            "current": self.current.__dict__ if self.current else None,
            "position_ms": self.position(), "paused": self.paused,
            "host_id": self.host_id, "host_session": self.host_session, "host_name": self.host_name,
            "host_until": self.host_until, "next_id": self.next_id, "error": self.error,
        })

    @classmethod
    def from_json(cls, owner: str, raw: str) -> Room:
        d = json.loads(raw)
        now = time.time()
        room = cls(owner=owner, rev=int(d.get("rev", 0)), channel=d.get("channel"),
                   queue=[Entry(**e) for e in d.get("queue", [])],
                   current=Entry(**d["current"]) if d.get("current") else None,
                   position_ms=int(d.get("position_ms", 0)), position_at=now,
                   paused=bool(d.get("paused")), next_id=int(d.get("next_id", 1)), error=d.get("error"))
        # o anfitrião continua valendo depois de reiniciar a API (ele manda sinal a cada 2 s)
        if d.get("host_session") and float(d.get("host_until", 0)) > now:
            room.host_id, room.host_session, room.host_name = d["host_id"], d["host_session"], d["host_name"]
            room.host_until = now + LEASE
        return room


@dataclass(frozen=True)
class Person:
    name: str
    admin: bool


@dataclass(frozen=True)
class Caller:
    owner: str
    name: str
    concord_admin: bool
    role: str

    def at_least(self, role: str) -> bool:
        return RANK[self.role] >= RANK[role]


class ConcordHub:
    def __init__(self, db: Any, http: httpx.AsyncClient, concord_url: str):
        self.db = db
        self.http = http
        self.concord_url = concord_url.rstrip("/")
        self.rooms: dict[str, Room] = {}
        # dono → pessoa → (papel, quem deu, quando)
        self.roles: dict[str, dict[str, tuple[str, str | None, float]]] = {}
        # dono → (nome do bot no Concord, chave)
        self.bots: dict[str, tuple[str, str]] = {}
        self._auth: dict[str, tuple[float, Person | None]] = {}
        self._task: asyncio.Task | None = None

    # ── vida ──

    async def start(self) -> None:
        await self.db.conn.executescript(SCHEMA)
        await self.db.conn.commit()
        async with self.db.conn.execute("SELECT owner, data FROM concord_rooms") as cur:
            for row in await cur.fetchall():
                try:
                    self.rooms[row["owner"]] = Room.from_json(row["owner"], row["data"])
                except (ValueError, KeyError, TypeError) as exc:
                    log.warning("sala do Concord de '%s' ilegível: %s", row["owner"], exc)
        async with self.db.conn.execute("SELECT owner, person, role, granted_by, granted_at FROM concord_roles") as cur:
            for row in await cur.fetchall():
                self.roles.setdefault(row["owner"], {})[row["person"]] = (row["role"], row["granted_by"], row["granted_at"])
        async with self.db.conn.execute("SELECT owner, name, key FROM concord_bot") as cur:
            for row in await cur.fetchall():
                self.bots[row["owner"]] = (row["name"], row["key"])
        self._task = asyncio.create_task(self._tick_loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        for room in self.rooms.values():
            await self._save(room)

    def room(self, owner: str) -> Room:
        room = self.rooms.get(owner)
        if room is None:
            room = self.rooms[owner] = Room(owner=owner)
        return room

    async def _save(self, room: Room) -> None:
        await self.db.conn.execute(
            "INSERT OR REPLACE INTO concord_rooms (owner, data, updated_at) VALUES (?, ?, ?)",
            (room.owner, room.to_json(), time.time()),
        )
        await self.db.conn.commit()
        room.saved_at = time.time()
        room.dirty = False

    async def commit(self, room: Room) -> None:
        room.bump()
        await self._save(room)

    async def _tick_loop(self) -> None:
        while True:
            await asyncio.sleep(1.0)
            try:
                await self.tick(time.time())
            except Exception:  # noqa: BLE001 — o relógio da sala não pode morrer
                log.exception("relógio das salas do Concord")

    async def tick(self, now: float) -> None:
        """Anfitrião sumiu, fila vazia há muito tempo, sala sem ninguém transmitindo."""
        for room in list(self.rooms.values()):
            changed = False
            if room.host_id is not None and room.host_until < now:
                log.info("concord[%s]: %s parou de transmitir (sem sinal)", room.owner, room.host_name)
                # a música parou no último ponto que o anfitrião informou
                room.clear_host()
                changed = True
            if room.channel is not None:
                if room.current is None and not room.queue:
                    room.idle_since = room.idle_since or now
                    if now - room.idle_since >= IDLE:
                        log.info("concord[%s]: fila vazia há %d min, o bot sai", room.owner, IDLE // 60)
                        room.reset()
                        changed = True
                else:
                    room.idle_since = None
                if room.channel is not None and room.host_id is None:
                    room.orphan_since = room.orphan_since or now
                    if now - room.orphan_since >= ORPHAN:
                        log.info("concord[%s]: ninguém transmitindo, a sala fecha", room.owner)
                        room.reset()
                        changed = True
                else:
                    room.orphan_since = None
            if changed:
                await self.commit(room)
            elif room.dirty and now - room.saved_at >= SAVE_EVERY:
                await self._save(room)

    # ── quem é quem ──

    async def person(self, key: str) -> Person | None:
        digest = hashlib.sha256(key.encode()).hexdigest()
        hit = self._auth.get(digest)
        now = time.monotonic()
        if hit and hit[0] > now:
            return hit[1]
        try:
            r = await self.http.get(f"{self.concord_url}/api/me", headers={"Authorization": f"Bearer {key}"}, timeout=10.0)
        except httpx.HTTPError:
            raise error(503, "concord_offline", "Não consegui falar com o Concord. Tente de novo.") from None
        if r.status_code in (401, 403):
            person = None
        elif r.status_code == 200:
            data = r.json()
            person = Person(str(data["name"]), bool(data.get("admin")))
        else:
            raise error(503, "concord_offline", "Não consegui falar com o Concord. Tente de novo.")
        if len(self._auth) > 500:
            self._auth = {k: v for k, v in self._auth.items() if v[0] > now}
        self._auth[digest] = (now + (AUTH_TTL if person else AUTH_FAIL_TTL), person)
        return person

    def role_of(self, owner: str, person: Person) -> str:
        if person.admin:
            return "admin"
        return self.roles.get(owner, {}).get(person.name, ("listener", None, 0.0))[0]

    async def set_role(self, owner: str, person: str, role: str, by: str) -> None:
        roles = self.roles.setdefault(owner, {})
        if role == "listener":
            roles.pop(person, None)
            await self.db.conn.execute("DELETE FROM concord_roles WHERE owner = ? AND person = ?", (owner, person))
        else:
            now = time.time()
            roles[person] = (role, by, now)
            await self.db.conn.execute(
                "INSERT OR REPLACE INTO concord_roles (owner, person, role, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)",
                (owner, person, role, by, now),
            )
        await self.db.conn.commit()

    async def set_bot(self, owner: str, name: str, key: str, by: str) -> None:
        self.bots[owner] = (name, key)
        await self.db.conn.execute(
            "INSERT OR REPLACE INTO concord_bot (owner, name, key, set_by, set_at) VALUES (?, ?, ?, ?, ?)",
            (owner, name, key, by, time.time()),
        )
        await self.db.conn.commit()

    # ── o que o app recebe ──

    def state(self, room: Room, caller: Caller) -> dict[str, Any]:
        now = time.time()
        bot = self.bots.get(room.owner)
        return {
            "rev": room.rev,
            "me": {"name": caller.name, "role": caller.role, "concord_admin": caller.concord_admin},
            "bot": {"name": bot[0]} if bot else None,
            "channel": room.channel,
            "host": {"id": room.host_id, "name": room.host_name} if room.host_id else None,
            "current": None if room.current is None else {
                **room.current.as_dict(), "position_ms": room.position(now), "paused": room.paused,
            },
            "queue": [e.as_dict() for e in room.queue],
            "error": room.error,
        }


def hub_of(request: Request) -> ConcordHub:
    return request.app.state.concord


async def caller(request: Request) -> Caller:
    from .main import current_identity  # main registra este router: import tardio

    identity = await current_identity(request)
    key = request.headers.get("x-concord-key", "").strip()
    if not key:
        raise error(401, "concord_unauthorized", "Entre no Concord para usar a música.")
    hub = hub_of(request)
    person = await hub.person(key)
    if person is None:
        raise error(401, "concord_unauthorized", "Chave do Concord inválida ou revogada.")
    return Caller(identity.user, person.name, person.admin, hub.role_of(identity.user, person))


def need(c: Caller, role: str) -> None:
    if not c.at_least(role):
        if role == "dj":
            raise error(403, "forbidden", "Você não tem acesso para escolher músicas. Peça a um admin do Escutify.")
        raise error(403, "forbidden", "Só um admin do Escutify pode fazer isso.")


router = APIRouter(prefix="/api/concord")


# ── estado ────────────────────────────────────────────────────────────────────

@router.get("/state")
async def get_state(request: Request, since: int = -1, c: Caller = Depends(caller)) -> dict[str, Any]:
    hub = hub_of(request)
    room = hub.room(c.owner)
    if room.rev <= since:
        event = room.changed
        try:
            await asyncio.wait_for(event.wait(), timeout=WAIT)
        except asyncio.TimeoutError:
            pass
    # o papel pode ter mudado enquanto esperava
    c = Caller(c.owner, c.name, c.concord_admin, hub.role_of(c.owner, Person(c.name, c.concord_admin)))
    return hub.state(room, c)


# ── fila e controles (DJ) ─────────────────────────────────────────────────────

class AddBody(BaseModel):
    track_id: str = Field(min_length=1, max_length=200)
    # canal de voz de quem pede: o bot entra nele se estiver parado
    channel: int | None = None


class MoveBody(BaseModel):
    entry: int
    index: int = Field(ge=0)


class ControlBody(BaseModel):
    action: Literal["pause", "resume", "skip"]


class ChannelBody(BaseModel):
    channel: int


def _track(s: Any, row: Any) -> dict[str, Any]:
    t = s.library.track_json(row)
    return {k: t[k] for k in ("id", "title", "artist", "duration_ms", "image", "image_small")}


@router.post("/queue", status_code=201)
async def add(body: AddBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "dj")
    hub = hub_of(request)
    s = request.app.state.svc
    row = await s.db.get_track(body.track_id)
    if row is None:
        raise error(404, "not_found", "Música não encontrada.")
    track = _track(s, row)
    room = hub.room(c.owner)
    if len(room.queue) >= QUEUE_MAX:
        raise error(400, "queue_full", f"A fila já tem {QUEUE_MAX} músicas.")
    if room.channel is None:
        if body.channel is None:
            raise error(400, "not_in_voice", "Entre num canal de voz para tocar.")
        room.channel = body.channel
    now = time.time()
    entry = Entry(room.next_id, track, c.name, now_ms())
    room.next_id += 1
    room.queue.append(entry)
    if room.current is None:
        room.advance(now)
    room.error = None
    log.info("concord[%s]: %s pôs '%s' na fila", c.owner, c.name, track["title"])
    await hub.commit(room)
    return hub.state(room, c)


@router.post("/queue/move")
async def move(body: MoveBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "dj")
    hub = hub_of(request)
    room = hub.room(c.owner)
    at = next((i for i, e in enumerate(room.queue) if e.id == body.entry), None)
    if at is None:
        raise error(404, "not_found", "Essa música não está mais na fila.")
    entry = room.queue.pop(at)
    room.queue.insert(min(body.index, len(room.queue)), entry)
    await hub.commit(room)
    return hub.state(room, c)


@router.delete("/queue/{entry_id}")
async def remove(entry_id: int, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "dj")
    hub = hub_of(request)
    room = hub.room(c.owner)
    if room.current is not None and room.current.id == entry_id:
        room.advance(time.time())
    else:
        before = len(room.queue)
        room.queue = [e for e in room.queue if e.id != entry_id]
        if len(room.queue) == before:
            raise error(404, "not_found", "Essa música não está mais na fila.")
    await hub.commit(room)
    return hub.state(room, c)


@router.post("/control")
async def control(body: ControlBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "dj")
    hub = hub_of(request)
    room = hub.room(c.owner)
    if room.current is None:
        raise error(409, "nothing_playing", "Nada tocando.")
    now = time.time()
    if body.action == "skip":
        room.advance(now)
    elif body.action == "pause" and not room.paused:
        room.freeze(now)
        room.paused = True
    elif body.action == "resume" and room.paused:
        room.position_at = now
        room.paused = False
    await hub.commit(room)
    return hub.state(room, c)


@router.post("/stop")
async def stop(request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "admin")
    hub = hub_of(request)
    room = hub.room(c.owner)
    room.reset()
    room.error = None
    log.info("concord[%s]: %s tirou o bot da call", c.owner, c.name)
    await hub.commit(room)
    return hub.state(room, c)


@router.post("/channel")
async def bring(body: ChannelBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    """Leva o bot para outro canal: quem transmite passa a ser um app desse canal."""
    need(c, "admin")
    hub = hub_of(request)
    room = hub.room(c.owner)
    if room.channel != body.channel:
        room.freeze(time.time())
        room.channel = body.channel
        room.clear_host()
        await hub.commit(room)
    return hub.state(room, c)


# ── papéis ────────────────────────────────────────────────────────────────────

class RoleBody(BaseModel):
    role: Literal["listener", "dj", "admin"]


@router.get("/roles")
async def roles(request: Request, c: Caller = Depends(caller)) -> list[dict[str, Any]]:
    need(c, "admin")
    hub = hub_of(request)
    return [{"name": name, "role": role, "granted_by": by, "granted_at": int(at * 1000)}
            for name, (role, by, at) in sorted(hub.roles.get(c.owner, {}).items())]


@router.put("/roles/{person}")
async def set_role(person: str, body: RoleBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    need(c, "admin")
    hub = hub_of(request)
    person = person.strip()
    if not person or len(person) > 64:
        raise error(400, "invalid", "Nome inválido.")
    current = hub.roles.get(c.owner, {}).get(person, ("listener", None, 0.0))[0]
    # admin do Escutify dá e tira DJ; nomear ou tirar admin é só com o admin do Concord
    if (body.role == "admin" or current == "admin") and not c.concord_admin:
        raise error(403, "forbidden", "Só o admin do Concord nomeia admins do Escutify.")
    if person == c.name and not c.concord_admin:
        raise error(403, "forbidden", "Você não pode mudar o próprio acesso.")
    await hub.set_role(c.owner, person, body.role, c.name)
    log.info("concord[%s]: %s deu '%s' para %s", c.owner, c.name, body.role, person)
    await hub.commit(hub.room(c.owner))
    return {"name": person, "role": body.role}


# ── bot ───────────────────────────────────────────────────────────────────────

class BotBody(BaseModel):
    key: str = Field(min_length=8, max_length=200)


@router.get("/bot")
async def get_bot(request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    if not c.concord_admin:
        raise error(403, "forbidden", "Só o admin do Concord configura o bot.")
    bot = hub_of(request).bots.get(c.owner)
    return {"configured": bot is not None, "name": bot[0] if bot else None}


@router.put("/bot")
async def put_bot(body: BotBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    if not c.concord_admin:
        raise error(403, "forbidden", "Só o admin do Concord configura o bot.")
    hub = hub_of(request)
    key = body.key.strip()
    bot = await hub.person(key)
    if bot is None:
        raise error(400, "invalid_key", "Essa chave não entra no Concord.")
    if bot.admin:
        raise error(400, "invalid_key", "O bot não pode usar uma chave de admin.")
    await hub.set_bot(c.owner, bot.name, key, c.name)
    log.info("concord[%s]: %s configurou o bot '%s'", c.owner, c.name, bot.name)
    await hub.commit(hub.room(c.owner))
    return {"configured": True, "name": bot.name}


# ── quem transmite (o app de alguém na call) ─────────────────────────────────

class ClaimBody(BaseModel):
    channel: int


class BeatBody(BaseModel):
    session: str
    entry: int | None = None
    position_ms: int | None = Field(default=None, ge=0)
    # o bot foi levado para outro canal por um moderador do Concord
    channel: int | None = None


class EndedBody(BaseModel):
    session: str
    entry: int
    error: str | None = Field(default=None, max_length=300)


class ReleaseBody(BaseModel):
    session: str
    # closing: o app vai fechar (outro assume); kicked: tiraram o bot da call;
    # alone: só o bot ficou na call
    reason: Literal["closing", "kicked", "alone", "failed"] = "closing"


def _host(room: Room, session: str) -> None:
    if room.host_session is None or not secrets.compare_digest(room.host_session, session):
        raise error(409, "not_host", "Outro app está transmitindo.")


@router.post("/host")
async def claim(body: ClaimBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    hub = hub_of(request)
    room = hub.room(c.owner)
    bot = hub.bots.get(c.owner)
    if bot is None:
        raise error(409, "bot_missing", "O bot do Escutify ainda não foi configurado (admin do Concord).")
    if room.channel is None or room.channel != body.channel:
        raise error(409, "wrong_channel", "O bot não está tocando neste canal.")
    now = time.time()
    if room.host_id is not None and room.host_until >= now and room.host_name != c.name:
        raise error(409, "taken", f"{room.host_name} já está transmitindo.")
    room.freeze(now)
    room.host_id = secrets.token_hex(6)
    room.host_session = secrets.token_urlsafe(24)
    room.host_name = c.name
    room.host_until = now + LEASE
    room.orphan_since = None
    log.info("concord[%s]: %s passou a transmitir o bot no canal %s", c.owner, c.name, room.channel)
    await hub.commit(room)
    return {"id": room.host_id, "session": room.host_session, "bot": {"name": bot[0], "key": bot[1]},
            "lease_ms": int(LEASE * 1000)}


@router.post("/host/beat")
async def beat(body: BeatBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    hub = hub_of(request)
    room = hub.room(c.owner)
    _host(room, body.session)
    now = time.time()
    room.host_until = now + LEASE
    if body.entry is not None and body.position_ms is not None and room.current is not None \
            and room.current.id == body.entry and not room.paused:
        room.position_ms = body.position_ms
        room.position_at = now
        room.dirty = True
    if body.channel is not None and body.channel != room.channel:
        room.channel = body.channel
        await hub.commit(room)
    return {"rev": room.rev}


@router.post("/host/ended")
async def ended(body: EndedBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    hub = hub_of(request)
    room = hub.room(c.owner)
    _host(room, body.session)
    if room.current is not None and room.current.id == body.entry:
        if body.error:
            room.error = {"text": body.error, "title": room.current.track.get("title"), "at": now_ms()}
            log.warning("concord[%s]: '%s' falhou: %s", c.owner, room.current.track.get("title"), body.error)
        room.advance(time.time())
        await hub.commit(room)
    return {"rev": room.rev}


@router.post("/host/release")
async def release(body: ReleaseBody, request: Request, c: Caller = Depends(caller)) -> dict[str, Any]:
    hub = hub_of(request)
    room = hub.room(c.owner)
    _host(room, body.session)
    now = time.time()
    if body.reason in ("kicked", "alone"):
        log.info("concord[%s]: o bot saiu da call (%s)", c.owner, body.reason)
        room.reset()
    else:
        room.freeze(now)
        room.clear_host()
    await hub.commit(room)
    return {"rev": room.rev}
