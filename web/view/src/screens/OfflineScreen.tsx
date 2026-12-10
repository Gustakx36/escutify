import { CircleStop, Smartphone } from "lucide-react";
import { useMemo } from "react";

import { Collection } from "../components/Collection";
import { cancelQueue, useOffline } from "../state/offline";

export function OfflineCover({ size, radius = 6 }: { size: number; radius?: number }) {
  return (
    <div className="cover offline-cover" style={{ width: size, height: size, borderRadius: radius }}>
      <Smartphone size={size * 0.4} />
    </div>
  );
}

/** Andamento da fila de downloads no aparelho (some quando não há nada baixando). */
export function OfflineProgress() {
  const { queue, downloading, failed } = useOffline();
  if (!queue.length && !failed) return null;
  const current = queue.find((t) => t.id === downloading?.id) ?? queue[0];
  const ratio = downloading?.total ? downloading.received / downloading.total : null;
  return (
    <div className="offline-progress">
      {queue.length ? (
        <>
          <div className="row-text">
            <span className="body-strong">
              Baixando no iPhone · {queue.length} {queue.length === 1 ? "música" : "músicas"}
            </span>
            <span className="caption ellipsis">
              {current ? `${current.title} — ${current.artist}` : ""}
              {ratio != null ? ` · ${Math.round(ratio * 100)}%` : ""}
            </span>
            <span className="mini-progress"><span style={{ width: `${(ratio ?? 0) * 100}%` }} /></span>
          </div>
          <button type="button" className="icon-btn" aria-label="Parar downloads" onClick={cancelQueue}>
            <CircleStop size={20} />
          </button>
        </>
      ) : (
        <span className="caption">
          {failed} {failed === 1 ? "música não baixou" : "músicas não baixaram"} (sem conexão?). Tente de novo.
        </span>
      )}
    </div>
  );
}

export function OfflineScreen() {
  const { tracks } = useOffline();
  const newestFirst = useMemo(() => [...tracks].reverse(), [tracks]);
  return (
    <Collection
      source={{ type: "offline", name: "No iPhone" }}
      title="No iPhone"
      color="#1d2a24"
      cover={<OfflineCover size={220} radius={12} />}
      meta={
        <>
          <span className="caption">Tocam sem internet</span>
          <OfflineProgress />
        </>
      }
      tracks={newestFirst}
      empty={
        <p className="caption" style={{ padding: "0 16px" }}>
          Nenhuma música baixada. No menu de uma música ou playlist, toque em “Baixar no iPhone”.
        </p>
      }
    />
  );
}
