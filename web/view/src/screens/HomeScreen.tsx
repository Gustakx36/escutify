import { Plus, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { Home, Playlist } from "../api/types";
import { LastPlayedCover, LikedCover, PlaylistCover } from "../components/covers";
import { PlaylistCard, Rail, Shortcut, TrackCard } from "../components/rows";
import { seedPlaylists, seedTracks } from "../state/live";
import { usePlayer } from "../state/player";
import { useSettings } from "../state/settings";
import { useUi } from "../state/ui";
import { offlineEnabled, useOffline } from "../state/offline";
import { OfflineCover } from "./OfflineScreen";
import { capitalize, greeting } from "../utils/format";

let cachedHome: Home | null = null;

export function HomeScreen() {
  const { user } = useSettings();
  const { setAddOpen } = useUi();
  const navigate = useNavigate();
  const { playTracks } = usePlayer();
  const [data, setData] = useState<Home | null>(cachedHome);
  const [unreachable, setUnreachable] = useState(false);
  const offline = useOffline();

  useEffect(() => {
    api.home().then((home) => {
      cachedHome = home;
      setData(home);
      seedPlaylists(home.playlists);
      seedTracks(home.recent_tracks);
    }).catch(() => {
      if (!cachedHome) setData(null);
      setUnreachable(true);
    });
  }, []);

  const shortcuts = data
    ? [...data.recent_playlists, ...data.playlists.filter((p) => !data.recent_playlists.some((r) => r.id === p.id))].slice(0, 4)
    : [];
  const name = capitalize(data?.user ?? user);
  const open = (p: Playlist) => navigate(`/playlist/${p.id}`);
  // atraso escalonado curto e com teto, para listas longas não demorarem a aparecer
  const step = 18;
  const maxDelay = 260;
  let at = 0;
  const next = () => {
    const delay = Math.min(at, maxDelay);
    at += step;
    return delay;
  };

  return (
    <div className="screen-fill">
      <div className="glow" />
      <div className="pane pad-bottom">
      {!data && unreachable ? (
        <div className="welcome">
          <img src="/logo.png" alt="" />
          <h2 className="display" style={{ fontSize: "1.3rem" }}>Sem conexão com o servidor</h2>
          {offlineEnabled && offline.tracks.length > 0 ? (
            <button type="button" className="btn-primary" onClick={() => navigate("/baixadas")}>
              Tocar as {offline.tracks.length} músicas do iPhone
            </button>
          ) : (
            <p className="caption">Confira a internet e abra de novo.</p>
          )}
        </div>
      ) : null}
      {data ? (
      <>
      <header className="home-head enter-x" style={{ animationDelay: `${next()}ms` }}>
        <img src="/logo.png" alt="" className="home-logo" />
        <div className="home-greet">
          <p className="caption">{greeting()}{name ? "," : ""}</p>
          <h1 className="title ellipsis">{name || "Escutify"}</h1>
        </div>
        <button type="button" className="icon-btn" aria-label="Adicionar playlist" onClick={() => setAddOpen(true)}>
          <Plus size={24} />
        </button>
        <button type="button" className="icon-btn" aria-label="Ajustes" onClick={() => navigate("/ajustes")}>
          <Settings size={22} />
        </button>
      </header>

      {data.playlists.length === 0 ? (
        <div className="welcome">
          <img src="/logo.png" alt="" />
          <h2 className="display enter-x" style={{ fontSize: "1.45rem", animationDelay: `${next()}ms` }}>Sua música, do seu servidor</h2>
          <button type="button" className="btn-primary enter-x" style={{ animationDelay: `${next()}ms` }} onClick={() => setAddOpen(true)}>Adicionar playlist</button>
        </div>
      ) : null}

      {data.playlists.length > 0 ? (
        <div className="shortcut-grid">
          <Shortcut enter={next()} title="Últimas tocadas" cover={<LastPlayedCover size={56} radius={0} />} onPress={() => navigate("/ultimas")} />
          <Shortcut enter={next()} title="Músicas curtidas" cover={<LikedCover size={56} radius={0} />} onPress={() => navigate("/curtidas")} />
          {offlineEnabled && offline.tracks.length > 0 ? (
            <Shortcut enter={next()} title="No iPhone" cover={<OfflineCover size={56} radius={0} />} onPress={() => navigate("/baixadas")} />
          ) : null}
          {shortcuts.map((p) => (
            <Shortcut key={p.id} enter={next()} title={p.name} cover={<PlaylistCover playlist={p} size={56} radius={0} />} onPress={() => open(p)} />
          ))}
        </div>
      ) : null}

      {data.recent_tracks.length > 0 ? (
        <section className="section">
          <h2 className="title section-title enter-x" style={{ animationDelay: `${next()}ms` }}>Tocadas recentemente</h2>
          <Rail>
            {data.recent_tracks.map((track, i) => (
              <TrackCard
                key={track.id}
                enter={next()}
                track={track}
                onPress={() => playTracks(data.recent_tracks, i, { type: "recent", name: "Tocadas recentemente" })}
              />
            ))}
          </Rail>
        </section>
      ) : null}

      {data.playlists.length > 0 ? (
        <section className="section">
          <h2 className="title section-title enter-x" style={{ animationDelay: `${next()}ms` }}>Suas playlists</h2>
          <Rail>
            {data.playlists.map((p) => (
              <PlaylistCard key={p.id} enter={next()} playlist={p} onPress={() => open(p)} />
            ))}
          </Rail>
        </section>
      ) : null}
      </>
      ) : null}
      </div>
    </div>
  );
}
