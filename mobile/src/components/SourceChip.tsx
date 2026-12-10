import {CloudDownload, HardDrive, Search, Smartphone, TriangleAlert} from 'lucide-react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';

import type {Track} from '../api/types';
import {useLive} from '../state/live';
import {useOfflineState} from '../state/offline';
import {useAccent} from '../state/settings';
import {palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {T} from './T';

/** De onde vem o áudio da faixa tocando: do storagebox ou streaming+salvando. */
export function SourceChip({track}: {track: Track}) {
  const accent = useAccent();
  const live = useLive(track);
  const phone = useOfflineState(track.id);

  let Icon = CloudDownload;
  let label = 'Streaming · vai ficar salva no servidor';
  let color: string = palette.textMuted;
  if (phone.downloaded) {
    Icon = Smartphone;
    label = 'Tocando do celular';
    color = accent.color;
  } else if (live.status === 'cached') {
    Icon = HardDrive;
    label = 'Tocando do seu servidor';
    color = accent.color;
  } else if (live.status === 'downloading') {
    label = live.progress != null ? `Streaming · salvando ${Math.round(live.progress * 100)}%` : 'Streaming · salvando…';
    color = accent.color;
  } else if (live.status === 'pending') {
    Icon = Search;
    label = 'Procurando no YouTube…';
  } else if (live.status === 'unavailable') {
    Icon = TriangleAlert;
    label = 'Música não encontrada';
    color = palette.warning;
  }

  return (
    <View style={[styles.chip, {backgroundColor: rgba(color === palette.textMuted ? '#ffffff' : color, 0.12)}]}>
      <Icon size={13} color={color} strokeWidth={2.4} />
      <T variant="label" color={color} style={styles.text}>
        {label}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    height: 26,
    borderRadius: radius.pill,
  },
  text: {fontSize: 12},
});
