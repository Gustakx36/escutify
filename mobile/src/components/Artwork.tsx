import {Music, type LucideIcon} from 'lucide-react-native';
import React, {useRef, useState} from 'react';
import {Animated, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';

import {palette} from '../theme';

interface Props {
  uri?: string | null;
  size: number;
  radius?: number;
  color?: string | null;
  style?: StyleProp<ViewStyle>;
  /** ícone enquanto não tem imagem (artista: silhueta) */
  placeholder?: LucideIcon;
}

/** Capa com placeholder e fade-in quando carrega. */
export function Artwork({uri, size, radius = 8, color, style, placeholder: Placeholder = Music}: Props) {
  const [failed, setFailed] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;

  return (
    <View
      style={[
        styles.box,
        {width: size, height: size, borderRadius: radius, backgroundColor: color ?? palette.surfaceHigh},
        style,
      ]}>
      <Placeholder size={Math.max(14, size * 0.34)} color="rgba(255,255,255,0.28)" />
      {uri && !failed ? (
        <Animated.Image
          source={{uri}}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, {opacity}]}
          onLoad={() => Animated.timing(opacity, {toValue: 1, duration: 220, useNativeDriver: true}).start()}
          onError={() => setFailed(true)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
});
