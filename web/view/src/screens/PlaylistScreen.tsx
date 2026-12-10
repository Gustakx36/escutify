import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";

import { api } from "../api/client";
import type { PlaylistDetail, Track } from "../api/types";
import { Collection } from "../components/Collection";
import { PlaylistCover } from "../components/covers";
import { DownloadBar } from "../components/status";
import { usePlaylistLive } from "../state/live";
import { plural } from "../utils/format";

export function PlaylistScreen() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<PlaylistDetail | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!id) return;
    setData(null);
    setMissing(false);
    api.playlist(id).then(setData).catch(() => setMissing(true));
  }, [id]);

  if (missing) return <div className="pane pad-bottom"><p className="caption" style={{ padding: 24 }}>Playlist não encontrada.</p></div>;
  if (!data) return <div className="pane" />;

  return (
    <Collection
      source={{ type: "playlist", id: data.id, name: data.name }}
      title={data.name}
      color={data.color}
      cover={<PlaylistCover playlist={data} size={220} radius={12} />}
      meta={<PlaylistMeta data={data} />}
      tracks={data.tracks}
      playlist={data}
    />
  );
}

function PlaylistMeta({ data }: { data: PlaylistDetail }) {
  const live = usePlaylistLive(data);
  const cached = Math.max(data.cached_count, live.cached);
  return (
    <>
      {data.owner ? `${data.owner} · ` : ""}
      {plural(data.track_count, "música", "músicas")}
      {cached ? ` · ${cached} salvas` : ""}
      <DownloadBar playlist={data} />
    </>
  );
}

export function TrackListScreen({
  title,
  kind,
  color,
  cover,
  fetchTracks,
}: {
  title: string;
  kind: "liked" | "last";
  color?: string;
  cover: ReactNode;
  fetchTracks: () => Promise<Track[]>;
}) {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  useEffect(() => {
    fetchTracks().then(setTracks).catch(() => setTracks([]));
  }, [fetchTracks]);

  return (
    <Collection
      source={{ type: kind === "liked" ? "liked" : "last", name: title }}
      title={title}
      color={color}
      cover={cover}
      tracks={tracks}
    />
  );
}
