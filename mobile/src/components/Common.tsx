import {useNavigation} from '@react-navigation/native';
import {ChevronLeft, type LucideIcon} from 'lucide-react-native';
import React from 'react';
import {Image, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, RadialGradient, Rect, Stop} from 'react-native-svg';

import {useAccent} from '../state/settings';
import {palette} from '../theme';
import {Button} from './Button';
import {IconButton} from './IconButton';
import {T} from './T';

const LOGO = require('../assets/logo.png');

/** Logo (orelha + ondas) com brilho suave atrás, na cor de destaque. */
export function Logo({size, glow = true}: {size: number; glow?: boolean}) {
  const accent = useAccent();
  return (
    <View style={{width: size, height: size}}>
      {glow ? (
        <Svg style={StyleSheet.absoluteFill} width={size} height={size}>
          <Defs>
            <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={accent.color} stopOpacity={0.38} />
              <Stop offset="60%" stopColor={accent.color} stopOpacity={0.08} />
              <Stop offset="100%" stopColor={accent.color} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width={size} height={size} fill="url(#glow)" />
        </Svg>
      ) : null}
      <Image source={LOGO} style={{width: size, height: size}} resizeMode="contain" />
    </View>
  );
}

/** Barra superior das telas internas (voltar + título + ações). */
export function TopBar({
  title,
  right,
  style,
  icon = ChevronLeft,
  onBack,
}: {
  title?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  icon?: LucideIcon;
  onBack?: () => void;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.topBar, {paddingTop: insets.top + 6}, style]}>
      <IconButton icon={icon} size={26} onPress={onBack ?? (() => navigation.goBack())} label="Voltar" />
      <T variant="subtitle" numberOfLines={1} align="center" style={styles.topTitle}>
        {title ?? ''}
      </T>
      <View style={styles.topRight}>{right}</View>
    </View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  message,
  action,
  onAction,
}: {
  icon: LucideIcon;
  title: string;
  message: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon size={30} color={palette.textMuted} />
      </View>
      <T variant="title" align="center">
        {title}
      </T>
      <T variant="body" color="muted" align="center">
        {message}
      </T>
      {action && onAction ? <Button title={action} onPress={onAction} style={styles.emptyButton} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 6},
  topTitle: {flex: 1, marginHorizontal: 4},
  topRight: {minWidth: 40, flexDirection: 'row', justifyContent: 'flex-end'},
  empty: {alignItems: 'center', paddingHorizontal: 32, paddingVertical: 48, gap: 10},
  emptyIcon: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: palette.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  emptyButton: {marginTop: 12},
});
