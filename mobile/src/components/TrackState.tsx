import {Check} from 'lucide-react-native';
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';

import type {TrackStatus} from '../api/types';
import {useOfflineState} from '../state/offline';
import {useAccent} from '../state/settings';
import {palette} from '../theme';
import {rgba} from '../utils/color';
import {ProgressRing} from './StatusBadge';

const SHADE = rgba(palette.bg, 0.62);

/**
 * Estado no SERVIDOR, desenhado no próprio item da lista:
 *   não está no servidor → item apagado (sombra por cima)
 *   baixando no servidor → a sombra recua da esquerda para a direita (o item "acende")
 *   ainda sem % → a sombra pulsa de leve
 *   salva no servidor → item normal
 */
export function ServerShade({status, progress}: {status: TrackStatus; progress: number | null}) {
  if (status === 'cached') {
    return null;
  }
  if (status === 'downloading') {
    return progress == null ? <Pulse /> : <Fill progress={progress} />;
  }
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade]} />;
}

function Fill({progress}: {progress: number}) {
  const value = useRef(new Animated.Value(progress)).current;
  useEffect(() => {
    Animated.timing(value, {toValue: progress, duration: 350, easing: Easing.out(Easing.quad), useNativeDriver: true}).start();
  }, [progress, value]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.shade,
        styles.fromRight,
        {transform: [{scaleX: value.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]},
      ]}
    />
  );
}

function Pulse() {
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {toValue: 0.55, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
        Animated.timing(value, {toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [value]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade, {opacity: value}]} />;
}

/** Estado no CELULAR: ✓ = baixada para ouvir offline; círculo verde = baixando agora. */
export function PhoneBadge({trackId, size = 14}: {trackId: string; size?: number}) {
  const accent = useAccent();
  const {downloaded, downloading, progress} = useOfflineState(trackId);
  if (downloaded) {
    return (
      <View style={[styles.check, {width: size, height: size, borderRadius: size / 2, backgroundColor: accent.color}]}>
        <Check size={size * 0.7} color={accent.ink} strokeWidth={3.4} />
      </View>
    );
  }
  if (downloading) {
    return <ProgressRing size={size} progress={progress} color={accent.color} track={rgba(accent.color, 0.2)} />;
  }
  return null;
}

const styles = StyleSheet.create({
  shade: {backgroundColor: SHADE},
  fromRight: {transformOrigin: 'right'},
  check: {alignItems: 'center', justifyContent: 'center'},
});
