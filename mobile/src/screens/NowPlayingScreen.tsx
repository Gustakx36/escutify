import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {
  ChevronDown,
  Disc3,
  EllipsisVertical,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, StyleSheet, View, useWindowDimensions} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import TrackPlayer, {
  RepeatMode,
  State,
  useActiveTrack,
  useIsPlaying,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {ArtistChoices} from '../components/ArtistChoices';
import {Artwork} from '../components/Artwork';
import {IconButton} from '../components/IconButton';
import {LikeButton} from '../components/LikeButton';
import {PressableScale} from '../components/PressableScale';
import {SeekBar} from '../components/SeekBar';
import {Sheet} from '../components/Sheet';
import {SourceChip} from '../components/SourceChip';
import {T} from '../components/T';
import type {RootStackParamList} from '../navigation/types';
import {cycleRepeat, playerUi, smartPrevious, toggleShuffle, type EscutifyPlayerTrack} from '../player';
import {previewState, restoringQueue} from '../player/preview';
import {openArtist, trackArtists, useArtistSupport} from '../state/artists';
import {nudgeLive} from '../state/live';
import {useOfflineCover} from '../state/offline';
import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {openTrackActions} from '../state/ui';
import {palette, radius} from '../theme';
import {mix} from '../utils/color';

type Props = NativeStackScreenProps<RootStackParamList, 'NowPlaying'>;

export function NowPlayingScreen({navigation}: Props) {
  const active = useActiveTrack() as EscutifyPlayerTrack | undefined;
  // o hook começa vazio até o player responder: só fecha se a faixa sumir depois de ter aparecido
  const hadTrack = useRef(false);

  useEffect(() => {
    if (active) {
      hadTrack.current = true;
      return;
    }
    // A fila acabou: fecha — mas só se esta tela estiver visível. Por baixo da tela de
    // versões, a prévia troca a fila por um instante; um goBack daqui tiraria da pilha
    // esta tela E a de versões (era o "volta para a lista" ao ouvir uma prévia).
    if (hadTrack.current && navigation.isFocused() && !previewState.get().videoId && !restoringQueue) {
      navigation.goBack();
    }
  }, [active, navigation]);

  if (!active?.meta) {
    return <View style={styles.screen} />;
  }
  return <Player active={active} navigation={navigation} />;
}

function Player({active, navigation}: {active: EscutifyPlayerTrack; navigation: Props['navigation']}) {
  const localCover = useOfflineCover(active.meta.id);
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const track = active.meta;
  const {playing} = useIsPlaying();
  const {state} = usePlaybackState();
  const {position, duration, buffered} = useProgress(250);
  const {shuffle, repeat, source} = useStore(playerUi, s => s);
  const artistsOn = useArtistSupport() !== false;
  const [choosingArtist, setChoosingArtist] = useState(false);
  const loading = state === State.Buffering || state === State.Loading;
  const base = track.color ?? accent.deep;
  const size = width - 48;

  // capa "respira": encolhe um pouco quando pausa
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.spring(scale, {toValue: playing || loading ? 1 : 0.86, useNativeDriver: true, speed: 12, bounciness: 8}).start();
  }, [playing, loading, scale]);

  useEffect(() => {
    if (track.status !== 'cached') {
      nudgeLive();
    }
  }, [track.id, track.status]);

  const onSeek = useCallback((seconds: number) => TrackPlayer.seekTo(seconds), []);
  const artists = trackArtists(track);
  const goToArtist = () => (artists.length > 1 ? setChoosingArtist(true) : openArtist(artists[0]));
  const RepeatIcon = repeat === RepeatMode.Track ? Repeat1 : Repeat;

  return (
    <LinearGradient
      colors={[mix(base, palette.bg, 0.05), mix(base, palette.bg, 0.6), palette.bg]}
      locations={[0, 0.55, 1]}
      style={[styles.screen, {paddingTop: insets.top + 4, paddingBottom: insets.bottom + 16}]}>
      <View style={styles.top}>
        <IconButton icon={ChevronDown} size={28} onPress={() => navigation.goBack()} label="Fechar" />
        <View style={styles.topCenter}>
          <T variant="overline" color="muted">
            Tocando de
          </T>
          <T variant="label" numberOfLines={1}>
            {source?.name ?? 'Escutify'}
          </T>
        </View>
        <IconButton icon={EllipsisVertical} onPress={() => openTrackActions(track, active.source)} label="Mais" />
      </View>

      <View style={styles.artWrap}>
        <Animated.View style={[styles.artShadow, {transform: [{scale}]}]}>
          <Artwork uri={localCover ?? track.image_large ?? track.image} size={size} radius={radius.lg} color={track.color} />
        </Animated.View>
      </View>

      <View style={styles.body}>
        <View style={styles.titleRow}>
          <View style={styles.flex}>
            <T variant="display" numberOfLines={1} style={styles.title}>
              {track.title}
            </T>
            <PressableScale scaleTo={0.98} onPress={goToArtist} disabled={!artistsOn} accessibilityRole="link">
              <T variant="subtitle" color="muted" numberOfLines={1}>
                {track.artist}
              </T>
            </PressableScale>
          </View>
          <LikeButton track={track} size={27} />
        </View>

        <SourceChip track={track} />

        <SeekBar
          position={position}
          duration={duration || (track.duration_ms ?? 0) / 1000}
          buffered={buffered}
          color={accent.color}
          onSeek={onSeek}
        />

        <View style={styles.controls}>
          <IconButton
            icon={Shuffle}
            size={22}
            color={shuffle ? accent.color : palette.text}
            onPress={toggleShuffle}
            label="Aleatório"
          />
          <IconButton icon={SkipBack} size={30} fill={palette.text} onPress={smartPrevious} label="Anterior" />
          <View style={styles.playWrap}>
            {loading ? (
              <View style={[styles.play, {backgroundColor: palette.text}]}>
                <ActivityIndicator color={palette.bg} size="large" />
              </View>
            ) : (
              <IconButton
                icon={playing ? Pause : Play}
                size={30}
                diameter={72}
                background={palette.text}
                color={palette.bg}
                fill={palette.bg}
                strokeWidth={0}
                onPress={() => (playing ? TrackPlayer.pause() : TrackPlayer.play())}
                label={playing ? 'Pausar' : 'Tocar'}
              />
            )}
          </View>
          <IconButton
            icon={SkipForward}
            size={30}
            fill={palette.text}
            onPress={() => TrackPlayer.skipToNext().catch(() => undefined)}
            label="Próxima"
          />
          <IconButton
            icon={RepeatIcon}
            size={22}
            color={repeat !== RepeatMode.Off ? accent.color : palette.text}
            onPress={cycleRepeat}
            label="Repetir"
          />
        </View>

        <View style={styles.bottom}>
          <IconButton
            icon={Disc3}
            size={21}
            color={track.match && !track.match.confident ? palette.warning : palette.textMuted}
            onPress={() => navigation.navigate('ChooseVersion', {track})}
            label="Escolher versão"
          />
          <IconButton icon={ListMusic} size={21} color={palette.textMuted} onPress={() => navigation.navigate('Queue')} label="Fila" />
        </View>
      </View>

      <Sheet visible={choosingArtist} onClose={() => setChoosingArtist(false)}>
        <T variant="subtitle" style={styles.sheetTitle}>
          Ir para o artista
        </T>
        <ArtistChoices
          artists={artists}
          onPick={artist => {
            setChoosingArtist(false);
            openArtist(artist);
          }}
        />
      </Sheet>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1},
  top: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8},
  topCenter: {flex: 1, alignItems: 'center', gap: 2},
  artWrap: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  artShadow: {
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 30,
    shadowOffset: {width: 0, height: 16},
    elevation: 24,
    borderRadius: radius.lg,
  },
  body: {paddingHorizontal: 24, gap: 14},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  title: {fontSize: 24, lineHeight: 29},
  controls: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2},
  playWrap: {width: 72, height: 72},
  play: {width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center'},
  bottom: {flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -8},
  sheetTitle: {paddingHorizontal: 22, paddingBottom: 6},
});
