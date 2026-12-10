import type {LucideIcon} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, type StyleProp, type ViewStyle} from 'react-native';

import {palette} from '../theme';
import {PressableScale} from './PressableScale';

interface Props {
  icon: LucideIcon;
  onPress?: () => void;
  onLongPress?: () => void;
  size?: number;
  color?: string;
  /** fundo circular (ex.: botão de play) */
  background?: string;
  diameter?: number;
  fill?: string;
  strokeWidth?: number;
  disabled?: boolean;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon: Icon,
  onPress,
  onLongPress,
  size = 22,
  color = palette.text,
  background,
  diameter,
  fill = 'none',
  strokeWidth = 2,
  disabled,
  label,
  style,
}: Props) {
  const box = diameter ?? size + 18;
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      scaleTo={0.88}
      style={[
        styles.button,
        {width: box, height: box, borderRadius: box / 2},
        disabled ? styles.disabled : null,
        background ? {backgroundColor: background} : null,
        style,
      ]}>
      <Icon size={size} color={color} fill={fill} strokeWidth={strokeWidth} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {alignItems: 'center', justifyContent: 'center'},
  disabled: {opacity: 0.35},
});
