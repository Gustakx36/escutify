import {DarkTheme, NavigationContainer, type Theme} from '@react-navigation/native';
import React, {useEffect} from 'react';
import {AppState, StatusBar, StyleSheet, View} from 'react-native';
import TrackPlayer, {Event, useTrackPlayerEvents} from 'react-native-track-player';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ToastHost} from './components/ToastHost';
import {AddMenuSheet, CreatePlaylistSheet, NamePromptSheet} from './components/PlaylistSheets';
import {TrackActionsSheet} from './components/TrackActionsSheet';
import {RootNavigator} from './navigation/RootNavigator';
import {navigationRef} from './navigation/types';
import {explainPlaybackError, setupPlayer, type EscutifyPlayerTrack} from './player';
import {restoreSession, saveSession} from './player/session';
import {getLive, nudgeLive, startLiveSync, stopLiveSync} from './state/live';
import {startNetworkWatch} from './state/network';
import {loadOffline} from './state/offline';
import {invalidate} from './state/resources';
import {SettingsProvider, useSettings} from './state/settings';
import {toast} from './state/ui';
import {checkForUpdate, onAppResumed} from './state/update';
import {isPreviewTrack} from './player/preview';
import {palette} from './theme';

const navTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: palette.bg,
    card: palette.bg,
    border: palette.border,
    text: palette.text,
  },
};

/** Liga o player às telas: observa o download da faixa atual + próxima e explica erros. */
function PlayerBridge() {
  useEffect(() => {
    setupPlayer()
      // volta o que estava tocando quando o app fechou (pausado, no mesmo segundo)
      .then(() => restoreSession())
      .catch(err => toast(`Player: ${err?.message ?? err}`, 'error'));
  }, []);

  // indo para segundo plano / fechando: guarda o estado já (no celular e no servidor)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        saveSession('leave');
      }
    });
    return () => subscription.remove();
  }, []);

  // tempo real (downloads, contadores) enquanto está conectado
  useEffect(() => {
    startLiveSync();
    return stopLiveSync;
  }, []);

  // versão nova do app: ao abrir e sempre que volta para o app
  useEffect(() => {
    checkForUpdate();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        onAppResumed();
      }
    });
    return () => subscription.remove();
  }, []);

  useTrackPlayerEvents([Event.PlaybackActiveTrackChanged, Event.PlaybackError], async event => {
    if (event.type === Event.PlaybackActiveTrackChanged) {
      const track = event.track as EscutifyPlayerTrack | undefined;
      if (isPreviewTrack(track)) {
        return;
      }
      if (track?.id && getLive(track.id)?.status !== 'cached') {
        nudgeLive();
      }
      // o serviço registra o play; "Últimas tocadas" na tela atualiza logo depois
      // e a playlist de onde veio sobe para o topo da lista
      setTimeout(() => invalidate('last-played', 'home', 'playlists'), 1500);
      return;
    }
    const current = (await TrackPlayer.getActiveTrack()) as EscutifyPlayerTrack | undefined;
    if (!current || isPreviewTrack(current)) {
      return;
    }
    const reason = await explainPlaybackError(current.id);
    toast(`Não tocou “${current.title}”${reason ? `: ${reason}` : ''}`, 'error');
  });

  return null;
}

function Shell() {
  const {ready, connected} = useSettings();

  // rede (Wi-Fi/dados/offline) e as músicas baixadas no celular, desde a abertura
  useEffect(() => {
    loadOffline();
    return startNetworkWatch();
  }, []);
  if (!ready) {
    return <View style={styles.fill} />;
  }
  return (
    <View style={styles.fill}>
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <RootNavigator />
        {connected ? (
          <>
            <PlayerBridge />
            <TrackActionsSheet />
            <AddMenuSheet />
            <CreatePlaylistSheet />
            <NamePromptSheet />
          </>
        ) : null}
      </NavigationContainer>
      <ToastHost />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <SettingsProvider>
        <Shell />
      </SettingsProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1, backgroundColor: palette.bg},
});
