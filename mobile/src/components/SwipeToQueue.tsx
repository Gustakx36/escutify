import {ListEnd} from 'lucide-react-native';
import React, {useMemo, useRef, useState} from 'react';
import {Animated, PanResponder, StyleSheet, View} from 'react-native';

import {useAccent} from '../state/settings';
import {palette} from '../theme';

/** quanto arrastar para valer (depois disso a linha "pesa" e o fundo acende) */
const THRESHOLD = 76;
const MAX = 128;

/**
 * Arrastar a linha da esquerda para a direita (como no Spotify): por baixo aparece o
 * ícone da fila; passou do ponto e soltou → `onSwipe`. A linha volta sozinha.
 * Só pega gesto claramente horizontal: a rolagem da lista continua normal.
 */
export function SwipeToQueue({
  onSwipe,
  enabled = true,
  children,
}: {
  onSwipe: () => void;
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const accent = useAccent();
  const x = useRef(new Animated.Value(0)).current;
  const armedRef = useRef(false);
  const [armed, setArmed] = useState(false);
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;

  const responder = useMemo(() => {
    const setArmedOnce = (value: boolean) => {
      if (armedRef.current !== value) {
        armedRef.current = value;
        setArmed(value);
      }
    };
    const finish = (commit: boolean) => {
      if (commit && armedRef.current) {
        onSwipeRef.current();
      }
      setArmedOnce(false);
      Animated.spring(x, {toValue: 0, useNativeDriver: false, speed: 18, bounciness: 7}).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => enabled && g.dx > 12 && g.dx > Math.abs(g.dy) * 2,
      // já arrastando de lado: a lista não rouba o gesto
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const dx = Math.max(0, g.dx);
        const value = dx <= THRESHOLD ? dx : THRESHOLD + (dx - THRESHOLD) * 0.35;
        x.setValue(Math.min(value, MAX));
        setArmedOnce(dx >= THRESHOLD);
      },
      onPanResponderRelease: () => finish(true),
      onPanResponderTerminate: () => finish(false),
    });
  }, [enabled, x]);

  return (
    <View>
      <Animated.View
        pointerEvents="none"
        style={[styles.under, {width: x, backgroundColor: armed ? accent.color : palette.surfaceHigh}]}>
        <Animated.View
          style={{
            opacity: x.interpolate({inputRange: [0, 28, THRESHOLD], outputRange: [0, 0.6, 1], extrapolate: 'clamp'}),
            transform: [
              {scale: x.interpolate({inputRange: [0, THRESHOLD, MAX], outputRange: [0.5, 1, 1.12], extrapolate: 'clamp'})},
            ],
          }}>
          <ListEnd size={24} color={armed ? accent.ink : palette.text} strokeWidth={2.2} />
        </Animated.View>
      </Animated.View>
      <Animated.View style={{transform: [{translateX: x}]}} {...responder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  under: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    justifyContent: 'center',
    paddingLeft: 24,
  },
});
