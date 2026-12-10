import { Pause, Play, Shuffle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import type { Playlist, Track } from "../api/types";
import { seedPlaylists, seedTracks } from "../state/live";
import type { PlaySource } from "../state/player";
import { usePlayer } from "../state/player";
import { useUi } from "../state/ui";
import { TopBar } from "./Layout";
import { TrackRow } from "./rows";
import { ServerDownloadButton } from "./status";

export function Collection({
  source,
  title,
  color,
  cover,
  meta,
  tracks,
  empty,
  playlist,
  leading,
  children,
}: {
  source: PlaySource;
  title: string;
  color?: string | null;
  cover: ReactNode;
  meta?: ReactNode;
  tracks: Track[] | null;
  empty?: ReactNode;
  playlist?: Playlist & { queued?: number };
  /** botão à esquerda do aleatório quando não é playlist (ex.: Seguir, no artista) */
  leading?: ReactNode;
  /** seções depois das faixas (ex.: álbuns na página do artista) */
  children?: ReactNode;
}) {
  const { playTracks, toggle, current, playing, source: playingSource, shuffle, toggleShuffle } = usePlayer();
  const { openTrack } = useUi();
  const [y, setY] = useState(0);
  const fromHere = playingSource?.type === source.type && playingSource.id === source.id && !!current;
  const list = tracks ?? [];

  useEffect(() => {
    if (tracks?.length) seedTracks(tracks);
  }, [tracks]);

  useEffect(() => {
    if (playlist) seedPlaylists([playlist]);
  }, [playlist]);

  return (
    <div className="screen-fill">
      <div className="pane pad-bottom" onScroll={(e) => setY(e.currentTarget.scrollTop)}>
      <div className="hero" style={{ ["--hero" as string]: color ?? "var(--accent-deep)", paddingTop: 64 }}>
        {cover}
        <h1 className="display hero-title">{title}</h1>
        {meta ? <div className="meta">{meta}</div> : null}
        <div className="actions">
          {playlist ? <ServerDownloadButton playlist={playlist} /> : leading ?? <span />}
          <div className="actions-right">
          <button
            type="button"
            className="icon-btn"
            aria-label="Aleatório"
            onClick={toggleShuffle}
            style={{ color: shuffle ? "var(--accent)" : "var(--text-muted)" }}
          >
            <Shuffle size={22} />
          </button>
          <button
            type="button"
            className="play-fab"
            disabled={!list.length}
            aria-label={fromHere && playing ? "Pausar" : "Tocar"}
            onClick={() => {
              if (fromHere) toggle();
              else playTracks(list, 0, source, shuffle);
            }}
          >
            {fromHere && playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          </div>
        </div>
      </div>
      {tracks && tracks.length === 0 ? empty : null}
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
      {children}
      </div>
      <div className="col-bar" style={{ background: y > 180 ? "rgba(5,7,6,0.94)" : "linear-gradient(180deg, rgba(5,7,6,0.35), transparent)" }}>
        <TopBar />
        <div className={`col-title ellipsis${y > 200 ? " show" : ""}`}>{title}</div>
      </div>
    </div>
  );
}
