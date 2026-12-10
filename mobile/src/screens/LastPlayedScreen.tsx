import {History} from 'lucide-react-native';
import React, {useEffect} from 'react';

import {api} from '../api/client';
import type {Track} from '../api/types';
import {Collection} from '../components/Collection';
import {EmptyState} from '../components/Common';
import {LastPlayedCover} from '../components/PlaylistViews';
import {T} from '../components/T';
import {seedTracks} from '../state/live';
import {useResource} from '../state/resources';

/** As 20 últimas tocadas que não estão em nenhuma playlist sua nem nas curtidas. */
export function LastPlayedScreen() {
  const {data, refreshing, refresh} = useResource<Track[]>(
    'last-played',
    api.lastPlayed,
  );
  const tracks = data ?? [];

  useEffect(() => {
    if (data) {
      seedTracks(data);
    }
  }, [data]);

  return (
    <Collection
      source={{type: 'recent', id: 'last-played', name: 'Últimas tocadas'}}
      title="Últimas tocadas"
      color="#26302c"
      renderCover={size => <LastPlayedCover size={size} radius={12} />}
      tracks={tracks}
      refreshing={refreshing}
      onRefresh={refresh}
      meta={
        <T variant="caption" color="muted">
          Fora das suas playlists · ficam as 20 mais recentes
        </T>
      }
      empty={
        data ? (
          <EmptyState
            icon={History}
            title="Nada por aqui"
            message="Músicas tocadas fora das playlists aparecem aqui."
          />
        ) : null
      }
    />
  );
}
