import { TopBar } from "../components/Layout";
import { usePlayer } from "../state/player";

export function QueueScreen({ onBack }: { onBack: () => void }) {
  const { queue, index, playAt, current } = usePlayer();
  return (
    <div className="screen-fill">
      <TopBar title="Fila" onBack={onBack} />
      <div className="pane pad-bottom">
        {queue.length === 0 ? <p className="caption" style={{ padding: 20 }}>A fila está vazia.</p> : null}
        {queue.map((track, i) => (
          <button key={`${track.id}-${i}`} type="button" className={`queue-item${i === index ? " active" : ""}`} onClick={() => playAt(i)}>
            <img src={track.image_small ?? track.image ?? "/logo.png"} alt="" width={48} height={48} style={{ width: 48, height: 48, borderRadius: 6, objectFit: "cover" }} />
            <span className="row-text">
              <span className="body-strong ellipsis">{track.title}</span>
              <span className="caption ellipsis">{track.artist}</span>
            </span>
            {current?.id === track.id && i === index ? <span className="caption" style={{ color: "var(--accent)" }}>tocando</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
