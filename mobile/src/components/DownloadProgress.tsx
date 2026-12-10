import {Check} from 'lucide-react-native';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';

import type {Playlist} from '../api/types';
import {usePlaylistLive} from '../state/live';
import {useAccent} from '../state/settings';
import {rgba} from '../utils/color';
import {ProgressRing} from './StatusBadge';
import {T} from './T';

type Phase = 'hidden' | 'active' | 'done';

/**
 * Progresso do "salvar tudo" de uma playlist: só existe enquanto baixa.
 * Terminou → ✓ rápido e some. Parou (ou nunca começou) → nada na tela.
 */
function usePhase(playlist: Pick<Playlist, 'id' | 'cached_count'>) {
  const live = usePlaylistLive(playlist);
  const active = live.queued > 0;
  const [phase, setPhase] = useState<Phase>(active ? 'active' : 'hidden');
  const opacity = useRef(new Animated.Value(active ? 1 : 0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const wasActive = useRef(active);

  useEffect(() => {
    if (active) {
      setPhase('active');
      Animated.timing(opacity, {toValue: 1, duration: 180, useNativeDriver: true}).start();
    } else if (wasActive.current) {
      const fadeOut = () =>
        Animated.timing(opacity, {toValue: 0, duration: 260, useNativeDriver: true}).start(({finished}) => {
          if (finished) {
            setPhase('hidden');
          }
        });
      if (live.stopped) {
        fadeOut();
      } else {
        setPhase('done');
        pop.setValue(0.5);
        Animated.spring(pop, {toValue: 1, useNativeDriver: true, speed: 14, bounciness: 12}).start();
        const timer = setTimeout(fadeOut, 1300);
        wasActive.current = active;
        return () => clearTimeout(timer);
      }
    }
    wasActive.current = active;
  }, [active, live.stopped, opacity, pop]);

  return {live, phase, opacity, pop};
}

/** Anel com % (linhas da Biblioteca). Sem download rolando, mostra `idle` no lugar. */
export function DownloadRing({playlist, size = 30, idle}: {playlist: Playlist; size?: number; idle?: React.ReactNode}) {
  const accent = useAccent();
  const {live, phase, opacity, pop} = usePhase(playlist);
  if (phase === 'hidden') {
    return <View style={[styles.ring, {width: size, height: size}]}>{idle}</View>;
  }
  const ratio = playlist.track_count ? live.cached / playlist.track_count : 0;
  return (
    <Animated.View style={[styles.ring, {width: size, height: size, opacity}]}>
      {phase === 'done' ? (
        <Animated.View
          style={[
            styles.check,
            {width: size, height: size, borderRadius: size / 2, backgroundColor: accent.color, transform: [{scale: pop}]},
          ]}>
          <Check size={size * 0.55} color={accent.ink} strokeWidth={3.2} />
        </Animated.View>
      ) : (
        <>
          <ProgressRing size={size} progress={ratio} color={accent.color} track={rgba(accent.color, 0.14)} stroke={3} />
          <T variant="overline" color={accent.color} style={[styles.percent, {fontSize: size * 0.3}]}>
            {Math.round(ratio * 100)}
          </T>
        </>
      )}
    </Animated.View>
  );
}

/** Barra "Salvando 12 de 71" (tela da playlist). */
export function DownloadBar({playlist}: {playlist: Playlist}) {
  const accent = useAccent();
  const {live, phase, opacity, pop} = usePhase(playlist);
  if (phase === 'hidden') {
    return null;
  }
  const ratio = playlist.track_count ? live.cached / playlist.track_count : 0;
  return (
    <Animated.View style={[styles.bar, {opacity}]}>
      {phase === 'done' ? (
        <Animated.View style={[styles.doneLine, {transform: [{scale: pop}]}]}>
          <View style={[styles.doneDot, {backgroundColor: accent.color}]}>
            <Check size={11} color={accent.ink} strokeWidth={3.4} />
          </View>
          <T variant="caption" color={accent.color}>
            Salvo no servidor
          </T>
        </Animated.View>
      ) : (
        <>
          <T variant="caption" color={accent.color}>
            Salvando {live.cached} de {playlist.track_count}
          </T>
          <View style={[styles.track, {backgroundColor: rgba(accent.color, 0.14)}]}>
            <View style={[styles.fill, {width: `${ratio * 100}%`, backgroundColor: accent.color}]} />
          </View>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ring: {alignItems: 'center', justifyContent: 'center'},
  check: {alignItems: 'center', justifyContent: 'center'},
  percent: {position: 'absolute', letterSpacing: 0},
  bar: {gap: 6, marginTop: 4},
  doneLine: {flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start'},
  doneDot: {width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center'},
  track: {height: 3, borderRadius: 2, overflow: 'hidden'},
  fill: {height: 3, borderRadius: 2},
});
