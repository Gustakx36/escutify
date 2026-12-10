import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { ArtistDetail, CatalogAlbum } from "../api/types";
import { Collection } from "../components/Collection";
import { Artwork } from "../components/covers";
import { TopBar } from "../components/Layout";
import { Rail } from "../components/rows";
import { useUi } from "../state/ui";

// cada página custa uma chamada ao YouTube Music: voltar para o artista não busca de novo
const cache = new Map<string, ArtistDetail>();

/** Seguir / Seguindo: o artista fica fixo na aba Artistas da biblioteca. */
function FollowButton({ artist, onChange }: { artist: ArtistDetail; onChange: (followed: boolean) => void }) {
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const followed = !!artist.followed;
  return (
    <button
      type="button"
      className={`follow-btn${followed ? " on" : ""}`}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        onChange(!followed);
        api.followArtist(artist.id, !followed).then(() => {
          toast(followed ? "Você deixou de seguir" : "Seguindo: está na sua biblioteca", "success");
        }).catch((err) => {
          onChange(followed);
          toast((err as Error).message, "error");
        }).finally(() => setBusy(false));
      }}
    >
      {followed ? "Seguindo" : "Seguir"}
    </button>
  );
}

function AlbumCard({ album, onPress }: { album: CatalogAlbum; onPress: () => void }) {
  return (
    <button type="button" className="playlist-card" onClick={onPress}>
      <Artwork uri={album.image_small ?? album.image} size={148} radius={10} />
      <div className="body-strong ellipsis">{album.name}</div>
      <div className="caption ellipsis">
        {album.year ? `${album.year} · ` : ""}{album.type === "single" ? "Single" : "Álbum"}
      </div>
    </button>
  );
}

export function ArtistScreen() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<ArtistDetail | null>(() => (id ? cache.get(id) ?? null : null));
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    setMore(false);
    const cached = cache.get(id);
    if (cached) {
      setData(cached);
      return;
    }
    setData(null);
    setError(null);
    let alive = true;
    api.catalogArtist(id).then((found) => {
      cache.set(id, found);
      if (alive) setData(found);
    }).catch((err) => {
      if (alive) setError((err as Error).message);
    });
    return () => {
      alive = false;
    };
  }, [id, attempt]);

  if (error) {
    return (
      <div className="screen-fill">
        <TopBar />
        <div className="pane" style={{ padding: "8px 16px" }}>
          <p className="caption">{error}</p>
          <button type="button" className="chip" style={{ marginTop: 12 }} onClick={() => setAttempt((n) => n + 1)}>
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }
  if (!data) return <div className="pane" />;

  const setFollowed = (followed: boolean) => {
    const next = { ...data, followed };
    cache.set(data.id, next);
    setData(next);
  };
  const listeners = data.monthly_listeners
    ? `${data.monthly_listeners} ouvintes mensais`
    : data.subscribers ? `${data.subscribers} inscritos` : "Artista";
  const releases: [string, CatalogAlbum[]][] = [["Álbuns", data.albums], ["Singles", data.singles]];

  return (
    <Collection
      source={{ type: "artist", id: data.id, name: data.name }}
      title={data.name}
      color={data.color}
      cover={<Artwork uri={data.image ?? data.image_small} size={220} radius={110} color={data.color} />}
      meta={<span>{listeners}</span>}
      tracks={data.top_tracks}
      leading={<FollowButton artist={data} onChange={setFollowed} />}
    >
      {data.songs_playlist_id ? (
        <div style={{ padding: "12px 16px 0" }}>
          <button type="button" className="chip" onClick={() => navigate(`/catalog/${data.songs_playlist_id}`)}>
            Ver todas as músicas
          </button>
        </div>
      ) : null}

      {releases.map(([title, items]) => items.length > 0 ? (
        <section key={title} className="section">
          <h2 className="title section-title">{title}</h2>
          <Rail>
            {items.map((a) => <AlbumCard key={a.id} album={a} onPress={() => navigate(`/catalog/${a.id}`)} />)}
          </Rail>
        </section>
      ) : null)}

      {data.related.length > 0 ? (
        <section className="section">
          <h2 className="title section-title">Fãs também curtem</h2>
          <Rail>
            {data.related.map((a) => (
              <button key={a.id} type="button" className="playlist-card" onClick={() => navigate(`/artista/${a.id}`)}>
                <Artwork uri={a.image_small ?? a.image} size={148} radius={74} />
                <div className="body-strong ellipsis">{a.name}</div>
                <div className="caption ellipsis">Artista</div>
              </button>
            ))}
          </Rail>
        </section>
      ) : null}

      {data.description ? (
        <section className="section">
          <h2 className="title section-title">Sobre</h2>
          <p className={`caption${more ? "" : " clamp2"}`} style={{ padding: "0 16px" }}>{data.description}</p>
          <button type="button" className="chip" style={{ margin: "8px 16px 0" }} onClick={() => setMore((v) => !v)}>
            {more ? "menos" : "mais"}
          </button>
        </section>
      ) : null}
    </Collection>
  );
}
