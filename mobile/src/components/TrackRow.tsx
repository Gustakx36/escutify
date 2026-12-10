import {EllipsisVertical, TriangleAlert} from 'lucide-react-native';
import React, {memo} from 'react';
import {StyleSheet, View} from 'react-native';

import type {Track} from '../api/types';
import {navigationRef} from '../navigation/types';
import {addToQueue, type PlaySource} from '../player';
import {useLive} from '../state/live';
import {useOfflineCover} from '../state/offline';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {palette, radius} from '../theme';
import {formatDuration} from '../utils/format';
import {Artwork} from './Artwork';
import {Equalizer} from './Equalizer';
import {IconButton} from './IconButton';
import {PressableScale} from './PressableScale';
import {SwipeToQueue} from './SwipeToQueue';
import {T} from './T';
import {PhoneBadge, ServerShade} from './TrackState';

interface Props {
  track: Track;
  index?: number;
  active?: boolean;
  playing?: boolean;
  onPress: (track: Track) => void;
  onMore: (track: Track) => void;
  /** de onde veio (arrastar para a direita põe na fila com essa origem) */
  source?: PlaySource;
}

export function ExplicitTag() {
  return (
    <View style={styles.explicit}>
      <T variant="overline" color={palette.bg} style={styles.explicitText}>
        E
      </T>
    </View>
  );
}

export const TrackRow = memo(function TrackRow({track, index, active, playing, onPress, onMore, source}: Props) {
  const accent = useAccent();
  const live = useLive(track);
  const localCover = useOfflineCover(track.id);
  const unavailable = live.status === 'unavailable';

  // sem versão encontrada no YouTube: tocar abre a escolha de versão
  const press = () => (unavailable ? navigationRef.navigate('ChooseVersion', {track}) : onPress(track));

  // arrastar para a direita: entra no fim da fila
  const queue = () =>
    addToQueue(track, source ?? {type: 'single', name: track.title})
      .then(() => toast('Adicionada à fila', 'success'))
      .catch((err: any) => toast(err?.message ?? 'Não deu para pôr na fila.', 'error'));

  return (
    <SwipeToQueue onSwipe={queue} enabled={!unavailable}>
      <PressableScale style={styles.row} scaleTo={0.98} onPress={press} onLongPress={() => onMore(track)} delayLongPress={350}>
        {index !== undefined ? (
          <T variant="label" color={active ? accent.color : 'muted'} align="center" style={styles.index}>
            {index}
          </T>
        ) : null}
        <Artwork uri={localCover ?? track.image_small ?? track.image} size={50} radius={radius.sm} color={track.color} />
        <View style={styles.text}>
          <View style={styles.titleLine}>
            {active ? <Equalizer playing={!!playing} color={accent.color} size={12} /> : null}
            <T variant="bodyStrong" numberOfLines={1} color={active ? accent.color : 'text'} style={styles.flex}>
              {track.title}
            </T>
          </View>
          <View style={styles.subLine}>
            {unavailable ? <TriangleAlert size={14} color={palette.warning} strokeWidth={2.2} /> : null}
            <PhoneBadge trackId={track.id} />
            {track.explicit ? <ExplicitTag /> : null}
            <T variant="caption" color="muted" numberOfLines={1} style={styles.flex}>
              {track.artist}
            </T>
          </View>
        </View>
        <T variant="caption" color="faint">
          {formatDuration(track.duration_ms)}
        </T>
        <IconButton icon={EllipsisVertical} size={18} color={palette.textMuted} onPress={() => onMore(track)} />
        <ServerShade status={live.status} progress={live.progress} />
      </PressableScale>
    </SwipeToQueue>
  );
});

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, paddingVertical: 7, gap: 12},
  text: {flex: 1, gap: 4},
  titleLine: {flexDirection: 'row', alignItems: 'center', gap: 7},
  subLine: {flexDirection: 'row', alignItems: 'center', gap: 6},
  flex: {flexShrink: 1},
  index: {width: 18, marginRight: -2},
  explicit: {
    backgroundColor: palette.textMuted,
    borderRadius: 3,
    width: 15,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  explicitText: {fontSize: 9.5, lineHeight: 11, letterSpacing: 0},
});
