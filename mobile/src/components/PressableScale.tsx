import React, {useRef} from 'react';
import {Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle} from 'react-native';

// o próprio Pressable é animado: o estilo (flex, largura…) vale para o elemento
// que participa do layout, não para uma view interna
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface Props extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  children: React.ReactNode;
}

/** Toque com "afundar" em mola, usado em todos os botões e cartões. */
export function PressableScale({style, scaleTo = 0.96, children, onPressIn, onPressOut, ...rest}: Props) {
  const scale = useRef(new Animated.Value(1)).current;
  const animate = (toValue: number) =>
    Animated.spring(scale, {toValue, useNativeDriver: true, speed: 50, bounciness: toValue === 1 ? 6 : 0}).start();

  return (
    <AnimatedPressable
      {...rest}
      style={[style, {transform: [{scale}]}]}
      onPressIn={e => {
        animate(scaleTo);
        onPressIn?.(e);
      }}
      onPressOut={e => {
        animate(1);
        onPressOut?.(e);
      }}>
      {children}
    </AnimatedPressable>
  );
}
