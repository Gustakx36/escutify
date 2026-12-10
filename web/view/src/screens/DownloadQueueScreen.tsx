import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api } from "../api/client";
import type { AdminQueue } from "../api/types";
import { TopBar } from "../components/Layout";
import { ProgressRing } from "../components/status";
import { useUi } from "../state/ui";
import { capitalize, formatBytes, plural } from "../utils/format";

const REFRESH_MS = 4000;

/** Fila de "salvar tudo no servidor" de todo mundo (só admin). */
export function DownloadQueueScreen() {
  const { toast } = useUi();
  const [data, setData] = useState<AdminQueue | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => api.adminQueue().then(setData).catch((err: Error) => toast(err.message, "error")), [toast]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const remove = async (id: string) => {
    setBusy(id);
    try {
      await api.removeFromQueue(id);
      setData((d) => (d ? { ...d, queued: d.queued - 1, items: d.items.filter((i) => i.id !== id) } : d));
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const clear = async () => {
    if (!data?.queued || !window.confirm(`Tirar ${plural(data.queued, "música", "músicas")} da fila?`)) return;
    try {
      const { removed } = await api.clearQueue();
      toast(`${plural(removed, "música removida", "músicas removidas")} da fila`, "success");
      void load();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <div className="screen-fill">
      <TopBar title="Fila de downloads" />
      <div className="pane pad-bottom">
        <div className="stat-strip">
          <div>
            <strong>{data ? data.queued : "…"}</strong>
            <span className="caption">na fila</span>
          </div>
          <div>
            <strong>{data ? data.downloading : "…"}</strong>
            <span className="caption">baixando agora</span>
          </div>
          <div>
            <strong>{data ? data.saved_total : "…"}</strong>
            <span className="caption">{data ? `salvas · ${formatBytes(data.saved_bytes)}` : "salvas"}</span>
          </div>
        </div>

        {data && data.items.length === 0 ? (
          <p className="caption" style={{ padding: "20px 16px" }}>Nada na fila agora.</p>
        ) : null}

        {data && data.items.length > 0 ? (
          <div className="queue-admin-head">
            <span className="overline">Na fila</span>
            <button type="button" className="btn-secondary queue-admin-clear" onClick={clear}>
              Esvaziar fila
            </button>
          </div>
        ) : null}

        {data?.items.map((item) => (
          <div key={item.id} className="access-row queue-admin-row">
            <img src={item.image ?? "/logo.png"} alt="" width={44} height={44} className="queue-admin-art" />
            <span className="row-text">
              <span className="body-strong ellipsis">{item.title}</span>
              <span className="caption ellipsis">
                {item.artist}
                {item.owner ? ` · ${capitalize(item.owner)}` : ""}
              </span>
            </span>
            {item.downloading ? <ProgressRing progress={item.progress} size={22} stroke={2.5} /> : null}
            <button
              type="button"
              className="icon-btn"
              aria-label={`Tirar “${item.title}” da fila`}
              disabled={busy === item.id}
              onClick={() => void remove(item.id)}
            >
              <X size={20} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
