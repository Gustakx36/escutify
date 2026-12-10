import {
  Bird,
  Cat,
  ChessKnight,
  ChessRook,
  Fish,
  Flame,
  Guitar,
  Headphones,
  Leaf,
  Moon,
  Mountain,
  Plane,
  Rocket,
  Sailboat,
  Sun,
  TreePine,
  type LucideIcon,
} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';

import type {Playlist} from '../api/types';
import {palette} from '../theme';
import {Artwork} from './Artwork';

/** Silhuetas para identificar playlists criadas no app (aparecem enquanto estão vazias). */
export const PLAYLIST_ICONS: Record<string, LucideIcon> = {
  knight: ChessKnight,
  rook: ChessRook,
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
export const DEFAULT_PLAYLIST_ICON = 'headphones';

const SILHOUETTE = '#7c8580';

export function IconCover({icon, size, radius = 6}: {icon: string | null; size: number; radius?: number}) {
  const Icon = PLAYLIST_ICONS[icon ?? DEFAULT_PLAYLIST_ICON] ?? PLAYLIST_ICONS[DEFAULT_PLAYLIST_ICON];
  return (
    <View style={[styles.icon, {width: size, height: size, borderRadius: radius}]}>
      <Icon size={size * 0.46} color={SILHOUETTE} fill={SILHOUETTE} strokeWidth={1.4} />
    </View>
  );
}

/** Mosaico com as capas das 1–4 primeiras músicas. */
function Mosaic({covers, size, radius}: {covers: string[]; size: number; radius: number}) {
  const half = size / 2;
  const tile = (uri: string, w: number, h: number) => (
    <Artwork key={uri} uri={uri} size={Math.max(w, h)} radius={0} style={{width: w, height: h}} />
  );
  let content: React.ReactNode;
  if (covers.length === 1) {
    content = tile(covers[0], size, size);
  } else if (covers.length === 2) {
    content = (
      <View style={styles.row}>
        {tile(covers[0], half, size)}
        {tile(covers[1], half, size)}
      </View>
    );
  } else if (covers.length === 3) {
    content = (
      <View style={styles.row}>
        {tile(covers[0], half, size)}
        <View>
          {tile(covers[1], half, half)}
          {tile(covers[2], half, half)}
        </View>
      </View>
    );
  } else {
    content = (
      <View style={styles.grid}>
        {covers.slice(0, 4).map(uri => tile(uri, half, half))}
      </View>
    );
  }
  return <View style={[styles.mosaic, {width: size, height: size, borderRadius: radius}]}>{content}</View>;
}

/**
 * Capa de qualquer playlist: importada usa a imagem dela; criada no app usa o
 * mosaico das primeiras músicas ou, vazia, o ícone escolhido.
 */
export function PlaylistCover({
  playlist,
  size,
  radius = 6,
}: {
  playlist: Pick<Playlist, 'image' | 'image_small' | 'color' | 'source' | 'icon' | 'covers'>;
  size: number;
  radius?: number;
}) {
  if (!playlist.source) {
    return playlist.covers?.length ? (
      <Mosaic covers={playlist.covers} size={size} radius={radius} />
    ) : (
      <IconCover icon={playlist.icon} size={size} radius={radius} />
    );
  }
  const uri = size > 120 ? playlist.image ?? playlist.image_small : playlist.image_small ?? playlist.image;
  return <Artwork uri={uri} size={size} radius={radius} color={playlist.color} />;
}

const styles = StyleSheet.create({
  icon: {backgroundColor: '#1d2420', alignItems: 'center', justifyContent: 'center'},
  mosaic: {overflow: 'hidden', backgroundColor: palette.surfaceHigh},
  row: {flexDirection: 'row'},
  grid: {flexDirection: 'row', flexWrap: 'wrap'},
});
