import { LibraryBig, Music, MicVocal, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { FollowedArtist, Playlist, Track } from "../api/types";
import { Artwork } from "../components/covers";
import { PlaylistRow, SpecialRow, TrackRow } from "../components/rows";
import { seedPlaylists, seedTracks, useTrackState } from "../state/live";
import { usePlayer } from "../state/player";
import { useSettings } from "../state/settings";
import { useUi } from "../state/ui";
import { offlineEnabled, useOffline } from "../state/offline";
import { OfflineCover } from "./OfflineScreen";

type Filter = "playlists" | "artists" | "songs" | "saved";

export function LibraryScreen() {
  const { user } = useSettings();
  const { setAddOpen, openPlaylist } = useUi();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("playlists");
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [artists, setArtists] = useState<FollowedArtist[] | null>(null);

  useEffect(() => {
    if (filter === "playlists") {
      api.playlists().then((list) => {
        setPlaylists(list);
        seedPlaylists(list);
      }).catch(() => setPlaylists([]));
    } else if (filter === "artists") {
      api.followedArtists().then(setArtists).catch(() => setArtists([]));
    } else {
      api.libraryTracks().then((list) => {
        setTracks(list);
        seedTracks(list);
      }).catch(() => setTracks([]));
    }
  }, [filter]);

  return (
    <div className="screen-fill">
      <header className="lib-head">
        <div className="avatar">{(user || "E")[0].toUpperCase()}</div>
        <h1 className="display" style={{ flex: 1, fontSize: "1.65rem" }}>Sua biblioteca</h1>
        <button type="button" className="icon-btn" aria-label="Adicionar playlist" onClick={() => setAddOpen(true)}>
          <Plus size={26} />
        </button>
      </header>
      <div className="sticky-tools">
        <div className="chip-row">
          {([
            ["playlists", "Playlists"],
            ["artists", "Artistas"],
            ["songs", "Músicas"],
            ["saved", "Salvas"],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" className={`chip${filter === key ? " active" : ""}`} onClick={() => setFilter(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="pane pad-bottom">
        {filter === "playlists" ? (
          <>
            <SpecialRow kind="last" subtitle="Fora das playlists · as 20 mais recentes" onPress={() => navigate("/ultimas")} />
            <SpecialRow kind="liked" subtitle="Playlist" onPress={() => navigate("/curtidas")} />
            {offlineEnabled ? <OfflineRow onPress={() => navigate("/baixadas")} /> : null}
            {(playlists ?? []).map((p) => (
              <PlaylistRow
                key={p.id}
                playlist={p}
                onPress={() => navigate(`/playlist/${p.id}`)}
                onMore={() => openPlaylist(p)}
              />
            ))}
            {playlists && playlists.length === 0 ? (
              <div className="empty">
                <div className="empty-icon"><LibraryBig size={30} /></div>
                <h2 className="title">Nenhuma playlist</h2>
                <p className="caption">Adicione uma playlist pública do Spotify ou do YouTube Music.</p>
                <button type="button" className="btn-primary" style={{ marginTop: 12, maxWidth: 280 }} onClick={() => setAddOpen(true)}>
                  Adicionar playlist
                </button>
              </div>
            ) : null}
          </>
        ) : filter === "artists" ? (
          <Artists artists={artists} onOpen={(id) => navigate(`/artista/${id}`)} />
        ) : (
          <Songs tracks={tracks} savedOnly={filter === "saved"} />
        )}
      </div>
    </div>
  );
}

function Artists({ artists, onOpen }: { artists: FollowedArtist[] | null; onOpen: (id: string) => void }) {
  return (
    <>
      {(artists ?? []).map((a) => (
        <button key={a.id} type="button" className="row-hit" style={{ width: "100%" }} onClick={() => onOpen(a.id)}>
          <Artwork uri={a.image_small ?? a.image} size={60} radius={30} />
          <span className="row-text">
            <span className="body-strong ellipsis">{a.name}</span>
            <span className="caption ellipsis">Artista</span>
          </span>
        </button>
      ))}
      {artists && artists.length === 0 ? (
        <div className="empty">
          <div className="empty-icon"><MicVocal size={30} /></div>
          <h2 className="title">Nenhum artista</h2>
          <p className="caption">Abra um artista e toque em Seguir: ele fica aqui.</p>
        </div>
      ) : null}
    </>
  );
}

function Songs({ tracks, savedOnly }: { tracks: Track[] | null; savedOnly: boolean }) {
  const live = useTrackState();
  const { playTracks, current, playing } = usePlayer();
  const { openTrack } = useUi();
  const source = useMemo(
    () => ({ type: "library" as const, name: savedOnly ? "Salvas no servidor" : "Sua biblioteca" }),
    [savedOnly],
  );
  const list = useMemo(() => {
    const all = tracks ?? [];
    if (!savedOnly) return all;
    return all.filter((track) => (live[track.id]?.status ?? track.status) === "cached");
  }, [tracks, savedOnly, live]);

  return (
    <>
      {tracks ? <p className="caption count">{list.length} músicas</p> : null}
      {list.map((track, i) => (
        <TrackRow
          key={track.id}
          track={track}
          active={current?.id === track.id}
          playing={playing}
          onPress={() => playTracks(list, i, source)}
          onMore={() => openTrack(track, source)}
        />
      ))}
      {tracks && list.length === 0 ? (
        <div className="empty">
          <div className="empty-icon"><Music size={30} /></div>
          <h2 className="title">{savedOnly ? "Nada salvo no servidor" : "Nada por aqui"}</h2>
          <p className="caption">
            {savedOnly ? "As músicas salvas aparecem com o ✓ verde. O que ainda não baixou fica apagado." : "Nenhuma música ainda."}
          </p>
        </div>
      ) : null}
    </>
  );
}

/** "No iPhone": músicas baixadas no aparelho (só no app instalado no iPhone). */
function OfflineRow({ onPress }: { onPress: () => void }) {
  const { tracks, queue } = useOffline();
  return (
    <button type="button" className="row-hit" style={{ width: "100%" }} onClick={onPress}>
      <OfflineCover size={60} />
      <span className="row-text">
        <span className="body-strong">No iPhone</span>
        <span className="caption">
          {tracks.length} {tracks.length === 1 ? "música" : "músicas"} · tocam sem internet
          {queue.length ? ` · ${queue.length} baixando` : ""}
        </span>
      </span>
    </button>
  );
}
