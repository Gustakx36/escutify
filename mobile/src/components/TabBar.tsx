import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {House, LibraryBig, Search} from 'lucide-react-native';
import React, {useEffect, useState} from 'react';
import {Keyboard, StyleSheet, View} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {useActiveTrack} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useAccent} from '../state/settings';
import {MINI_PLAYER_HEIGHT, palette, TAB_BAR_HEIGHT} from '../theme';
import {MiniPlayer} from './MiniPlayer';
import {PressableScale} from './PressableScale';
import {T} from './T';

const TABS = {
  HomeTab: {label: 'Início', icon: House},
  SearchTab: {label: 'Buscar', icon: Search},
  LibraryTab: {label: 'Biblioteca', icon: LibraryBig},
} as const;

/** Espaço que o conteúdo das abas precisa deixar livre embaixo (mini player + abas). */
export function useBottomSpace(): number {
  const insets = useSafeAreaInsets();
  const active = useActiveTrack();
  return TAB_BAR_HEIGHT + insets.bottom + (active ? MINI_PLAYER_HEIGHT : 0) + 16;
}

function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

export function TabBar({state, navigation}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const keyboardOpen = useKeyboardOpen();
  // com o teclado aberto as abas somem (senão sobem junto e tampam a lista)
  if (keyboardOpen) {
    return null;
  }

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      {/* degradê só na faixa acima das abas; as abas têm fundo sólido */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(5,7,6,0)', 'rgba(5,7,6,0.9)', palette.bg]}
        locations={[0, 0.6, 1]}
        style={[StyleSheet.absoluteFill, {bottom: TAB_BAR_HEIGHT + insets.bottom}]}
      />
      <MiniPlayer />
      <View style={[styles.tabs, {paddingBottom: insets.bottom, height: TAB_BAR_HEIGHT + insets.bottom}]}>
        {state.routes.map((route, index) => {
          const focused = state.index === index;
          const tab = TABS[route.name as keyof typeof TABS];
          const Icon = tab.icon;
          const onPress = () => {
            const event = navigation.emit({type: 'tabPress', target: route.key, canPreventDefault: true});
            if (!focused && !event.defaultPrevented) {
              navigation.navigate(route.name, route.params);
            } else if (focused) {
              // toque na aba atual volta para a raiz dela
              navigation.navigate(route.name, {screen: route.name.replace('Tab', '')});
            }
          };
          return (
            <PressableScale key={route.key} style={styles.tab} scaleTo={0.9} onPress={onPress}>
              <Icon size={25} color={focused ? palette.text : palette.textFaint} strokeWidth={focused ? 2.4 : 2} />
              <T variant="caption" color={focused ? 'text' : 'faint'} style={styles.label}>
                {tab.label}
              </T>
              <View style={[styles.dot, focused ? {backgroundColor: accent.color} : null]} />
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 28},
  tabs: {flexDirection: 'row', alignItems: 'flex-start', paddingTop: 6, backgroundColor: palette.bg},
  tab: {flex: 1, alignItems: 'center', gap: 3},
  label: {fontSize: 11.5},
  dot: {width: 4, height: 4, borderRadius: 2, marginTop: 1},
});
