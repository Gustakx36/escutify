import {CircleAlert, CircleCheck, Info} from 'lucide-react-native';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet} from 'react-native';
import {useActiveTrack} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {toasts} from '../state/ui';
import {MINI_PLAYER_HEIGHT, palette, radius, TAB_BAR_HEIGHT} from '../theme';
import {T} from './T';

export function ToastHost() {
  const current = useStore(toasts, s => s);
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const active = useActiveTrack();
  const anim = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(current);

  useEffect(() => {
    if (!current) {
      return;
    }
    setShown(current);
    anim.stopAnimation();
    anim.setValue(0);
    Animated.spring(anim, {toValue: 1, useNativeDriver: true, speed: 18, bounciness: 6}).start();
    const id = current.id;
    const timer = setTimeout(
      () =>
        Animated.timing(anim, {toValue: 0, duration: 200, useNativeDriver: true}).start(({finished}) => {
          // só este aviso pode se dispensar: uma animação interrompida (porque chegou
          // outro aviso) não pode apagar o aviso novo — era isso que deixava um fixo
          if (finished && toasts.get()?.id === id) {
            toasts.set(null);
          }
        }),
      current.tone === 'error' ? 4200 : 2600,
    );
    return () => clearTimeout(timer);
  }, [current, anim]);

  if (!shown) {
    return null;
  }
  const Icon = shown.tone === 'success' ? CircleCheck : shown.tone === 'error' ? CircleAlert : Info;
  const color = shown.tone === 'success' ? accent.color : shown.tone === 'error' ? palette.danger : palette.text;
  const bottom = insets.bottom + TAB_BAR_HEIGHT + (active ? MINI_PLAYER_HEIGHT : 0) + 12;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.toast,
        {
          bottom,
          opacity: anim,
          transform: [{translateY: anim.interpolate({inputRange: [0, 1], outputRange: [16, 0]})}],
        },
      ]}>
      <Icon size={18} color={color} />
      <T variant="label" style={styles.text}>
        {shown.message}
      </T>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: radius.md,
    backgroundColor: '#1f2823',
    borderWidth: 1,
    borderColor: palette.border,
    elevation: 12,
  },
  text: {flex: 1},
});
