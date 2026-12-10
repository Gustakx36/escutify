import {useFocusEffect} from '@react-navigation/native';
import {ChevronDown, X} from 'lucide-react-native';
import React, {useCallback, useState} from 'react';
import {FlatList, StyleSheet, View} from 'react-native';
import TrackPlayer, {Event, useIsPlaying, useTrackPlayerEvents} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Artwork} from '../components/Artwork';
import {TopBar} from '../components/Common';
import {Equalizer} from '../components/Equalizer';
import {IconButton} from '../components/IconButton';
import {PressableScale} from '../components/PressableScale';
import {PhoneBadge} from '../components/TrackState';
import {T} from '../components/T';
import type {EscutifyPlayerTrack} from '../player';
import {useAccent} from '../state/settings';
import {palette, radius} from '../theme';

export function QueueScreen() {
  const insets = useSafeAreaInsets();
  const [queue, setQueue] = useState<EscutifyPlayerTrack[]>([]);
  const [index, setIndex] = useState(0);
  const {playing} = useIsPlaying();

  const reload = useCallback(async () => {
    setQueue((await TrackPlayer.getQueue()) as EscutifyPlayerTrack[]);
    setIndex((await TrackPlayer.getActiveTrackIndex()) ?? 0);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  useTrackPlayerEvents([Event.PlaybackActiveTrackChanged, Event.PlaybackQueueEnded], reload);

  const current = queue[index];
  const upcoming = queue.slice(index + 1);

  return (
    <View style={styles.screen}>
      <TopBar title="Fila" icon={ChevronDown} />
      <FlatList
        data={upcoming}
        keyExtractor={(item, i) => `${item.id}-${i}`}
        contentContainerStyle={{paddingBottom: insets.bottom + 24}}
        ListHeaderComponent={
          current ? (
            <View>
              <T variant="overline" color="muted" style={styles.section}>
                Tocando agora
              </T>
              <QueueRow item={current} active playing={playing} />
              {upcoming.length ? (
                <T variant="overline" color="muted" style={styles.section}>
                  A seguir · {current.source?.name}
                </T>
              ) : null}
            </View>
          ) : null
        }
        renderItem={({item, index: i}) => (
          <QueueRow
            item={item}
            onPress={() => TrackPlayer.skip(index + 1 + i).then(() => TrackPlayer.play())}
            onRemove={async () => {
              await TrackPlayer.remove(index + 1 + i);
              reload();
            }}
          />
        )}
      />
    </View>
  );
}

function QueueRow({
  item,
  active,
  playing,
  onPress,
  onRemove,
}: {
  item: EscutifyPlayerTrack;
  active?: boolean;
  playing?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
}) {
  const accent = useAccent();
  return (
    <PressableScale style={styles.row} scaleTo={0.98} onPress={onPress} disabled={!onPress}>
      <Artwork uri={item.meta.image_small ?? item.meta.image} size={46} radius={radius.sm} color={item.meta.color} />
      <View style={styles.text}>
        <View style={styles.line}>
          {active ? <Equalizer playing={!!playing} color={accent.color} size={12} /> : null}
          <T variant="bodyStrong" numberOfLines={1} color={active ? accent.color : 'text'} style={styles.flex}>
            {item.title}
          </T>
        </View>
        <View style={styles.line}>
          <PhoneBadge trackId={item.meta.id} size={13} />
          <T variant="caption" color="muted" numberOfLines={1} style={styles.flex}>
            {item.artist}
          </T>
        </View>
      </View>
      {onRemove ? <IconButton icon={X} size={18} color={palette.textMuted} onPress={onRemove} label="Tirar da fila" /> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  section: {paddingHorizontal: 16, marginTop: 18, marginBottom: 6},
  row: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 6, paddingVertical: 7},
  text: {flex: 1, gap: 4},
  line: {flexDirection: 'row', alignItems: 'center', gap: 6},
  flex: {flexShrink: 1},
});
