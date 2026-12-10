import type {LucideIcon} from 'lucide-react-native';
import React, {useEffect, useRef} from 'react';
import {Animated, Modal, Pressable, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {palette, radius} from '../theme';
import {PressableScale} from './PressableScale';
import {T} from './T';

/** Folha que sobe de baixo, com fundo escurecido. */
export function Sheet({visible, onClose, children}: {visible: boolean; onClose: () => void; children: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      anim.setValue(0);
      Animated.spring(anim, {toValue: 1, useNativeDriver: true, speed: 16, bounciness: 4}).start();
    }
  }, [visible, anim]);

  const close = () => Animated.timing(anim, {toValue: 0, duration: 170, useNativeDriver: true}).start(onClose);

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="none" onRequestClose={close}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, {opacity: anim}]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} />
      </Animated.View>
      <Animated.View
        style={[
          styles.sheet,
          {
            paddingBottom: insets.bottom + 12,
            transform: [{translateY: anim.interpolate({inputRange: [0, 1], outputRange: [420, 0]})}],
          },
        ]}>
        <View style={styles.handle} />
        {children}
      </Animated.View>
    </Modal>
  );
}

export function SheetItem({
  icon: Icon,
  label,
  hint,
  color = palette.text,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  color?: string;
  onPress: () => void;
}) {
  return (
    <PressableScale style={styles.item} scaleTo={0.98} onPress={onPress}>
      <Icon size={22} color={color} />
      <View style={styles.itemText}>
        <T variant="bodyStrong" color={color}>
          {label}
        </T>
        {hint ? (
          <T variant="caption" color="muted">
            {hint}
          </T>
        ) : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  backdrop: {backgroundColor: 'rgba(0,0,0,0.6)'},
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#151b18',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: palette.borderStrong,
    marginBottom: 10,
  },
  item: {flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 22, paddingVertical: 13},
  itemText: {flex: 1, gap: 2},
});
