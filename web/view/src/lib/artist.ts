import { useNavigate } from "react-router-dom";

import { api } from "../api/client";
import type { ArtistRef, Track } from "../api/types";
import { useUi } from "../state/ui";

/** Artistas da faixa; servidor antigo (sem `artists`) → só o nome. */
export function trackArtists(track: Track): ArtistRef[] {
  if (track.artists?.length) return track.artists;
  return track.artist ? [{ name: track.artist, id: null }] : [];
}

/** Abre a página do artista; sem id (faixa do Spotify) resolve pelo nome antes. */
export function useOpenArtist() {
  const navigate = useNavigate();
  const { toast } = useUi();
  return async (artist: ArtistRef) => {
    if (artist.id) {
      navigate(`/artista/${artist.id}`);
      return;
    }
    try {
      const found = await api.resolveArtist(artist.name);
      navigate(`/artista/${found.id}`);
    } catch {
      toast("Artista não encontrado", "error");
    }
  };
}
