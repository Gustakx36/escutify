import {useRoute, type RouteProp} from '@react-navigation/native';
import {Radio} from 'lucide-react-native';
import React, {useEffect, useMemo} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {api} from '../api/client';
import type {RadioDetail} from '../api/types';
import {Artwork} from '../components/Artwork';
import {Collection} from '../components/Collection';
import {EmptyState} from '../components/Common';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {seedTracks} from '../state/live';
import {useResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {palette} from '../theme';
import {formatTotal, plural} from '../utils/format';

/**
 * "Rádio" da música, como o "Iniciar rádio" do YouTube Music: a própria música
 * primeiro e depois as parecidas. Toca como uma playlist (sem salvar).
 */
export function RadioScreen() {
  const route = useRoute<RouteProp<TabStackParamList, 'Radio'>>();
  const {track} = route.params;
  const accent = useAccent();
  const {data, error, refreshing, refresh} = useResource<RadioDetail>(`radio:${track.id}`, () => api.radio(track.id));

  const tracks = useMemo(() => (data ? [data.seed, ...data.tracks] : []), [data]);

  useEffect(() => {
    if (tracks.length) {
      seedTracks(tracks);
    }
  }, [tracks]);

  if (!data) {
    return (
      <View style={styles.center}>
        {error ? (
          <EmptyState icon={Radio} title="Não deu para montar o rádio" message={error.message} action="Tentar de novo" onAction={refresh} />
        ) : (
          <ActivityIndicator color={palette.textMuted} size="large" />
        )}
      </View>
    );
  }

  const name = data.name;
  const cover = data.image ?? track.image_large ?? track.image;

  return (
    <Collection
      source={{type: 'radio', id: track.id, name}}
      title={name}
      color={data.color ?? track.color}
      renderCover={size => (
        <View>
          <Artwork uri={cover} size={size} radius={10} color={data.color ?? track.color} />
          <View style={[styles.badge, {backgroundColor: accent.color}]}>
            <Radio size={18} color={accent.ink} strokeWidth={2.4} />
          </View>
        </View>
      )}
      tracks={tracks}
      refreshing={refreshing}
      onRefresh={refresh}
      meta={
        <T variant="caption" color="muted">
          Baseado em {track.artist} · {plural(tracks.length, 'música', 'músicas')} ·{' '}
          {formatTotal(tracks.reduce((sum, t) => sum + (t.duration_ms ?? 0), 0))}
        </T>
      }
    />
  );
}

const styles = StyleSheet.create({
  center: {flex: 1, backgroundColor: palette.bg, alignItems: 'center', justifyContent: 'center'},
  badge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
