import { Globe, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { ArtistSummary, CatalogPlaylist, Playlist, SearchResult, Track } from "../api/types";

import { Artwork, PlaylistCover } from "../components/covers";
import { PlaylistRow, TrackRow } from "../components/rows";
import { seedTracks } from "../state/live";
import { usePlayer } from "../state/player";
import { useUi } from "../state/ui";
import { plural } from "../utils/format";

type Tab = "songs" | "playlists" | "artists";
const TAB_LABELS: Record<Tab, string> = { songs: "Músicas", playlists: "Playlists", artists: "Artistas" };
const PLACEHOLDERS: Record<Tab, string> = {
  songs: "O que você quer ouvir?",
  playlists: "Buscar playlists",
  artists: "Buscar artistas",
};
const LIBRARY_DELAY = 200;
const CATALOG_DELAY = 700;

interface SearchMemory {
  query: string;
  tab: Tab;
  library: SearchResult | null;
  catalog: Track[] | null;
  catalogPlaylists: CatalogPlaylist[] | null;
  catalogArtists: ArtistSummary[] | null;
  catalogError: string | null;
  scroll: number;
  stamp: string;
}

const memory: SearchMemory = {
  query: "",
  tab: "songs",
  library: null,
  catalog: null,
  catalogPlaylists: null,
  catalogArtists: null,
  catalogError: null,
  scroll: 0,
  stamp: "",
};

export function SearchScreen() {
  const navigate = useNavigate();
  const { playTracks, current, playing } = usePlayer();
  const { openTrack } = useUi();
  const [query, setQuery] = useState(memory.query);
  const [tab, setTab] = useState<Tab>(memory.tab);
  const [library, setLibrary] = useState<SearchResult | null>(memory.library);
  const [catalog, setCatalog] = useState<Track[] | null>(memory.catalog);
  const [catalogPlaylists, setCatalogPlaylists] = useState<CatalogPlaylist[] | null>(memory.catalogPlaylists);
  const [catalogArtists, setCatalogArtists] = useState<ArtistSummary[] | null>(memory.catalogArtists);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(memory.catalogError);
  const [browse, setBrowse] = useState<Playlist[] | null>(null);
  const latest = useRef(memory.stamp);
  const pane = useRef<HTMLDivElement>(null);
  const q = query.trim();

  useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = memory.scroll;
  }, []);

  useEffect(() => {
    api.playlists().then(setBrowse).catch(() => setBrowse([]));
  }, []);

  useEffect(() => {
    memory.query = query;
    memory.tab = tab;
    memory.library = library;
    memory.catalog = catalog;
    memory.catalogPlaylists = catalogPlaylists;
    memory.catalogArtists = catalogArtists;
    memory.catalogError = catalogError;
    memory.stamp = latest.current;
  }, [query, tab, library, catalog, catalogPlaylists, catalogArtists, catalogError]);

  useEffect(() => {
    const stamp = `${tab}:${q}`;
    if (latest.current !== stamp) {
      setCatalog(null);
      setCatalogPlaylists(null);
      setCatalogArtists(null);
      setCatalogError(null);
    }
    if (!q) {
      latest.current = "";
      setLibrary(null);
      setCatalogLoading(false);
      return;
    }
    const libraryTimer = window.setTimeout(() => {
      api.search(q).then((found) => {
        setLibrary(found);
        seedTracks(found.tracks);
      }).catch(() => undefined);
    }, LIBRARY_DELAY);
    const catalogTimer = window.setTimeout(async () => {
      if (q.length < 2) return;
      const stamp = `${tab}:${q}`;
      latest.current = stamp;
      setCatalogLoading(true);
      setCatalogError(null);
      try {
        if (tab === "songs") {
          const found = await api.catalog(q);
          if (latest.current === stamp) {
            setCatalog(found);
            seedTracks(found);
          }
        } else if (tab === "playlists") {
          const found = await api.catalogPlaylists(q);
          if (latest.current === stamp) setCatalogPlaylists(found);
        } else {
          const found = await api.catalogArtists(q);
          if (latest.current === stamp) setCatalogArtists(found);
        }
      } catch (err) {
        if (latest.current === stamp) setCatalogError((err as Error).message);
      } finally {
        if (latest.current === stamp) setCatalogLoading(false);
      }
    }, CATALOG_DELAY);
    return () => {
      window.clearTimeout(libraryTimer);
      window.clearTimeout(catalogTimer);
    };
  }, [q, tab]);

  const libSource = { type: "search" as const, name: `Sua biblioteca: ${q}` };
  const catSource = { type: "search" as const, name: `YouTube Music: ${q}` };

  return (
    <div className="screen-fill">
      <div className="screen-head" style={{ paddingBottom: 0 }}>
        <h1 className="display">Buscar</h1>
      </div>
      <div className="sticky-tools">
        <div className="search-input">
          <Search size={20} color="var(--bg)" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={PLACEHOLDERS[tab]}
            autoCorrect="off"
            enterKeyHint="search"
          />
          {query ? (
            <button type="button" className="icon-btn" aria-label="Limpar" onClick={() => setQuery("")} style={{ color: "var(--bg)" }}>
              <X size={18} />
            </button>
          ) : null}
        </div>
        <div className="chip-row">
          {(["songs", "playlists", "artists"] as Tab[]).map((key) => (
            <button key={key} type="button" className={`chip${tab === key ? " active" : ""}`} onClick={() => setTab(key)}>
              {TAB_LABELS[key]}
            </button>
          ))}
        </div>
      </div>
      <div
        className="pane pad-bottom"
        ref={pane}
        onScroll={(e) => {
          memory.scroll = e.currentTarget.scrollTop;
        }}
      >
        {q ? (
          tab === "songs" ? (
            <>
              {(library?.tracks.length ?? 0) > 0 ? (
                <>
                  <div className="search-head"><span className="overline">Na sua biblioteca</span></div>
                  {library!.tracks.map((t, i) => (
                    <TrackRow
                      key={t.id}
                      track={t}
                      active={current?.id === t.id}
                      playing={playing}
                      onPress={() => playTracks(library!.tracks, i, libSource)}
                      onMore={() => openTrack(t, libSource)}
                    />
                  ))}
                </>
              ) : null}
              <div className="search-head">
                <Globe size={16} />
                <span className="overline" style={{ flex: 1 }}>No YouTube Music</span>
                {catalogLoading ? <span className="spinner" /> : null}
              </div>
              {catalogError ? <p className="caption" style={{ padding: "8px 16px" }}>{catalogError}</p> : null}
              {!catalogLoading && catalog && catalog.length === 0 && !catalogError ? (
                <p className="caption" style={{ padding: "8px 16px" }}>Nada encontrado para “{q}”.</p>
              ) : null}
              {q.length < 2 ? <p className="caption" style={{ padding: "8px 16px" }}>Digite pelo menos 2 letras.</p> : null}
              {(catalog ?? []).map((t, i) => (
                <TrackRow
                  key={t.id}
                  track={t}
                  active={current?.id === t.id}
                  playing={playing}
                  onPress={() => playTracks(catalog!, i, catSource)}
                  onMore={() => openTrack(t, catSource)}
                />
              ))}
            </>
          ) : tab === "artists" ? (
            <>
              <div className="search-head">
                <Globe size={16} />
                <span className="overline" style={{ flex: 1 }}>No YouTube Music</span>
                {catalogLoading ? <span className="spinner" /> : null}
              </div>
              {catalogError ? <p className="caption" style={{ padding: "8px 16px" }}>{catalogError}</p> : null}
              {!catalogLoading && catalogArtists && catalogArtists.length === 0 && !catalogError ? (
                <p className="caption" style={{ padding: "8px 16px" }}>Nenhum artista encontrado para “{q}”.</p>
              ) : null}
              {q.length < 2 ? <p className="caption" style={{ padding: "8px 16px" }}>Digite pelo menos 2 letras.</p> : null}
              {(catalogArtists ?? []).map((a) => (
                <button key={a.id} type="button" className="row-hit" style={{ width: "100%" }} onClick={() => navigate(`/artista/${a.id}`)}>
                  <Artwork uri={a.image_small ?? a.image} size={60} radius={30} />
                  <span className="row-text">
                    <span className="body-strong ellipsis">{a.name}</span>
                    <span className="caption ellipsis">Artista{a.subscribers ? ` · ${a.subscribers} inscritos` : ""}</span>
                  </span>
                </button>
              ))}
            </>
          ) : (
            <>
              {(library?.playlists.length ?? 0) > 0 ? (
                <>
                  <div className="search-head"><span className="overline">Na sua biblioteca</span></div>
                  {library!.playlists.map((p) => (
                    <PlaylistRow key={p.id} playlist={p} onPress={() => navigate(`/playlist/${p.id}`)} />
                  ))}
                </>
              ) : null}
              <div className="search-head">
                <Globe size={16} />
                <span className="overline" style={{ flex: 1 }}>No YouTube Music</span>
                {catalogLoading ? <span className="spinner" /> : null}
              </div>
              {(catalogPlaylists ?? []).map((p) => (
                <button key={p.id} type="button" className="row-hit" style={{ width: "100%" }} onClick={() => navigate(`/catalog/${p.id}`)}>
                  <img src={p.image_small ?? p.image ?? "/logo.png"} alt="" width={60} height={60} style={{ width: 60, height: 60, borderRadius: 6, objectFit: "cover" }} />
                  <span className="row-text">
                    <span className="body-strong ellipsis">{p.name}</span>
                    <span className="caption ellipsis">
                      Playlist{p.owner ? ` · ${p.owner}` : ""}
                      {p.count ? ` · ${plural(p.count, "música", "músicas")}` : ""}
                    </span>
                  </span>
                </button>
              ))}
            </>
          )
        ) : (
          <>
            {browse?.length ? <h2 className="subtitle" style={{ padding: "8px 16px 4px" }}>Suas playlists</h2> : null}
            <div className="browse-grid">
              {(browse ?? []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="browse-tile"
                  style={{ background: `color-mix(in srgb, ${p.color ?? "#2b3a32"} 88%, white)` }}
                  onClick={() => navigate(`/playlist/${p.id}`)}
                >
                  <strong className="clamp2">{p.name}</strong>
                  <span className="tilt">
                    <PlaylistCover playlist={p} size={72} radius={8} />
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
