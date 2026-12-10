import {Pause, Play} from 'lucide-react-native';
import React from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import TrackPlayer, {
  useActiveTrack,
  useIsPlaying,
  useProgress,
} from 'react-native-track-player';

import {navigationRef} from '../navigation/types';
import type {EscutifyPlayerTrack} from '../player';
import {useAccent} from '../state/settings';
import {MINI_PLAYER_HEIGHT, palette, radius} from '../theme';
import {mix} from '../utils/color';
import {Artwork} from './Artwork';
import {IconButton} from './IconButton';
import {LikeButton} from './LikeButton';
import {PressableScale} from './PressableScale';
import {PhoneBadge} from './TrackState';
import {useOfflineCover} from '../state/offline';
import {T} from './T';

export function MiniPlayer() {
  const active = useActiveTrack() as EscutifyPlayerTrack | undefined;
  if (!active?.meta) {
    return null;
  }
  return <MiniPlayerContent active={active} />;
}

function MiniPlayerContent({active}: {active: EscutifyPlayerTrack}) {
  const localCover = useOfflineCover(active.meta.id);
  const accent = useAccent();
  const track = active.meta;
  const {playing, bufferingDuringPlay} = useIsPlaying();
  const {position, duration} = useProgress(1000);
  const ratio = duration > 0 ? Math.min(1, position / duration) : 0;
  const background = mix(track.color ?? accent.deep, palette.bg, 0.42);

  return (
    <PressableScale
      style={[styles.container, {backgroundColor: background}]}
      scaleTo={0.985}
      onPress={() => navigationRef.navigate('NowPlaying')}>
      <Artwork
        uri={localCover ?? track.image_small ?? track.image}
        size={42}
        radius={radius.sm}
        color={track.color}
      />
      <View style={styles.text}>
        <T variant="label" numberOfLines={1}>
          {track.title}
        </T>
        <View style={styles.sub}>
          <PhoneBadge trackId={track.id} size={12} />
          <T
            variant="caption"
            color="muted"
            numberOfLines={1}
            style={styles.flex}>
            {track.artist}
          </T>
        </View>
      </View>
      <LikeButton track={track} size={21} />
      {bufferingDuringPlay ? (
        <View style={styles.spinner}>
          <ActivityIndicator color={palette.text} />
        </View>
      ) : (
        <IconButton
          icon={playing ? Pause : Play}
          size={24}
          fill={palette.text}
          strokeWidth={0}
          onPress={() => (playing ? TrackPlayer.pause() : TrackPlayer.play())}
          label={playing ? 'Pausar' : 'Tocar'}
        />
      )}
      <View style={styles.progressTrack}>
        <View style={[styles.progress, {width: `${ratio * 100}%`}]} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  container: {
    height: MINI_PLAYER_HEIGHT - 8,
    marginHorizontal: 8,
    marginBottom: 6,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 7,
    paddingRight: 4,
    gap: 10,
    overflow: 'hidden',
  },
  text: {flex: 1, gap: 3},
  sub: {flexDirection: 'row', alignItems: 'center', gap: 5},
  flex: {flexShrink: 1},
  spinner: {width: 42, alignItems: 'center'},
  progressTrack: {
    position: 'absolute',
    left: 9,
    right: 9,
    bottom: 0,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  progress: {height: 2, borderRadius: 1, backgroundColor: palette.text},
});
