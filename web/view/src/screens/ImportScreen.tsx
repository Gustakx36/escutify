import { Link, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { withNameConflict } from "../lib/nameConflict";
import { useUi } from "../state/ui";

const STEPS = ["Spotify ou YouTube Music → Compartilhar → Copiar link", "A playlist precisa ser pública"];

export function ImportScreen() {
  const navigate = useNavigate();
  const { askName, toast } = useUi();
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const playlist = await withNameConflict((choice) => api.importPlaylist(url.trim(), choice), askName);
      if (!playlist) return;
      toast(
        playlist.existing ? `Você já tinha “${playlist.name}”` : `“${playlist.name}” adicionada · ${playlist.track_count} músicas`,
        playlist.existing ? "info" : "success",
      );
      navigate(`/playlist/${playlist.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível importar.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="screen-fill">
      <div className="topbar">
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={() => navigate(-1)}><X size={24} /></button>
        <h1 />
        <div className="slot" />
      </div>
      <div className="pane pad-bottom" style={{ paddingTop: 8, paddingLeft: 22, paddingRight: 22 }}>
        <img src="/logo.png" alt="" width={96} height={96} style={{ width: 96, height: 96, margin: "8px auto 12px", objectFit: "contain" }} />
        <h1 className="display" style={{ textAlign: "center", marginBottom: 18 }}>Importar playlist</h1>
        <div className={`field${error ? " error" : ""}`}>
          <Link size={18} color="var(--text-muted)" />
          <input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            placeholder="Link da playlist"
            autoCapitalize="off"
            autoCorrect="off"
            inputMode="url"
            onKeyDown={(e) => e.key === "Enter" && url.trim().length >= 10 && !loading && void submit()}
          />
        </div>
        {error ? <p className="caption" style={{ color: "var(--danger)" }}>{error}</p> : null}
        <button type="button" className="btn-primary" style={{ marginTop: 14 }} disabled={url.trim().length < 10 || loading} onClick={submit}>
          {loading ? "Lendo a playlist…" : "Importar"}
        </button>
        <ol className="caption" style={{ marginTop: 28, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
          {STEPS.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </div>
    </div>
  );
}
