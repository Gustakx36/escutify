import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { CatalogPlaylistDetail } from "../api/types";
import { Collection } from "../components/Collection";
import { Artwork } from "../components/covers";
import { useUi } from "../state/ui";
import { plural } from "../utils/format";

export function CatalogPlaylistScreen() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useUi();
  const [data, setData] = useState<CatalogPlaylistDetail | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.catalogPlaylist(id).then(setData).catch(() => setData(null));
  }, [id]);

  if (!data) return <div className="pane" />;

  const save = async () => {
    if (data.saved_id) {
      navigate(`/playlist/${data.saved_id}`);
      return;
    }
    setSaving(true);
    try {
      const { queued } = await api.catalogPlaylistDownload(data.id);
      toast(queued ? `Salvando ${queued} músicas` : "Playlist salva", "success");
      const fresh = await api.catalogPlaylist(data.id);
      setData(fresh);
      if (fresh.saved_id) navigate(`/playlist/${fresh.saved_id}`);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Collection
      source={{ type: "search", name: data.name }}
      title={data.name}
      color={data.color}
      cover={<Artwork uri={data.image ?? data.image_small} size={220} radius={12} color={data.color} />}
      meta={
        <span>
          {data.owner ? `${data.owner} · ` : ""}
          {plural(data.track_count, "música", "músicas")}
          <button type="button" className="chip" style={{ marginLeft: 10 }} disabled={saving} onClick={save}>
            {data.saved_id ? "Abrir salva" : saving ? "Salvando…" : "Salvar"}
          </button>
        </span>
      }
      tracks={data.tracks}
    />
  );
}
