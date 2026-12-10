import {Alert} from 'react-native';

import type {AudioChoice, Freed} from '../api/client';
import {formatBytes, plural} from '../utils/format';

/**
 * Apagar playlist. Só o admin escolhe apagar também as músicas do servidor
 * (as que não estão em outra playlist/curtida); os outros só tiram da biblioteca.
 */
export function confirmRemovePlaylist(name: string, remove: (audio: AudioChoice) => void, isAdmin: boolean) {
  if (!isAdmin) {
    Alert.alert(`Apagar “${name}”?`, undefined, [
      {text: 'Cancelar', style: 'cancel'},
      {text: 'Apagar', style: 'destructive', onPress: () => remove('keep')},
    ]);
    return;
  }
  Alert.alert(`Apagar “${name}”?`, 'As músicas salvas podem ficar no servidor ou ser apagadas.', [
    {text: 'Cancelar', style: 'cancel'},
    {text: 'Só a playlist', onPress: () => remove('keep')},
    {text: 'Apagar músicas', style: 'destructive', onPress: () => remove('delete')},
  ]);
}

export function freedMessage(prefix: string, freed: Freed): string {
  if (!freed.deleted_files) {
    return prefix;
  }
  return `${prefix} · ${plural(freed.deleted_files, 'música apagada', 'músicas apagadas')} (${formatBytes(freed.freed_bytes)})`;
}
