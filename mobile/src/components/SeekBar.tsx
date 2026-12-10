import React, {useMemo, useRef, useState} from 'react';
import {PanResponder, StyleSheet, View} from 'react-native';

import {palette} from '../theme';
import {formatTime} from '../utils/format';
import {T} from './T';

interface Props {
  position: number;
  duration: number;
  buffered: number;
  color: string;
  onSeek: (seconds: number) => void;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Barra de progresso arrastável. Enquanto arrasta, mostra o tempo de destino. */
export function SeekBar({position, duration, buffered, color, onSeek}: Props) {
  const [drag, setDrag] = useState<number | null>(null);
  const width = useRef(1);
  const startX = useRef(0);
  const dragRef = useRef<number | null>(null);
  const durationRef = useRef(duration);
  durationRef.current = duration;

  const update = (value: number | null) => {
    dragRef.current = value;
    setDrag(value);
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => durationRef.current > 0,
        onMoveShouldSetPanResponder: () => durationRef.current > 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: event => {
          startX.current = event.nativeEvent.locationX;
          update(clamp(startX.current / width.current));
        },
        onPanResponderMove: (_, gesture) => update(clamp((startX.current + gesture.dx) / width.current)),
        onPanResponderRelease: () => {
          const value = dragRef.current;
          if (value !== null) {
            onSeek(value * durationRef.current);
            // segura o polegar no destino até o player alcançar
            setTimeout(() => update(null), 900);
          }
        },
        onPanResponderTerminate: () => update(null),
      }),
    [onSeek],
  );

  const ratio = drag ?? (duration > 0 ? clamp(position / duration) : 0);
  const bufferedRatio = duration > 0 ? clamp(buffered / duration) : 0;
  const shown = drag !== null ? drag * duration : position;

  return (
    <View>
      <View
        style={styles.hit}
        onLayout={e => (width.current = Math.max(1, e.nativeEvent.layout.width))}
        {...responder.panHandlers}>
        <View style={styles.track}>
          <View style={[styles.fill, styles.buffered, {width: `${bufferedRatio * 100}%`}]} />
          <View style={[styles.fill, {width: `${ratio * 100}%`, backgroundColor: drag !== null ? color : palette.text}]} />
        </View>
        <View
          style={[
            styles.thumb,
            {left: `${ratio * 100}%`, backgroundColor: palette.text},
            drag !== null ? styles.thumbActive : null,
          ]}
        />
      </View>
      <View style={styles.times}>
        <T variant="caption" color="muted">
          {formatTime(shown)}
        </T>
        <T variant="caption" color="muted">
          -{formatTime(Math.max(0, duration - shown))}
        </T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hit: {height: 26, justifyContent: 'center'},
  track: {height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden'},
  fill: {position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2},
  buffered: {backgroundColor: 'rgba(255,255,255,0.22)'},
  thumb: {position: 'absolute', width: 13, height: 13, borderRadius: 7, marginLeft: -6.5},
  thumbActive: {width: 19, height: 19, borderRadius: 10, marginLeft: -9.5},
  times: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 2},
});
