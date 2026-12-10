import { ChevronRight, KeyRound, RefreshCw, Share2, ShieldCheck, Trash2, UserPlus, UserX } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api, type Freed } from "../api/client";
import type { Person, PersonDetail, Track } from "../api/types";
import { TopBar } from "../components/Layout";
import { PlaylistRow, TrackRow } from "../components/rows";
import { seedTracks } from "../state/live";
import { usePlayer } from "../state/player";
import { useUi } from "../state/ui";
import { capitalize, formatAgo, formatBytes, plural } from "../utils/format";

export function AccessScreen() {
  const navigate = useNavigate();
  const { toast } = useUi();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [creating, setCreating] = useState(false);

  const load = () => api.people().then(setPeople).catch((err: Error) => toast(err.message, "error"));
  useEffect(() => { void load(); }, []);

  const list = people ?? [];
  const total = list.reduce((sum, person) => sum + person.bytes, 0);
  const maxBytes = Math.max(1, ...list.map((person) => person.bytes));

  return (
    <div className="screen-fill">
      <TopBar
        title="Acessos"
        right={
          <button type="button" className="icon-btn" aria-label="Gerar acesso" onClick={() => setCreating(true)}>
            <UserPlus size={22} />
          </button>
        }
      />
      <div className="pane pad-bottom">
        <div className="access-summary">
          <div style={{ flex: 1 }}>
            <div className="overline">Espaço usado</div>
            <div className="display">{formatBytes(total)}</div>
          </div>
          <button type="button" className="btn-primary" style={{ width: "auto", height: 42, padding: "0 16px" }} onClick={() => setCreating(true)}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><UserPlus size={18} /> Gerar acesso</span>
          </button>
        </div>
        {list.map((person) => (
          <button
            key={person.name}
            type="button"
            className="access-row"
            onClick={() => navigate(`/pessoa/${encodeURIComponent(person.name)}`)}
          >
            <span
              className="avatar access-avatar"
              style={{ background: person.role === "admin" ? "var(--accent)" : "var(--surface-high)", color: person.role === "admin" ? "var(--accent-ink)" : "var(--text)" }}
            >
              {person.name[0]?.toUpperCase()}
            </span>
            <span className="row-text">
              <span className="access-name">
                <span className="body-strong ellipsis">{capitalize(person.name)}</span>
                {person.role === "admin" ? <ShieldCheck size={15} color="var(--accent)" /> : null}
              </span>
              <span className="caption ellipsis">
                {formatBytes(person.bytes)} · {plural(person.files, "música", "músicas")} · {plural(person.playlists, "playlist", "playlists")}
              </span>
              <span className="usage-bar"><span style={{ width: `${(person.bytes / maxBytes) * 100}%` }} /></span>
            </span>
            <span className="access-side">
              <span className="caption" style={{ color: "var(--text-faint)" }}>{formatAgo(person.last_used_at)}</span>
              <ChevronRight size={18} color="var(--text-faint)" />
            </span>
          </button>
        ))}
      </div>
      {creating ? <CreateAccess onClose={() => { setCreating(false); void load(); }} /> : null}
    </div>
  );
}

