import {createBottomTabNavigator, type BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import React from 'react';

import {TabBar} from '../components/TabBar';
import {AccessScreen} from '../screens/AccessScreen';
import {AddPlaylistScreen} from '../screens/AddPlaylistScreen';
import {ArtistScreen} from '../screens/ArtistScreen';
import {CatalogPlaylistScreen} from '../screens/CatalogPlaylistScreen';
import {ChooseVersionScreen} from '../screens/ChooseVersionScreen';
import {DownloadQueueScreen} from '../screens/DownloadQueueScreen';
import {HomeScreen} from '../screens/HomeScreen';
import {LibraryScreen} from '../screens/LibraryScreen';
import {LastPlayedScreen} from '../screens/LastPlayedScreen';
import {LikedScreen} from '../screens/LikedScreen';
import {NowPlayingScreen} from '../screens/NowPlayingScreen';
import {PersonScreen} from '../screens/PersonScreen';
import {PlaylistScreen} from '../screens/PlaylistScreen';
import {QueueScreen} from '../screens/QueueScreen';
import {RadioScreen} from '../screens/RadioScreen';
import {SearchScreen} from '../screens/SearchScreen';
import {SettingsScreen} from '../screens/SettingsScreen';
import {SetupScreen} from '../screens/SetupScreen';
import {useSettings} from '../state/settings';
import {palette} from '../theme';
import type {RootStackParamList, TabParamList, TabStackParamList} from './types';

const Root = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<TabParamList>();
const TabStack = createNativeStackNavigator<TabStackParamList>();

const stackOptions = {
  headerShown: false,
  contentStyle: {backgroundColor: palette.bg},
  animation: 'slide_from_right',
} as const;

/** Cada aba tem sua pilha (raiz → playlist → …), como no Spotify: a barra de abas e o mini player continuam visíveis. */
function tabStack(initial: 'Home' | 'Search' | 'Library') {
  return function TabStackNavigator() {
    return (
      <TabStack.Navigator initialRouteName={initial} screenOptions={stackOptions}>
        {initial === 'Home' ? <TabStack.Screen name="Home" component={HomeScreen} /> : null}
        {initial === 'Search' ? <TabStack.Screen name="Search" component={SearchScreen} /> : null}
        {initial === 'Library' ? <TabStack.Screen name="Library" component={LibraryScreen} /> : null}
        <TabStack.Screen name="Playlist" component={PlaylistScreen} />
        <TabStack.Screen name="Liked" component={LikedScreen} />
        <TabStack.Screen name="LastPlayed" component={LastPlayedScreen} />
        <TabStack.Screen name="CatalogPlaylist" component={CatalogPlaylistScreen} />
        <TabStack.Screen name="Radio" component={RadioScreen} getId={({params}) => params.track.id} />
        {/* um por artista: abrir de novo um que já está na pilha volta para ele */}
        <TabStack.Screen
          name="Artist"
          component={ArtistScreen}
          getId={({params}) => params.id ?? `name:${params.name}`}
        />
      </TabStack.Navigator>
    );
  };
}

const HomeStack = tabStack('Home');
const SearchStack = tabStack('Search');
const LibraryStack = tabStack('Library');

const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

function MainTabs() {
  return (
    <Tabs.Navigator
      tabBar={renderTabBar}
      screenOptions={{headerShown: false, sceneStyle: {backgroundColor: palette.bg}, animation: 'fade'}}>
      <Tabs.Screen name="HomeTab" component={HomeStack} />
      <Tabs.Screen name="SearchTab" component={SearchStack} />
      <Tabs.Screen name="LibraryTab" component={LibraryStack} />
    </Tabs.Navigator>
  );
}

export function RootNavigator() {
  const {connected, isAdmin} = useSettings();
  return (
    <Root.Navigator screenOptions={stackOptions}>
      {connected ? (
        <>
          <Root.Screen name="Main" component={MainTabs} />
          <Root.Screen
            name="NowPlaying"
            component={NowPlayingScreen}
            options={{animation: 'slide_from_bottom', presentation: 'modal'}}
          />
          <Root.Screen name="Queue" component={QueueScreen} options={{animation: 'slide_from_bottom'}} />
          <Root.Screen
            name="AddPlaylist"
            component={AddPlaylistScreen}
            options={{animation: 'slide_from_bottom', presentation: 'modal'}}
          />
          <Root.Screen name="ChooseVersion" component={ChooseVersionScreen} />
          <Root.Screen name="Settings" component={SettingsScreen} />
          {isAdmin ? (
            <>
              <Root.Screen name="Access" component={AccessScreen} />
              <Root.Screen name="DownloadQueue" component={DownloadQueueScreen} />
              <Root.Screen name="Person" component={PersonScreen} />
              <Root.Screen name="PersonPlaylist" component={PlaylistScreen} initialParams={{readOnly: true}} />
            </>
          ) : null}
        </>
      ) : (
        <Root.Screen name="Setup" component={SetupScreen} options={{animation: 'fade'}} />
      )}
    </Root.Navigator>
  );
}
