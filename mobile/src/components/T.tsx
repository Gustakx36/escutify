import React from 'react';
import {StyleSheet, Text, type TextProps, type TextStyle} from 'react-native';

import {fonts, palette} from '../theme';

const variants = StyleSheet.create({
  hero: {fontFamily: fonts.display, fontSize: 34, lineHeight: 38, letterSpacing: -0.8},
  display: {fontFamily: fonts.display, fontSize: 26, lineHeight: 31, letterSpacing: -0.5},
  title: {fontFamily: fonts.display, fontSize: 20, lineHeight: 25, letterSpacing: -0.3},
  subtitle: {fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21},
  body: {fontFamily: fonts.regular, fontSize: 14.5, lineHeight: 20},
  bodyStrong: {fontFamily: fonts.medium, fontSize: 15, lineHeight: 20},
  caption: {fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 16},
  label: {fontFamily: fonts.semibold, fontSize: 13, lineHeight: 17},
  overline: {fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 1.3, textTransform: 'uppercase'},
});

const tones = {
  text: palette.text,
  muted: palette.textMuted,
  faint: palette.textFaint,
};

export type TextVariant = keyof typeof variants;

interface Props extends TextProps {
  variant?: TextVariant;
  /** 'text' | 'muted' | 'faint' ou uma cor */
  color?: keyof typeof tones | string;
  align?: TextStyle['textAlign'];
}

/** Texto com a tipografia do Escutify (Space Grotesk nos títulos, Inter no resto). */
export function T({variant = 'body', color = 'text', align, style, ...rest}: Props) {
  const tone = color in tones ? tones[color as keyof typeof tones] : color;
  return (
    <Text
      {...rest}
      allowFontScaling={false}
      style={[styles.base, variants[variant], {color: tone}, align ? {textAlign: align} : null, style]}
    />
  );
}

const styles = StyleSheet.create({
  base: {includeFontPadding: false},
});
