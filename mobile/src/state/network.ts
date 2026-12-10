import NetInfo, {type NetInfoState} from '@react-native-community/netinfo';

import {createStore, useStore} from './store';

/** Conexão atual: sem internet o app usa o que guardou e só toca o que está no celular. */
export const network = createStore({online: true, cellular: false});

function apply(state: NetInfoState) {
  const online = state.isConnected !== false && state.isInternetReachable !== false;
  const cellular = state.type === 'cellular';
  const current = network.get();
  if (current.online !== online || current.cellular !== cellular) {
    network.set({online, cellular});
  }
}

export function startNetworkWatch(): () => void {
  NetInfo.fetch().then(apply);
  return NetInfo.addEventListener(apply);
}

export function useOnline(): boolean {
  return useStore(network, s => s.online);
}
