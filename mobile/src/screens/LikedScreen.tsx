import {Heart} from 'lucide-react-native';
import React, {useEffect} from 'react';

import {api} from '../api/client';
import type {Track} from '../api/types';
import {Collection} from '../components/Collection';
import {EmptyState} from '../components/Common';
import {LikedCover} from '../components/PlaylistViews';
import {T} from '../components/T';
import {seedTracks} from '../state/live';
import {useResource} from '../state/resources';
import {useAccent, useSettings} from '../state/settings';
import {plural} from '../utils/format';

export function LikedScreen() {
  const accent = useAccent();
  const {user} = useSettings();
  const {data, refreshing, refresh} = useResource<Track[]>('liked', api.likes);
  const tracks = data ?? [];

  useEffect(() => {
    if (data) {
      seedTracks(data);
    }
  }, [data]);

  return (
    <Collection
      source={{type: 'liked', id: 'liked', name: 'Músicas curtidas'}}
      title="Músicas curtidas"
      color={accent.deep}
      renderCover={size => <LikedCover size={size} radius={12} />}
      tracks={tracks}
      refreshing={refreshing}
      onRefresh={refresh}
      meta={
        <T variant="caption" color="muted">
          {user ? `${user} · ` : ''}
          {plural(tracks.length, 'música', 'músicas')}
        </T>
      }
      empty={
        data ? (
          <EmptyState
            icon={Heart}
            title="Nada curtido ainda"
            message="Toque no coração de uma música para ela aparecer aqui."
          />
        ) : null
      }
    />
  );
}
