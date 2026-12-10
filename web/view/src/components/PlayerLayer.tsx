import { useEffect, useRef, useState, type ReactNode } from "react";

import type { Track } from "../api/types";
import { ChooseVersionScreen } from "../screens/ChooseVersionScreen";
import { NowPlayingScreen } from "../screens/NowPlayingScreen";
import { QueueScreen } from "../screens/QueueScreen";
import { usePlayer } from "../state/player";
import { useUi } from "../state/ui";

export function PlayerLayer() {
  const { current } = usePlayer();
  const { playerOpen, setPlayerOpen, queueOpen, setQueueOpen, versionTrack, closeVersion } = useUi();

  useEffect(() => {
    if (!current && playerOpen) setPlayerOpen(false);
  }, [current, playerOpen, setPlayerOpen]);

  return (
    <>
      <div className={`player-layer${playerOpen ? " open" : ""}`} aria-hidden={!playerOpen}>
        <NowPlayingScreen onClose={() => setPlayerOpen(false)} />
        <Presence open={queueOpen && playerOpen}>
          <QueueScreen onBack={() => setQueueOpen(false)} />
        </Presence>
      </div>
      <Presence open={!!versionTrack} sheet>
        {versionTrack ? <VersionPane track={versionTrack} onBack={closeVersion} /> : null}
      </Presence>
    </>
  );
}

function VersionPane({ track, onBack }: { track: Track; onBack: () => void }) {
  return <ChooseVersionScreen track={track} onBack={onBack} />;
}

/** Entra e sai com o mesmo movimento, sem desmontar no meio da animação. */
function Presence({ open, sheet, children }: { open: boolean; sheet?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  const [on, setOn] = useState(false);
  const last = useRef(children);
  if (open && children) last.current = children;

  useEffect(() => {
    if (!open) {
      setOn(false);
      const timer = window.setTimeout(() => setShown(false), 460);
      return () => window.clearTimeout(timer);
    }
    setShown(true);
    setOn(false);
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setOn(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(inner);
    };
  }, [open]);

  if (!shown || !last.current) return null;
  const className = `${sheet ? "player-layer" : "sub-layer"}${on ? " open" : ""}`;
  return <div className={className}>{open ? children : last.current}</div>;
}