function CreateAccess({ onClose }: { onClose: () => void }) {
  const { toast } = useUi();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" />
        <div style={{ padding: "4px 20px 12px", display: "flex", flexDirection: "column", gap: 14 }}>
          {created ? (
            <>
              <h2 style={{ margin: 0 }}>Acesso de {capitalize(created.name)}</h2>
              <div className="token-box">{created.token}</div>
              <p className="caption" style={{ color: "var(--warning)", margin: 0 }}>Esse token só aparece agora.</p>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  const text = `Seu acesso ao Escutify:\n${created.token}`;
                  if (navigator.share) void navigator.share({ text }).catch(() => undefined);
                  else void navigator.clipboard.writeText(created.token).then(() => toast("Copiado", "success"));
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "center" }}><Share2 size={18} /> Compartilhar</span>
              </button>
              <button type="button" className="btn-secondary" onClick={onClose}>Pronto</button>
            </>
          ) : (
            <>
              <h2 style={{ margin: 0 }}>Gerar acesso</h2>
              <div className="field">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nome da pessoa"
                  maxLength={40}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && name.trim() && !loading) e.currentTarget.form?.requestSubmit();
                  }}
                />
              </div>
              <button
                type="button"
                className="btn-primary"
                disabled={!name.trim() || loading}
                onClick={async () => {
                  setLoading(true);
                  try {
                    const result = await api.createAccess(name.trim());
                    setCreated({ name: result.name, token: result.token });
                  } catch (err) {
                    toast((err as Error).message, "error");
                  } finally {
                    setLoading(false);
                  }
                }}
              >
                {loading ? "Gerando…" : "Gerar"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function PersonScreen() {
  const { name = "" } = useParams();
  const decoded = decodeURIComponent(name);
  const { toast, openTrack } = useUi();
  const { playTracks, current, playing } = usePlayer();
  const navigate = useNavigate();
  const [data, setData] = useState<PersonDetail | null>(null);
  const [summary, setSummary] = useState<Person | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [choice, setChoice] = useState<null | { kind: "person" } | { kind: "playlist"; id: string; name: string }>(null);

  const load = () => {
    api.person(decoded).then((detail) => {
      setData(detail);
      seedTracks([...detail.saved_tracks, ...detail.recent_tracks]);
    }).catch((err: Error) => toast(err.message, "error"));
    api.people().then((list) => setSummary(list.find((person) => person.name === decoded) ?? null)).catch(() => undefined);
  };

  useEffect(() => {
    if (decoded) load();
  }, [decoded]);

  const editable = summary ? summary.role !== "admin" : false;
  const savedSource = { type: "single" as const, name: `Salvas por ${capitalize(decoded)}` };
  const recentSource = { type: "single" as const, name: `Tocadas por ${capitalize(decoded)}` };
  const play = (tracks: Track[], index: number, source: typeof savedSource) => playTracks(tracks, index, source);

  return (
    <div className="screen-fill">
      <TopBar title={capitalize(decoded)} />
      <div className="pane pad-bottom">
        <div className="stat-strip">
          <div><strong>{summary ? formatBytes(summary.bytes) : "…"}</strong><span className="caption">Espaço</span></div>
          <div><strong>{summary ? summary.files : "…"}</strong><span className="caption">Salvas</span></div>
          <div><strong>{data ? data.playlists.length : "…"}</strong><span className="caption">Playlists</span></div>
          <div><strong>{summary ? summary.likes : "…"}</strong><span className="caption">Curtidas</span></div>
        </div>

        {editable ? (
          <div className="person-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                if (!window.confirm("Gerar novo token? Os tokens atuais param de funcionar na hora.")) return;
                api.regenerateAccess(decoded).then((created) => {
                  setToken(created.token);
                  load();
                }).catch((err: Error) => toast(err.message, "error"));
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "center" }}><RefreshCw size={16} /> Novo token</span>
            </button>
            <button type="button" className="btn-danger" onClick={() => setChoice({ kind: "person" })}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, justifyContent: "center" }}><UserX size={16} /> Apagar usuário</span>
            </button>
          </div>
        ) : null}

        {data && data.tokens.length > 0 ? (
          <section className="person-section">
            <h3>Tokens</h3>
            {data.tokens.map((item) => (
              <div key={item.id} className="token-row">
                <KeyRound size={18} color="var(--text-muted)" />
                <span className="row-text">
                  <span className="body-strong">…{item.hint}</span>
                  <span className="caption">criado {formatAgo(item.created_at)} · usado {formatAgo(item.last_used_at)}</span>
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Revogar"
                  onClick={() => {
                    if (!window.confirm(`Revogar o token …${item.hint}? Ele para de funcionar na hora.`)) return;
                    api.revokeAccess(item.id).then(() => {
                      toast("Acesso revogado", "success");
                      load();
                    }).catch((err: Error) => toast(err.message, "error"));
                  }}
                >
                  <Trash2 size={19} color="var(--danger)" />
                </button>
              </div>
            ))}
          </section>
        ) : null}

        {data?.playlists.length ? (
          <section className="person-section">
            <h3>Playlists</h3>
            {data.playlists.map((playlist) => (
              <div key={playlist.id} style={{ display: "flex", alignItems: "center", paddingRight: 6 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <PlaylistRow playlist={playlist} onPress={() => navigate(`/playlist/${playlist.id}`)} />
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Remover playlist"
                  onClick={() => setChoice({ kind: "playlist", id: playlist.id, name: playlist.name })}
                >
                  <Trash2 size={19} color="var(--text-muted)" />
                </button>
              </div>
            ))}
          </section>
        ) : null}

        {data?.saved_tracks.length ? (
          <section className="person-section">
            <h3>Salvas no servidor</h3>
            {data.saved_tracks.map((track, index) => (
              <TrackRow
                key={track.id}
                track={track}
                active={current?.id === track.id}
                playing={playing}
                onPress={() => play(data.saved_tracks, index, savedSource)}
                onMore={() => openTrack(track, savedSource)}
              />
            ))}
          </section>
        ) : null}

        {data?.recent_tracks.length ? (
          <section className="person-section">
            <h3>Tocadas recentemente</h3>
            {data.recent_tracks.map((track, index) => (
              <TrackRow
                key={`r-${track.id}`}
                track={track}
                active={current?.id === track.id}
                playing={playing}
                onPress={() => play(data.recent_tracks, index, recentSource)}
                onMore={() => openTrack(track, recentSource)}
              />
            ))}
          </section>
        ) : null}

        {data && !data.playlists.length && !data.saved_tracks.length && !data.recent_tracks.length ? (
          <p className="caption" style={{ textAlign: "center", marginTop: 40 }}>Ainda não ouviu nada.</p>
        ) : null}
      </div>
      {choice ? (
        <div className="sheet-back" onClick={() => setChoice(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grab" />
            <div style={{ padding: "4px 16px 8px", display: "flex", flexDirection: "column", gap: 8 }}>
              <h2>{choice.kind === "person" ? `Apagar ${capitalize(decoded)}?` : `Apagar “${choice.name}”?`}</h2>
              <p className="caption" style={{ margin: "0 16px 8px" }}>
                {choice.kind === "person"
                  ? "Tokens, playlists, curtidas e histórico somem."
                  : "As músicas salvas podem ficar no servidor ou ser apagadas."}
              </p>
              <button
                type="button"
                className="sheet-item"
                onClick={() => {
                  const run = choice.kind === "person"
                    ? api.deletePerson(decoded, "keep").then((freed) => {
                        toast(freedText(`${capitalize(decoded)} apagado`, freed), "success");
                        navigate("/acessos", { replace: true });
                      })
                    : api.deletePersonPlaylist(decoded, choice.id, "keep").then((freed) => {
                        toast(freedText("Playlist removida", freed), "success");
                        setChoice(null);
                        load();
                      });
                  void run.catch((err: Error) => toast(err.message, "error"));
                }}
              >
                {choice.kind === "person" ? "Manter músicas" : "Só a playlist"}
              </button>
              <button
                type="button"
                className="sheet-item"
                style={{ color: "var(--danger)" }}
                onClick={() => {
                  const run = choice.kind === "person"
                    ? api.deletePerson(decoded, "delete").then((freed) => {
                        toast(freedText(`${capitalize(decoded)} apagado`, freed), "success");
                        navigate("/acessos", { replace: true });
                      })
                    : api.deletePersonPlaylist(decoded, choice.id, "delete").then((freed) => {
                        toast(freedText("Playlist removida", freed), "success");
                        setChoice(null);
                        load();
                      });
                  void run.catch((err: Error) => toast(err.message, "error"));
                }}
              >
                {choice.kind === "person" ? "Apagar tudo" : "Apagar músicas"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {token ? (
        <div className="sheet-back" onClick={() => setToken(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grab" />
            <div style={{ padding: "4px 20px 12px", display: "flex", flexDirection: "column", gap: 14 }}>
              <h2 style={{ margin: 0 }}>Acesso de {capitalize(decoded)}</h2>
              <div className="token-box">{token}</div>
              <p className="caption" style={{ color: "var(--warning)", margin: 0 }}>Esse token só aparece agora.</p>
              <button type="button" className="btn-secondary" onClick={() => setToken(null)}>Pronto</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function freedText(prefix: string, freed: Freed): string {
  if (!freed.deleted_files) return prefix;
  return `${prefix} · ${plural(freed.deleted_files, "música apagada", "músicas apagadas")} (${formatBytes(freed.freed_bytes)})`;
}
