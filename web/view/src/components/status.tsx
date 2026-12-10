import { Check, CircleStop, CloudDownload, HardDrive, Search, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api } from "../api/client";
import type { Playlist, Track, TrackStatus } from "../api/types";
import { markStopped, nudgeLive, setPlaylistQueue, useLive, usePlaylistLive } from "../state/live";
import { offlineEnabled, useOffline } from "../state/offline";
import { useSettings } from "../state/settings";
import { useUi } from "../state/ui";
import { plural } from "../utils/format";

const SHADE = "rgba(5, 7, 6, 0.62)";

/** Não está no servidor: sombra. Baixando: a sombra recua da esquerda para a direita. */
export function ServerShade({ status, progress }: { status: TrackStatus; progress: number | null }) {
  if (status === "cached") return null;
  if (status === "downloading") {
    if (progress == null) return <span className="server-shade pulse" style={{ background: SHADE }} />;
    const left = Math.max(0, Math.min(1, progress));
    return <span className="server-shade" style={{ background: SHADE, width: `${(1 - left) * 100}%` }} />;
  }
  return <span className="server-shade" style={{ background: SHADE }} />;
}

export function ProgressRing({ progress, size = 14, stroke = 2 }: { progress: number | null; size?: number; stroke?: number }) {
  const p = progress == null ? 0.25 : Math.max(0.04, Math.min(1, progress));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <svg
      className={progress == null ? "ring-spin" : undefined}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden
    >
      <circle cx={mid} cy={mid} r={r} fill="none" stroke="color-mix(in srgb, var(--accent) 22%, transparent)" strokeWidth={stroke} />
      <circle
        cx={mid}
        cy={mid}
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${c * p} ${c}`}
        transform={`rotate(-90 ${mid} ${mid})`}
      />
    </svg>
  );
}

/** ✓ só no app instalado no iPhone, para música baixada NO APARELHO (anel enquanto baixa).
 *  Na web não há ✓; o anel mostra o servidor baixando a música que está tocando. */
export function ServerBadge({ track }: { track: Track }) {
  const live = useLive(track);
  const offline = useOffline();
  if (offlineEnabled) {
    if (offline.tracks.some((t) => t.id === track.id)) {
      return (
        <span className="saved-check" aria-label="Baixada no iPhone">
          <Check size={10} strokeWidth={3.4} />
        </span>
      );
    }
    if (offline.downloading?.id === track.id) {
      const { received, total } = offline.downloading;
      return <ProgressRing progress={total ? received / total : null} />;
    }
    return null;
  }
  if (live.status === "downloading") return <ProgressRing progress={live.progress} />;
  return null;
}

export function SourceChip({ track }: { track: Track }) {
  const live = useLive(track);
  let icon = <CloudDownload size={13} />;
  let label = "Streaming · vai ficar salva no servidor";
  let tone = "muted";
  if (live.status === "cached") {
    icon = <HardDrive size={13} />;
    label = "Tocando do seu servidor";
    tone = "accent";
  } else if (live.status === "downloading") {
    label = live.progress != null ? `Streaming · salvando ${Math.round(live.progress * 100)}%` : "Streaming · salvando…";
    tone = "accent";
  } else if (live.status === "pending") {
    icon = <Search size={13} />;
    label = "Procurando no YouTube…";
  } else if (live.status === "unavailable") {
    icon = <TriangleAlert size={13} />;
    label = "Música não encontrada";
    tone = "warn";
  }
  return <span className={`source-chip ${tone}`}>{icon}{label}</span>;
}

type Phase = "hidden" | "active" | "done";

function usePhase(playlist: Pick<Playlist, "id" | "cached_count"> & { queued?: number }) {
  const live = usePlaylistLive(playlist);
  const active = live.queued > 0;
  const [phase, setPhase] = useState<Phase>(active ? "active" : "hidden");
  const wasActive = useRef(active);

  useEffect(() => {
    if (active) {
      setPhase("active");
      wasActive.current = true;
      return;
    }
    if (!wasActive.current) {
      setPhase("hidden");
      return;
    }
    wasActive.current = false;
    if (live.stopped) {
      setPhase("hidden");
      return;
    }
    setPhase("done");
    const timer = window.setTimeout(() => setPhase("hidden"), 1400);
    return () => window.clearTimeout(timer);
  }, [active, live.stopped]);

  return { live, phase };
}

function savedOnServer(playlist: Playlist, cached: number) {
  const ids = playlist.available_ids ?? [];
  if (ids.length > 0) return cached >= ids.length;
  return playlist.track_count > 0 && cached >= playlist.track_count;
}

export function DownloadRing({ playlist, size = 30 }: { playlist: Playlist; size?: number }) {
  const { live, phase } = usePhase(playlist);
  if (phase === "hidden") {
    if (!savedOnServer(playlist, live.cached || playlist.cached_count)) return <span style={{ width: size }} />;
    return (
      <span className="saved-mark" title="Tudo salvo no servidor">
        <CloudDownload size={22} color="var(--accent)" />
      </span>
    );
  }
  const ratio = playlist.track_count ? live.cached / playlist.track_count : 0;
  if (phase === "done") {
    return (
      <span className="saved-check pop" style={{ width: size, height: size }} aria-label="Salvo no servidor">
        <Check size={size * 0.5} strokeWidth={3.2} />
      </span>
    );
  }
  return (
    <span className="dl-ring" style={{ width: size, height: size }} aria-label={`Salvando ${Math.round(ratio * 100)}%`}>
      <ProgressRing progress={ratio} size={size} stroke={3} />
      <span className="dl-pct">{Math.round(ratio * 100)}</span>
    </span>
  );
}

export function DownloadBar({ playlist }: { playlist: Pick<Playlist, "id" | "cached_count" | "track_count"> & { queued?: number } }) {
  const { live, phase } = usePhase(playlist);
  if (phase === "hidden") return null;
  const ratio = playlist.track_count ? Math.max(0, Math.min(1, live.cached / playlist.track_count)) : 0;
  if (phase === "done") {
    return (
      <div className="dl-bar done">
        <span className="saved-check sm"><Check size={11} strokeWidth={3.4} /></span>
        Salvo no servidor
      </div>
    );
  }
  return (
    <div className="dl-bar">
      <span>Salvando {live.cached} de {playlist.track_count}</span>
      <span className="dl-track"><span style={{ width: `${ratio * 100}%` }} /></span>
    </div>
  );
}

export function SavedLine({ playlist }: { playlist: Playlist }) {
  const live = usePlaylistLive(playlist);
  if (live.queued > 0) {
    return <div className="caption ellipsis" style={{ color: "var(--accent)" }}>Salvando {live.cached}/{playlist.track_count}</div>;
  }
  return <div className="caption ellipsis">{plural(playlist.track_count, "música", "músicas")}</div>;
}

/** ☁ salvar tudo no servidor ↔ ■ parar, conforme a fila (tempo real). */
export function ServerDownloadButton({ playlist }: { playlist: Playlist & { queued?: number } }) {
  const live = usePlaylistLive(playlist);
  const { toast } = useUi();
  const { isAdmin } = useSettings();
  const [busy, setBusy] = useState(false);
  const saved = savedOnServer(playlist, live.cached || playlist.cached_count);

  const start = async () => {
    setBusy(true);
    try {
      const { queued } = await api.downloadPlaylist(playlist.id);
      setPlaylistQueue(playlist.id, queued, live.cached || playlist.cached_count);
      nudgeLive();
      toast(queued ? `${queued} músicas na fila do servidor` : "Tudo já está salvo", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await api.cancelPlaylistDownload(playlist.id);
      markStopped(playlist.id);
      nudgeLive();
      toast("Download parado", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  if (live.queued > 0 && !isAdmin) {
    // só o admin para a fila do servidor: aqui é só o aviso
    return (
      <span className="icon-btn" role="img" aria-label="Salvando no servidor" title="Salvando no servidor">
        <CloudDownload size={22} color="var(--accent)" className="saving-pulse" />
      </span>
    );
  }
  if (live.queued > 0) {
    return (
      <button type="button" className="icon-btn" aria-label="Parar download" disabled={busy} onClick={stop}>
        <CircleStop size={22} color="var(--accent)" />
      </button>
    );
  }
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={saved ? "Tudo salvo no servidor" : "Salvar tudo no servidor"}
      disabled={busy}
      onClick={start}
    >
      <CloudDownload size={22} color={saved ? "var(--accent)" : "var(--text-muted)"} />
    </button>
  );
}
