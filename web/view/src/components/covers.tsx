import {
  Bird,
  Cat,
  Castle,
  Swords,
  Fish,
  Flame,
  Guitar,
  Headphones,
  Heart,
  History,
  Leaf,
  Moon,
  Mountain,
  Music,
  Plane,
  Rocket,
  Sailboat,
  Sun,
  TreePine,
  type LucideIcon,
} from "lucide-react";

import type { Playlist } from "../api/types";

const ICONS: Record<string, LucideIcon> = {
  knight: Swords,
  rook: Castle,
  bird: Bird,
  plane: Plane,
  tree: TreePine,
  rocket: Rocket,
  cat: Cat,
  fish: Fish,
  mountain: Mountain,
  moon: Moon,
  sun: Sun,
  flame: Flame,
  leaf: Leaf,
  guitar: Guitar,
  headphones: Headphones,
  sailboat: Sailboat,
};

export const PLAYLIST_ICON_KEYS = Object.keys(ICONS);

export function Artwork({
  uri,
  size,
  radius = 6,
  color,
}: {
  uri?: string | null;
  size: number;
  radius?: number;
  color?: string | null;
}) {
  return (
    <div className="cover" style={{ width: size, height: size, borderRadius: radius, background: color ?? "#1d2420" }}>
      {uri ? <img src={uri} alt="" /> : (
        <div className="cover-fallback" style={{ color: "rgba(255,255,255,0.55)" }}>
          <Music size={size * 0.38} />
        </div>
      )}
    </div>
  );
}

function Mosaic({ covers, size, radius }: { covers: string[]; size: number; radius: number }) {
  const cells = covers.slice(0, 4);
  const cls = cells.length === 4 ? "n4" : cells.length === 3 ? "n3" : cells.length === 2 ? "n2" : "";
  return (
    <div className="cover" style={{ width: size, height: size, borderRadius: radius }}>
      {cells.length <= 1 ? (
        <img src={cells[0]} alt="" />
      ) : cells.length === 3 ? (
        <div className={`mosaic ${cls}`}>
          <img src={cells[0]} alt="" style={{ width: "50%", height: "100%", objectFit: "cover" }} />
          <div className="stack">
            <img src={cells[1]} alt="" style={{ width: "100%", height: "50%", objectFit: "cover" }} />
            <img src={cells[2]} alt="" style={{ width: "100%", height: "50%", objectFit: "cover" }} />
          </div>
        </div>
      ) : (
        <div className={`mosaic ${cls}`} style={cells.length === 2 ? undefined : { display: "grid" }}>
          {cells.map((uri) => (
            <img key={uri} src={uri} alt="" style={{ width: cells.length === 2 ? "50%" : "100%", height: cells.length === 2 ? "100%" : "100%", objectFit: "cover" }} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PlaylistCover({
  playlist,
  size,
  radius = 6,
}: {
  playlist: Pick<Playlist, "image" | "image_small" | "color" | "source" | "icon" | "covers">;
  size: number;
  radius?: number;
}) {
  if (!playlist.source) {
    if (playlist.covers?.length) return <Mosaic covers={playlist.covers} size={size} radius={radius} />;
    const Icon = ICONS[playlist.icon ?? "headphones"] ?? Headphones;
    return (
      <div className="cover" style={{ width: size, height: size, borderRadius: radius, background: "#1d2420" }}>
        <div className="cover-fallback" style={{ color: "#7c8580" }}>
          <Icon size={size * 0.46} strokeWidth={1.6} />
        </div>
      </div>
    );
  }
  const uri = size > 120 ? playlist.image ?? playlist.image_small : playlist.image_small ?? playlist.image;
  return <Artwork uri={uri} size={size} radius={radius} color={playlist.color} />;
}

export function LikedCover({ size, radius = 6 }: { size: number; radius?: number }) {
  return (
    <div className="cover liked-cover" style={{ width: size, height: size, borderRadius: radius }}>
      <Heart size={size * 0.38} fill="white" color="white" />
    </div>
  );
}

export function LastPlayedCover({ size, radius = 6 }: { size: number; radius?: number }) {
  return (
    <div className="cover last-cover" style={{ width: size, height: size, borderRadius: radius }}>
      <History size={size * 0.4} />
    </div>
  );
}
