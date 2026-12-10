import {Download} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';

import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {toast} from '../state/ui';
import {startUpdate, updateStore} from '../state/update';
import {palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {Button} from './Button';
import {T} from './T';

/** Aviso de versão nova do app, com o botão Atualizar. */
export function UpdateBanner({style}: {style?: object}) {
  const accent = useAccent();
  const {available, phase, progress} = useStore(updateStore, s => s);
  if (!available) {
    return null;
  }
  const update = async () => {
    const result = await startUpdate();
    if (result === 'needs-permission') {
      toast('Permita instalar apps do Escutify e volte para o app.', 'info');
    } else if (result === 'error') {
      toast('Não consegui baixar a atualização.', 'error');
    }
  };
  const label =
    phase === 'downloading'
      ? progress >= 0
        ? `Baixando ${Math.round(progress * 100)}%`
        : 'Baixando…'
      : phase === 'installing'
      ? 'Abrindo instalador…'
      : 'Atualizar';
  return (
    <View style={[styles.card, {borderColor: rgba(accent.color, 0.35), backgroundColor: rgba(accent.color, 0.08)}, style]}>
      <Download size={20} color={accent.color} />
      <T variant="label" style={styles.text}>
        Nova versão {available}
      </T>
      <Button title={label} compact onPress={update} disabled={phase !== 'idle'} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  text: {flex: 1, color: palette.text},
});
