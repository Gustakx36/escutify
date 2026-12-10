import type {LucideIcon} from 'lucide-react-native';
import React from 'react';
import {ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';

import {useAccent} from '../state/settings';
import {palette, radius} from '../theme';
import {PressableScale} from './PressableScale';
import {T} from './T';

interface Props {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({title, onPress, variant = 'primary', icon: Icon, loading, disabled, compact, style}: Props) {
  const accent = useAccent();
  const colors = {
    primary: {bg: accent.color, fg: accent.ink, border: accent.color},
    secondary: {bg: 'transparent', fg: palette.text, border: palette.borderStrong},
    ghost: {bg: palette.surfaceHigh, fg: palette.text, border: palette.surfaceHigh},
    danger: {bg: 'transparent', fg: palette.danger, border: 'rgba(255,93,108,0.4)'},
  }[variant];

  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={[
        styles.button,
        compact ? styles.compact : null,
        {backgroundColor: colors.bg, borderColor: colors.border},
        disabled ? styles.disabled : null,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={colors.fg} />
      ) : (
        <View style={styles.row}>
          {Icon ? <Icon size={compact ? 16 : 18} color={colors.fg} strokeWidth={2.2} /> : null}
          <T variant="label" color={colors.fg} style={compact ? null : styles.text}>
            {title}
          </T>
        </View>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 50,
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: {height: 36, paddingHorizontal: 14},
  disabled: {opacity: 0.45},
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  text: {fontSize: 15},
});
