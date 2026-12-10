/**
 * @format
 */

import {AppRegistry} from 'react-native';
import TrackPlayer from 'react-native-track-player';

import {name as appName} from './app.json';
import App from './src/App';
import {PlaybackService} from './src/player/service';

AppRegistry.registerComponent(appName, () => App);
// controles da notificação / tela de bloqueio / fone funcionam com o app em segundo plano
TrackPlayer.registerPlaybackService(() => PlaybackService);
