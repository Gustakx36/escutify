import {Heart} from 'lucide-react-native';
import React from 'react';

import type {Track} from '../api/types';
import {setLiked, useLive} from '../state/live';
import {invalidate} from '../state/resources';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {palette} from '../theme';
import {IconButton} from './IconButton';

export function LikeButton({track, size = 24}: {track: Track; size?: number}) {
  const accent = useAccent();
  const {liked} = useLive(track);
  const toggle = async () => {
    try {
      await setLiked(track, !liked);
      toast(liked ? 'Removida das curtidas' : 'Adicionada às curtidas', 'success');
      invalidate('liked', 'home');
    } catch {
      toast('Não consegui salvar a curtida.', 'error');
    }
  };
  return (
    <IconButton
      icon={Heart}
      size={size}
      onPress={toggle}
      color={liked ? accent.color : palette.text}
      fill={liked ? accent.color : 'none'}
      label={liked ? 'Descurtir' : 'Curtir'}
    />
  );
}
