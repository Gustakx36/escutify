import { Radio } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";

import { api } from "../api/client";
import type { RadioDetail } from "../api/types";
import { Collection } from "../components/Collection";
import { Artwork } from "../components/covers";
import { plural } from "../utils/format";

/**
 * "Rádio" da música, como o "Iniciar rádio" do YouTube Music: a própria música
 * primeiro e depois as parecidas. Toca como uma playlist (sem salvar).
 */
export function RadioScreen() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<RadioDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setData(null);
    setError(null);
    api.radio(id).then(setData).catch((err: Error) => setError(err.message));
  }, [id]);

  const tracks = useMemo(() => (data ? [data.seed, ...data.tracks] : null), [data]);

  if (!data || !tracks) {
    return (
      <div className="pane">
        {error ? (
          <p className="caption" style={{ padding: "96px 24px", textAlign: "center" }}>
            Não deu para montar o rádio. {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <Collection
      source={{ type: "radio", id: data.id, name: data.name }}
      title={data.name}
      color={data.color}
      cover={
        <span className="radio-cover">
          <Artwork uri={data.image ?? data.image_small} size={220} radius={12} color={data.color} />
          <span className="radio-badge" aria-hidden>
            <Radio size={18} />
          </span>
        </span>
      }
      meta={
        <span>
          Baseado em {data.seed.artist} · {plural(tracks.length, "música", "músicas")}
        </span>
      }
      tracks={tracks}
    />
  );
}
