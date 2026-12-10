import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Check, CloudDownload, Music, Plus} from 'lucide-react-native';
import React, {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {api} from '../api/client';
import type {CatalogPlaylistDetail, Track, TrackStatus} from '../api/types';
import {Artwork} from '../components/Artwork';
import {Button} from '../components/Button';
import {Collection} from '../components/Collection';
import {EmptyState} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {withNameConflict} from '../components/nameConflict';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {nudgeLive, seedTracks, useFilteredIds} from '../state/live';
import {invalidate, setResource, useResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {palette} from '../theme';
import {formatTotal, plural} from '../utils/format';

/**
 * Playlist do YouTube Music achada na busca, ainda NÃO salva: mostra as músicas
 * (as que já estão no servidor aparecem normais), dá para tocar, salvar uma cópia na
 * biblioteca ou só baixar as músicas no servidor.
 */
export function CatalogPlaylistScreen() {
  const route = useRoute<RouteProp<TabStackParamList, 'CatalogPlaylist'>>();
  const navigation = useNavigation<NativeStackNavigationProp<TabStackParamList>>();
  const {id, name, image} = route.params;
  const key = `catalog-playlist:${id}`;
  const {data, error, refreshing, refresh} = useResource<CatalogPlaylistDetail>(key, () => api.catalogPlaylist(id));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      seedTracks(data.tracks);
    }
  }, [data]);

  if (!data) {
    return (
      <View style={styles.center}>
        {error ? (
          <EmptyState icon={Music} title="Não deu para abrir" message={error.message} action="Tentar de novo" onAction={refresh} />
        ) : (
          <ActivityIndicator color={palette.textMuted} size="large" />
        )}
      </View>
    );
  }

  const save = async () => {
    if (data.saved_id) {
      navigation.navigate('Playlist', {id: data.saved_id, name: data.name});
      return;
    }
    setSaving(true);
    try {
      const saved = await withNameConflict(choice => api.importPlaylist(data.url, choice));
      if (saved) {
        setResource(key, {...data, saved_id: saved.id});
        invalidate('home', 'playlists', 'library:');
        toast(`“${saved.name}” salva na biblioteca`, 'success');
      }
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const downloadToServer = async () => {
    try {
      const {queued} = await api.catalogPlaylistDownload(id);
      nudgeLive();
      toast(queued ? `${plural(queued, 'música entrou', 'músicas entraram')} na fila do servidor` : 'Tudo já está salvo', 'success');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  return (
    <Collection
      source={{type: 'search', id: `ytm:${id}`, name: data.name ?? name ?? 'Playlist'}}
      title={data.name ?? name ?? 'Playlist'}
      color={data.color}
      renderCover={size => <Artwork uri={data.image ?? image} size={size} radius={10} color={data.color} />}
      tracks={data.tracks}
      refreshing={refreshing}
      onRefresh={refresh}
      meta={
        <T variant="caption" color="muted">
          {data.owner ? `${data.owner} · ` : ''}
          {plural(data.track_count, 'música', 'músicas')} · {formatTotal(data.duration_ms)}
        </T>
      }
      actions={
        <>
          <Button
            title={data.saved_id ? 'Na biblioteca' : 'Salvar'}
            icon={data.saved_id ? Check : Plus}
            variant={data.saved_id ? 'secondary' : 'ghost'}
            compact
            loading={saving}
            onPress={save}
            style={styles.save}
          />
          <ServerButton tracks={data.tracks} onPress={downloadToServer} />
        </>
      }
    />
  );
}

const isCached = (status: TrackStatus) => status === 'cached';
const isAvailable = (status: TrackStatus) => status !== 'unavailable';

/** ☁ baixar no servidor: verde quando todas as músicas que dá para salvar já estão lá. */
function ServerButton({tracks, onPress}: {tracks: Track[]; onPress: () => void}) {
  const accent = useAccent();
  const cached = useFilteredIds(tracks, isCached);
  const available = useFilteredIds(tracks, isAvailable);
  const complete = available !== '' && cached === available;
  return (
    <IconButton
      icon={CloudDownload}
      color={complete ? accent.color : palette.textMuted}
      onPress={onPress}
      label={complete ? 'Tudo salvo no servidor' : 'Baixar no servidor'}
    />
  );
}

const styles = StyleSheet.create({
  center: {flex: 1, backgroundColor: palette.bg, alignItems: 'center', justifyContent: 'center'},
  save: {marginLeft: 8, marginRight: 4},
});
