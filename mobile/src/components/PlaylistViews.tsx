import {ArrowDownToLine, CloudDownload, Heart, History} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';

import type {Playlist} from '../api/types';
import {usePlaylistLive} from '../state/live';
import {useOfflineCount} from '../state/offline';
import {useAccent} from '../state/settings';
import {palette, radius} from '../theme';
import {plural} from '../utils/format';
import {Artwork} from './Artwork';
import {PlaylistCover} from './PlaylistCover';
import {PressableScale} from './PressableScale';
import {DownloadRing} from './DownloadProgress';
import {T} from './T';

/** Capa de "Músicas curtidas": gradiente da cor de destaque com coração. */
export function LikedCover({size, radius: r = radius.sm}: {size: number; radius?: number}) {
  const accent = useAccent();
  return (
    <LinearGradient
      colors={[accent.color, accent.deep, '#0b0f0d']}
      start={{x: 0, y: 0}}
      end={{x: 1, y: 1}}
      style={[styles.liked, {width: size, height: size, borderRadius: r}]}>
      <Heart size={size * 0.38} color={palette.white} fill={palette.white} />
    </LinearGradient>
  );
}

/** Capa de "Últimas tocadas": relógio sobre gradiente escuro. */
export function LastPlayedCover({size, radius: r = radius.sm}: {size: number; radius?: number}) {
  const accent = useAccent();
  return (
    <LinearGradient
      colors={['#2b3330', '#121715']}
      start={{x: 0, y: 0}}
      end={{x: 1, y: 1}}
      style={[styles.liked, {width: size, height: size, borderRadius: r}]}>
      <History size={size * 0.4} color={accent.color} strokeWidth={2.2} />
    </LinearGradient>
  );
}

/** Atalho compacto da grade do Início (estilo "8 atalhos" do Spotify). */
export function PlaylistTile({
  title,
  image,
  color,
  cover,
  onPress,
}: {
  title: string;
  image?: string | null;
  color?: string | null;
  cover?: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <PressableScale style={styles.tile} scaleTo={0.97} onPress={onPress}>
      {cover ?? <Artwork uri={image} size={56} radius={0} color={color} />}
      <T variant="label" numberOfLines={2} style={styles.tileText}>
        {title}
      </T>
    </PressableScale>
  );
}

/** Cartão grande das listas horizontais. */
export function PlaylistCard({playlist, onPress, width = 148}: {playlist: Playlist; onPress: () => void; width?: number}) {
  return (
    <PressableScale style={{width}} onPress={onPress}>
      <PlaylistCover playlist={playlist} size={width} radius={radius.md} />
      <T variant="label" numberOfLines={1} style={styles.cardTitle}>
        {playlist.name}
      </T>
      <SavedLine playlist={playlist} />
    </PressableScale>
  );
}

/** "71 músicas" — e, só enquanto o servidor baixa, "Salvando 12/71". */
export function SavedLine({playlist}: {playlist: Playlist}) {
  const accent = useAccent();
  const live = usePlaylistLive(playlist);
  if (live.queued > 0) {
    return (
      <T variant="caption" color={accent.color} numberOfLines={1}>
        Salvando {live.cached}/{playlist.track_count}
      </T>
    );
  }
  return (
    <T variant="caption" color="muted" numberOfLines={1}>
      {plural(playlist.track_count, 'música', 'músicas')}
    </T>
  );
}

const NO_IDS: string[] = [];

/** Todas as músicas que dá para salvar estão no servidor / no celular. */
export function usePlaylistSaved(playlist: Playlist) {
  const ids = playlist.available_ids ?? NO_IDS;
  const live = usePlaylistLive(playlist);
  const onPhone = useOfflineCount(ids);
  return {
    server: ids.length > 0 && live.cached >= ids.length,
    phone: ids.length > 0 && onPhone >= ids.length,
  };
}

/** Canto da linha: ⤓ verde se está toda no celular; senão ☁ verde se está toda no servidor. */
function SavedMark({playlist}: {playlist: Playlist}) {
  const accent = useAccent();
  const saved = usePlaylistSaved(playlist);
  if (saved.phone) {
    return <ArrowDownToLine size={22} color={accent.color} />;
  }
  if (saved.server) {
    return <CloudDownload size={22} color={accent.color} />;
  }
  return null;
}

/** Linha da Biblioteca. */
export function PlaylistRow({playlist, onPress, onLongPress}: {playlist: Playlist; onPress: () => void; onLongPress?: () => void}) {
  return (
    <PressableScale style={styles.row} scaleTo={0.98} onPress={onPress} onLongPress={onLongPress}>
      <PlaylistCover playlist={playlist} size={60} radius={radius.sm} />
      <View style={styles.rowText}>
        <T variant="bodyStrong" numberOfLines={1}>
          {playlist.name}
        </T>
        <T variant="caption" color="muted" numberOfLines={1}>
          Playlist{playlist.owner ? ` · ${playlist.owner}` : ''} · {plural(playlist.track_count, 'música', 'músicas')}
        </T>
      </View>
      <DownloadRing playlist={playlist} idle={<SavedMark playlist={playlist} />} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  liked: {alignItems: 'center', justifyContent: 'center'},
  tile: {
    flex: 1,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.075)',
    borderRadius: radius.sm,
    overflow: 'hidden',
    gap: 10,
  },
  tileText: {flex: 1, paddingRight: 8},
  cardTitle: {marginTop: 9, marginBottom: 2},
  row: {flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 16, paddingVertical: 7},
  rowText: {flex: 1, gap: 3},
});
