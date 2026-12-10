import {Check, TriangleAlert} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Circle} from 'react-native-svg';

import type {TrackStatus} from '../api/types';
import {useAccent} from '../state/settings';
import {palette} from '../theme';
import {rgba} from '../utils/color';

export function ProgressRing({size, progress, color, track = 'rgba(255,255,255,0.15)', stroke = 2.2}: {
  size: number;
  progress: number | null;
  color: string;
  track?: string;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  // progresso desconhecido: arco fixo de 25% (o servidor ainda está resolvendo o vídeo)
  const value = progress ?? 0.25;
  return (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${circumference} ${circumference}`}
        strokeDashoffset={circumference * (1 - Math.min(1, Math.max(0.04, value)))}
        rotation={-90}
        origin={`${size / 2}, ${size / 2}`}
      />
    </Svg>
  );
}

/**
 * A "tagzinha" de cada faixa:
 *   ✓ na cor de destaque → já está salva no servidor (toca do storagebox)
 *   anel de progresso    → o servidor está baixando agora
 *   ⚠                    → não achamos a música no YouTube
 */
export function StatusBadge({status, progress, size = 15}: {status: TrackStatus; progress: number | null; size?: number}) {
  const accent = useAccent();
  if (status === 'cached') {
    return (
      <View style={[styles.cached, {width: size, height: size, borderRadius: size / 2, backgroundColor: accent.color}]}>
        <Check size={size * 0.7} color={accent.ink} strokeWidth={3.4} />
      </View>
    );
  }
  if (status === 'downloading') {
    return <ProgressRing size={size} progress={progress} color={accent.color} track={rgba(accent.color, 0.2)} />;
  }
  if (status === 'unavailable') {
    return <TriangleAlert size={size} color={palette.warning} strokeWidth={2.2} />;
  }
  return null;
}

const styles = StyleSheet.create({
  cached: {alignItems: 'center', justifyContent: 'center'},
});
