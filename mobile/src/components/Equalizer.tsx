import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';

const PATTERNS = [
  [0.35, 1, 0.55, 0.85],
  [0.8, 0.4, 1, 0.5],
  [0.5, 0.9, 0.3, 1],
];

/** Barrinhas animadas da faixa tocando — o mesmo desenho das ondas do logo. */
export function Equalizer({playing, color, size = 14}: {playing: boolean; color: string; size?: number}) {
  const values = useRef(PATTERNS.map(() => new Animated.Value(0.4))).current;

  useEffect(() => {
    if (!playing) {
      values.forEach(v => Animated.timing(v, {toValue: 0.35, duration: 200, useNativeDriver: true}).start());
      return;
    }
    const loops = values.map((value, i) =>
      Animated.loop(
        Animated.sequence(
          PATTERNS[i].map(toValue =>
            Animated.timing(value, {
              toValue,
              duration: 260 + i * 40,
              easing: Easing.inOut(Easing.quad),
              useNativeDriver: true,
            }),
          ),
        ),
      ),
    );
    loops.forEach(loop => loop.start());
    return () => loops.forEach(loop => loop.stop());
  }, [playing, values]);

  return (
    <View style={[styles.row, {height: size, width: size}]}>
      {values.map((value, i) => (
        <Animated.View
          key={i}
          style={[styles.bar, {backgroundColor: color, height: size, width: size / 5, transform: [{scaleY: value}]}]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between'},
  bar: {borderRadius: 2},
});
