import {Share2} from 'lucide-react-native';
import React from 'react';
import {Share, StyleSheet, View} from 'react-native';

import {useAccent} from '../state/settings';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {capitalize} from '../utils/format';
import {Button} from './Button';
import {T} from './T';

/** Mostra um token recém-gerado (única vez) com botão de compartilhar. */
export function TokenReveal({name, token, onDone}: {name: string; token: string; onDone: () => void}) {
  const accent = useAccent();
  return (
    <View style={styles.wrap}>
      <T variant="title">Acesso de {capitalize(name)}</T>
      <View style={[styles.box, {borderColor: rgba(accent.color, 0.4)}]}>
        <T variant="body" selectable style={styles.token}>
          {token}
        </T>
      </View>
      <T variant="caption" color={palette.warning}>
        Esse token só aparece agora.
      </T>
      <Button
        title="Compartilhar"
        icon={Share2}
        onPress={() => Share.share({message: `Seu acesso ao Escutify:\n${token}`})}
      />
      <Button title="Pronto" variant="secondary" onPress={onDone} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: 14},
  box: {borderWidth: 1, borderRadius: radius.md, padding: 14, backgroundColor: palette.bg},
  token: {fontFamily: fonts.medium, letterSpacing: 0.3},
});
