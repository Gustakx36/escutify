import { CircleStop, CloudDownload, Disc3, Heart, Link2, ListEnd, ListPlus, MicVocal, Plus, Radio, Smartphone, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { api, ApiError } from "../api/client";
import type { Playlist } from "../api/types";
import { trackArtists, useOpenArtist } from "../lib/artist";
import { withNameConflict } from "../lib/nameConflict";
import { markStopped, nudgeLive, setPlaylistQueue, usePlaylistLive } from "../state/live";
import { downloadTracks, offlineEnabled, removeDownload, useOffline } from "../state/offline";
import { usePlayer } from "../state/player";
import { useSettings } from "../state/settings";
import { useUi } from "../state/ui";
import { PLAYLIST_ICON_KEYS, PlaylistCover } from "./covers";

export function ToastHost() {
  const { message } = useUi();
  if (!message) return null;
  return <div className={`toast ${message.tone}`}>{message.text}</div>;
}

export function GlobalSheets() {
  const ui = useUi();
  return (
    <>
      {ui.addOpen ? <AddSheet /> : null}
      {ui.trackMenu ? <TrackSheet /> : null}
      {ui.playlistMenu ? <PlaylistSheet /> : null}
      {ui.namePrompt ? <NameSheet /> : null}
    </>
  );
}

function Backdrop({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="sheet-back" onClick={onClose} role="presentation">
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="sheet-grab" />
        {children}
      </div>
    </div>
  );
}

function AddSheet() {
  const { setAddOpen } = useUi();
  const navigate = useNavigate();
  return (
    <Backdrop onClose={() => setAddOpen(false)}>
      <h2>Adicionar</h2>
      <button
        type="button"
        className="sheet-item"
        onClick={() => {
          setAddOpen(false);
          navigate("/importar");
        }}
      >
        <Link2 size={20} /> Importar playlist
      </button>
      <button
        type="button"
        className="sheet-item"
        onClick={() => {
          setAddOpen(false);
          navigate("/criar");
        }}
      >
        <Plus size={20} /> Criar playlist
      </button>
    </Backdrop>
  );
}

function TrackSheet() {
  const { trackMenu, closeTrack, toast, openTrack, openVersion, setPlayerOpen } = useUi();
  const { setLiked, playTracks, addToQueue } = usePlayer();
  const navigate = useNavigate();
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  const [picking, setPicking] = useState(false);
  const offline = useOffline();
  const openArtist = useOpenArtist();
  const track = trackMenu?.track;
  const source = trackMenu?.source;

  useEffect(() => {
    if (!picking) return;
    api.playlists().then(setPlaylists).catch(() => setPlaylists([]));
  }, [picking]);

  if (!track || !source) return null;

  const artists = trackArtists(track);

  const like = async () => {
    try {
      const res = await api.like(track.id, !track.liked);
      setLiked(track.id, res.liked);
      openTrack({ ...track, liked: res.liked }, source);
      toast(res.liked ? "Curtida" : "Removida das curtidas", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const add = async (playlist: Playlist) => {
    try {
      await api.addToPlaylist(playlist.id, track.id);
      toast(`Adicionada a “${playlist.name}”`, "success");
      closeTrack();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <Backdrop onClose={closeTrack}>
      <h2 className="ellipsis">{track.title}</h2>
      <p className="caption" style={{ margin: "0 16px 8px" }}>{track.artist}</p>
      {artists.map((a, i) => (
        <button
          key={`${a.id ?? a.name}-${i}`}
          type="button"
          className="sheet-item"
          onClick={() => {
            closeTrack();
            void openArtist(a);
          }}
        >
          <MicVocal size={20} /> {artists.length > 1 ? <span className="ellipsis">Ir para {a.name}</span> : "Ir para o artista"}
        </button>
      ))}
      <button type="button" className="sheet-item" onClick={like}>
        <Heart size={20} fill={track.liked ? "currentColor" : "none"} color={track.liked ? "var(--accent)" : "currentColor"} />
        {track.liked ? "Remover curtida" : "Curtir"}
      </button>
      <button
        type="button"
        className="sheet-item"
        onClick={() => {
          openVersion(track);
          closeTrack();
        }}
      >
        <Disc3 size={20} /> Escolher versão
      </button>
      {track.status !== "unavailable" ? (
        <button
          type="button"
          className="sheet-item"
          onClick={() => {
            closeTrack();
            setPlayerOpen(false, { navigating: true });
            navigate(`/radio/${encodeURIComponent(track.id)}`);
          }}
        >
          <Radio size={20} /> Ir para o rádio da música
        </button>
      ) : null}
      {offlineEnabled && track.status !== "unavailable" ? (
        offline.tracks.some((t) => t.id === track.id) ? (
          <button
            type="button"
            className="sheet-item"
            onClick={async () => {
              await removeDownload(track.id);
              toast("Removida do iPhone", "success");
              closeTrack();
            }}
          >
            <Smartphone size={20} /> Remover do iPhone
          </button>
        ) : offline.queue.some((t) => t.id === track.id) ? (
          <button type="button" className="sheet-item" disabled>
            <Smartphone size={20} /> Baixando no iPhone…
          </button>
        ) : (
          <button
            type="button"
            className="sheet-item"
            onClick={() => {
              downloadTracks([track]);
              toast("Baixando no iPhone", "success");
              closeTrack();
            }}
          >
            <Smartphone size={20} /> Baixar no iPhone
          </button>
        )
      ) : null}
      <button type="button" className="sheet-item" onClick={() => setPicking((v) => !v)}>
        <ListPlus size={20} /> Adicionar à playlist
      </button>
      {picking
        ? (playlists ?? []).map((p) => (
            <button key={p.id} type="button" className="sheet-item" onClick={() => add(p)}>
              <PlaylistCover playlist={p} size={36} />
              <span className="ellipsis">{p.name}</span>
            </button>
          ))
        : null}
      {source.type === "playlist" && source.id ? (
        <button
          type="button"
          className="sheet-item"
          style={{ color: "var(--danger)" }}
          onClick={async () => {
            try {
              await api.removeFromPlaylist(source.id!, track.id);
              toast("Removida da playlist", "success");
              closeTrack();
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        >
          <Trash2 size={20} /> Remover desta playlist
        </button>
      ) : null}
      <button
        type="button"
        className="sheet-item"
        onClick={() => {
          playTracks([track], 0, { type: "single", name: track.title });
          closeTrack();
        }}
      >
        <Plus size={20} /> Tocar agora
      </button>
      <button
        type="button"
        className="sheet-item"
        onClick={() => {
          addToQueue(track);
          toast("Adicionada à fila", "success");
          closeTrack();
        }}
      >
        <ListEnd size={20} /> Adicionar à fila
      </button>
    </Backdrop>
  );
}

function PlaylistSheet() {
  const { playlistMenu, closePlaylist, toast } = useUi();
  const { isAdmin } = useSettings();
  const navigate = useNavigate();
  const live = usePlaylistLive(playlistMenu ?? { id: "", cached_count: 0 });
  if (!playlistMenu) return null;
  const playlist = playlistMenu;

  return (
    <Backdrop onClose={closePlaylist}>
      <h2 className="ellipsis">{playlist.name}</h2>
      {live.queued > 0 && !isAdmin ? (
        // só o admin para a fila do servidor
        <button type="button" className="sheet-item" disabled>
          <CloudDownload size={20} /> Salvando no servidor…
        </button>
      ) : live.queued > 0 ? (
        <button
          type="button"
          className="sheet-item"
          onClick={async () => {
            try {
              await api.cancelPlaylistDownload(playlist.id);
              markStopped(playlist.id);
              nudgeLive();
              toast("Download parado", "success");
              closePlaylist();
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        >
          <CircleStop size={20} /> Parar download no servidor
        </button>
      ) : (
        <button
          type="button"
          className="sheet-item"
          onClick={async () => {
            try {
              const { queued } = await api.downloadPlaylist(playlist.id);
              setPlaylistQueue(playlist.id, queued, live.cached || playlist.cached_count);
              nudgeLive();
              toast(queued ? `${queued} músicas na fila do servidor` : "Tudo já está salvo", "success");
              closePlaylist();
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        >
          <CloudDownload size={20} /> Salvar tudo no servidor
        </button>
      )}
      {offlineEnabled ? (
        <button
          type="button"
          className="sheet-item"
          onClick={async () => {
            try {
              const detail = await api.playlist(playlist.id);
              const added = downloadTracks(detail.tracks);
              toast(added ? `${added} músicas baixando no iPhone` : "Tudo já está no iPhone", "success");
              closePlaylist();
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        >
          <Smartphone size={20} /> Baixar playlist no iPhone
        </button>
      ) : null}
      <button
        type="button"
        className="sheet-item"
        style={{ color: "var(--danger)" }}
        onClick={async () => {
          if (!window.confirm(`Apagar “${playlist.name}”?`)) return;
          try {
            await api.deletePlaylist(playlist.id, "keep");
            toast("Playlist removida", "success");
            closePlaylist();
            navigate("/biblioteca");
          } catch (err) {
            toast((err as Error).message, "error");
          }
        }}
      >
        <Trash2 size={20} /> Apagar playlist
      </button>
    </Backdrop>
  );
}

function NameSheet() {
  const { namePrompt, settleName } = useUi();
  const [name, setName] = useState(namePrompt?.initial ?? "");
  if (!namePrompt) return null;
  return (
    <Backdrop onClose={() => settleName(null)}>
      <h2>{namePrompt.title}</h2>
      <div style={{ padding: "8px 16px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="field">
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <button type="button" className="btn-primary" onClick={() => settleName({ name: name.trim() || namePrompt.initial })}>
          {namePrompt.confirmLabel}
        </button>
        {namePrompt.keepLabel ? (
          <button type="button" className="btn-secondary" onClick={() => settleName({ keep: true })}>
            {namePrompt.keepLabel}
          </button>
        ) : null}
      </div>
    </Backdrop>
  );
}

export function CreatePlaylistScreen() {
  const navigate = useNavigate();
  const { askName, toast } = useUi();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("headphones");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const playlist = await withNameConflict((choice) => api.createPlaylist(name.trim(), icon, choice), askName);
      if (!playlist) return;
      toast(`“${playlist.name}” criada`, "success");
      navigate(`/playlist/${playlist.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="screen-fill">
      <div className="pane pad-bottom" style={{ paddingTop: 16, paddingLeft: 16, paddingRight: 16 }}>
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => navigate(-1)}>✕</button>
        <h1 className="display" style={{ margin: "12px 0 18px" }}>Nova playlist</h1>
        <div className={`field${error ? " error" : ""}`}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome" />
        </div>
        <p className="overline" style={{ margin: "18px 0 8px" }}>Ícone</p>
        <div className="icon-pick">
          {PLAYLIST_ICON_KEYS.map((key) => (
            <IconChoice key={key} id={key} on={icon === key} onPick={() => setIcon(key)} />
          ))}
        </div>
        {error ? <p className="caption" style={{ color: "var(--danger)" }}>{error}</p> : null}
        <button type="button" className="btn-primary" style={{ marginTop: 20 }} disabled={name.trim().length < 1 || loading} onClick={submit}>
          {loading ? "Criando…" : "Criar"}
        </button>
      </div>
    </div>
  );
}

function IconChoice({ id, on, onPick }: { id: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className={on ? "on" : ""} aria-label={id} onClick={onPick}>
      <PlaylistCover playlist={{ image: null, image_small: null, color: null, source: null, icon: id, covers: [] }} size={28} radius={6} />
    </button>
  );
}
