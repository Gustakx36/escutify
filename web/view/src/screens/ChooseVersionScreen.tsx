import { Check, Play, RefreshCw, Square } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api } from "../api/client";
import type { Candidate, Track } from "../api/types";
import { TopBar } from "../components/Layout";
import { seedTracks } from "../state/live";
import { usePlayer } from "../state/player";
import { stopPreview, togglePreview, usePreview } from "../state/preview";
import { useUi } from "../state/ui";
import { formatClock, formatDuration } from "../utils/format";

export function ChooseVersionScreen({ track, onBack }: { track: Track; onBack: () => void }) {
  const { toast } = useUi();
  const { adoptTrack } = usePlayer();
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [link, setLink] = useState("");

  const load = useCallback(async (refresh = false) => {
    if (!track) return;
    setLoading(true);
    try {
      setCandidates(await api.candidates(track.id, refresh));
    } catch (err) {
      toast((err as Error).message, "error");
      setCandidates((prev) => prev ?? []);
    } finally {
      setLoading(false);
    }
  }, [toast, track]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => {
    void stopPreview();
  }, []);

  const choose = async (video: string) => {
    setSaving(video);
    try {
      await stopPreview();
      const updated = await api.setMatch(track.id, video);
      seedTracks([updated], { override: true });
      adoptTrack(updated);
      toast("Versão trocada", "success");
      onBack();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(null);
    }
  };

  const original = (track.duration_ms ?? 0) / 1000;
  const currentId = track.match?.video_id;

  return (
    <div className="screen-fill">
      <TopBar
        title="Escolher versão"
        onBack={() => {
          void stopPreview();
          onBack();
        }}
        right={
          <button type="button" className="icon-btn" aria-label="Buscar de novo" disabled={loading} onClick={() => load(true)}>
            <RefreshCw size={20} />
          </button>
        }
      />
      <div className="pane pad-bottom">
        <div className="version-head">
          <div className="version-track">
            <img src={track.image_small ?? track.image ?? "/logo.png"} alt="" width={56} height={56} style={{ width: 56, height: 56, borderRadius: 6, objectFit: "cover" }} />
            <div className="row-text">
              <div className="body-strong ellipsis">{track.title}</div>
              <div className="caption ellipsis">{track.artist} · {formatDuration(track.duration_ms)} no Spotify</div>
            </div>
          </div>
          <div className="version-link">
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="Ou cole um link do YouTube"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <button type="button" className="btn-primary" style={{ width: "auto", padding: "0 16px" }} disabled={link.trim().length < 11 || saving === link} onClick={() => choose(link.trim())}>
              Usar
            </button>
          </div>
          {loading && !candidates?.length ? <div className="spinner" style={{ margin: "12px auto" }} /> : null}
        </div>
        <div className="version-list">
          {(candidates ?? []).map((item) => {
            const selected = item.video_id === currentId;
            const diff = item.duration && original ? Math.round(item.duration - original) : null;
            return (
              <div key={item.video_id} className={`candidate${selected ? " on" : ""}`}>
                <PreviewThumb candidate={item} />
                <button type="button" className="row-text" style={{ color: "inherit", textAlign: "left" }} disabled={selected || saving === item.video_id} onClick={() => choose(item.video_id)}>
                  <span className="body-strong" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{item.title}</span>
                  <span className="caption ellipsis">{item.artist}{item.album ? ` · ${item.album}` : ""}</span>
                  <span className="tags">
                    <span className="tag">{item.kind === "song" ? "Música" : "Vídeo"}</span>
                    {item.duration ? (
                      <span className={`tag${diff !== null && Math.abs(diff) > 8 ? " warn" : ""}`}>
                        {formatClock(item.duration)}{diff ? ` (${diff > 0 ? "+" : ""}${diff}s)` : ""}
                      </span>
                    ) : null}
                    {item.score != null ? <span className="tag">{Math.max(0, Math.round(Math.min(1, item.score) * 100))}% parecida</span> : null}
                  </span>
                </button>
                {saving === item.video_id ? <span className="spinner" /> : selected ? <Check size={22} color="var(--accent)" strokeWidth={3} /> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PreviewThumb({ candidate }: { candidate: Candidate }) {
  const preview = usePreview();
  const { toast } = useUi();
  const current = preview.videoId === candidate.video_id;
  return (
    <button
      type="button"
      className={`thumb${current ? " on" : ""}`}
      aria-label={current ? "Parar prévia" : "Ouvir prévia"}
      onClick={async () => {
        const ok = await togglePreview(candidate.video_id, candidate.duration);
        if (!ok) toast("Não consegui tocar a prévia.", "error");
      }}
    >
      {candidate.thumbnail ? <img src={candidate.thumbnail} alt="" /> : null}
      <span>
        {current && preview.loading ? <span className="spinner" /> : current ? <Square size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </span>
    </button>
  );
}
