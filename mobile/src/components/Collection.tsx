import {Pause, Play, Shuffle} from 'lucide-react-native';
import React, {useCallback, useMemo, useRef} from 'react';
import {Animated, RefreshControl, StyleSheet, View, useWindowDimensions} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import TrackPlayer, {useActiveTrack, useIsPlaying} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Track} from '../api/types';
import {playerUi, playShuffled, playTracks, type PlaySource} from '../player';
import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {openTrackActions} from '../state/ui';
import {palette, radius} from '../theme';
import {mix} from '../utils/color';
import {IconButton} from './IconButton';
import {useBottomSpace} from './TabBar';
import {TopBar} from './Common';
import {TrackRow} from './TrackRow';
import {T} from './T';

const ROW_HEIGHT = 64;

interface Props {
  source: PlaySource;
  title: string;
  color?: string | null;
  renderCover: (size: number) => React.ReactNode;
  /** linhas abaixo do título (dono, total, salvas no servidor…) */
  meta?: React.ReactNode;
  /** botões à esquerda da fileira de ações */
  actions?: React.ReactNode;
  topRight?: React.ReactNode;
  tracks: Track[];
  refreshing?: boolean;
  onRefresh?: () => void;
  empty?: React.ReactNode;
  /** capa redonda (artista) */
  round?: boolean;
  /** título acima das músicas (ex.: "Populares") */
  tracksTitle?: string;
  /** numera as músicas (1, 2, 3…) */
  numbered?: boolean;
  /** conteúdo depois das músicas (ex.: álbuns do artista) */
  footer?: React.ReactNode;
}

/** Tela de lista de músicas (playlist, curtidas, artista) com cabeçalho que encolhe ao rolar. */
export function Collection({
  source,
  title,
  color,
  renderCover,
  meta,
  actions,
  topRight,
  tracks,
  refreshing,
  onRefresh,
  empty,
  round,
  tracksTitle,
  numbered,
  footer,
}: Props) {
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const bottomSpace = useBottomSpace();
  const scrollY = useRef(new Animated.Value(0)).current;
  const active = useActiveTrack();
  const {playing} = useIsPlaying();
  const currentSource = useStore(playerUi, s => s.source);
  const shuffle = useStore(playerUi, s => s.shuffle);

  const base = color ?? accent.deep;
  const coverSize = Math.min(232, width * 0.58);
  const fromHere = currentSource?.type === source.type && currentSource?.id === source.id && !!active;
  const playable = useMemo(() => tracks.filter(t => t.status !== 'unavailable'), [tracks]);

  const onPressTrack = useCallback(
    (track: Track) => playTracks(tracks, tracks.indexOf(track), source),
    [tracks, source],
  );
  const onMore = useCallback((track: Track) => openTrackActions(track, source), [source]);

  const onPlay = () => {
    if (fromHere) {
      return playing ? TrackPlayer.pause() : TrackPlayer.play();
    }
    return shuffle ? playShuffled(tracks, source) : playTracks(tracks, 0, source, false);
  };

  const header = (
    <View>
      <LinearGradient
        colors={[mix(base, palette.bg, 0.05), mix(base, palette.bg, 0.55), palette.bg]}
        locations={[0, 0.6, 1]}
        style={[styles.hero, {paddingTop: insets.top + 64}]}>
        <Animated.View
          style={[
            styles.coverShadow,
            round ? {borderRadius: coverSize / 2} : null,
            {
              opacity: scrollY.interpolate({inputRange: [0, coverSize], outputRange: [1, 0.2], extrapolate: 'clamp'}),
              transform: [
                {
                  scale: scrollY.interpolate({
                    inputRange: [-120, 0, coverSize],
                    outputRange: [1.15, 1, 0.78],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}>
          {renderCover(coverSize)}
        </Animated.View>
      </LinearGradient>
      <View style={styles.info}>
        <T variant="display" numberOfLines={2}>
          {title}
        </T>
        {meta}
        <View style={styles.actions}>
          <View style={styles.actionsLeft}>{actions}</View>
          <IconButton
            icon={Shuffle}
            size={24}
            color={shuffle ? accent.color : palette.textMuted}
            onPress={() => playerUi.set(s => ({...s, shuffle: !s.shuffle}))}
            label="Aleatório"
          />
          <IconButton
            icon={fromHere && playing ? Pause : Play}
            size={24}
            diameter={56}
            background={accent.color}
            color={accent.ink}
            fill={accent.ink}
            strokeWidth={0}
            disabled={playable.length === 0}
            onPress={onPlay}
            label={fromHere && playing ? 'Pausar' : 'Tocar'}
          />
        </View>
      </View>
      {tracks.length === 0 ? empty : null}
      {tracksTitle && tracks.length > 0 ? (
        <T variant="title" style={styles.tracksTitle}>
          {tracksTitle}
        </T>
      ) : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <Animated.FlatList
        data={tracks}
        keyExtractor={item => item.id}
        ListHeaderComponent={header}
        ListFooterComponent={footer ? <>{footer}</> : undefined}
        renderItem={({item, index}) => (
          <TrackRow
            track={item}
            index={numbered ? index + 1 : undefined}
            active={active?.id === item.id}
            playing={playing}
            onPress={onPressTrack}
            onMore={onMore}
            source={source}
          />
        )}
        getItemLayout={(_, index) => ({length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index})}
        contentContainerStyle={{paddingBottom: bottomSpace}}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: scrollY}}}], {useNativeDriver: true})}
        scrollEventThrottle={16}
        initialNumToRender={14}
        windowSize={9}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={!!refreshing}
              onRefresh={onRefresh}
              tintColor={accent.color}
              colors={[accent.ink]}
              progressBackgroundColor={accent.color}
              progressViewOffset={insets.top + 40}
            />
          ) : undefined
        }
      />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.topBg,
          {
            height: insets.top + 56,
            backgroundColor: mix(base, palette.bg, 0.45),
            opacity: scrollY.interpolate({
              inputRange: [coverSize * 0.6, coverSize + 40],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            }),
          },
        ]}
      />
      <View style={styles.topBar}>
        <TopBar right={topRight} />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.topTitle,
            {
              top: insets.top + 6,
              opacity: scrollY.interpolate({
                inputRange: [coverSize + 20, coverSize + 70],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              }),
            },
          ]}>
          <T variant="subtitle" numberOfLines={1}>
            {title}
          </T>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  hero: {alignItems: 'center', paddingBottom: 22},
  coverShadow: {
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 24,
    shadowOffset: {width: 0, height: 12},
    elevation: 18,
    borderRadius: radius.md,
  },
  info: {paddingHorizontal: 16, gap: 6, marginBottom: 8},
  actions: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6},
  actionsLeft: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -8},
  tracksTitle: {paddingHorizontal: 16, marginTop: 18, marginBottom: 6},
  topBg: {position: 'absolute', top: 0, left: 0, right: 0},
  topBar: {position: 'absolute', top: 0, left: 0, right: 0},
  topTitle: {position: 'absolute', left: 64, right: 64, height: 46, justifyContent: 'center', alignItems: 'center'},
});
