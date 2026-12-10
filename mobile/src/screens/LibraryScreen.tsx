import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {CloudDownload, LibraryBig, MicVocal, Music, Plus, Trash2, UserRound} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {useActiveTrack, useIsPlaying} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {FollowedArtist, Playlist, Track} from '../api/types';
import {Artwork} from '../components/Artwork';
import {EmptyState} from '../components/Common';
import {confirmRemovePlaylist, freedMessage} from '../components/confirm';
import {IconButton} from '../components/IconButton';
import {LastPlayedCover, LikedCover, PlaylistRow} from '../components/PlaylistViews';
import {PressableScale} from '../components/PressableScale';
import {Sheet, SheetItem} from '../components/Sheet';
import {useBottomSpace} from '../components/TabBar';
import {TrackRow} from '../components/TrackRow';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {playTracks, type PlaySource} from '../player';
import {nudgeLive, seedPlaylists, seedTracks} from '../state/live';
import {useOfflineItems} from '../state/offline';
import {invalidate, useResource} from '../state/resources';
import {useAccent, useSettings} from '../state/settings';
import {addMenu, openTrackActions, toast} from '../state/ui';
import {palette, radius} from '../theme';
import {rgba} from '../utils/color';

type Props = NativeStackScreenProps<TabStackParamList, 'Library'>;
type Filter = 'playlists' | 'artists' | 'songs' | 'phone';

const FILTERS: {key: Filter; label: string}[] = [
  {key: 'playlists', label: 'Playlists'},
  {key: 'artists', label: 'Artistas'},
  {key: 'songs', label: 'Músicas'},
  {key: 'phone', label: 'No celular'},
];


export function LibraryScreen({navigation}: Props) {
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const {user} = useSettings();
  const [filter, setFilter] = useState<Filter>('playlists');

  return (
    <View style={[styles.screen, {paddingTop: insets.top + 10}]}>
      <View style={styles.header}>
        <View style={[styles.avatar, {backgroundColor: accent.color}]}>
          <T variant="subtitle" color={accent.ink}>
            {(user || 'E')[0].toUpperCase()}
          </T>
        </View>
        <T variant="display" style={styles.flex}>
          Sua biblioteca
        </T>
        <IconButton
          icon={Plus}
          size={26}
          onPress={() => addMenu.set(true)}
          label="Adicionar playlist"
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipsScroll}
        contentContainerStyle={styles.chips}>
        {FILTERS.map(f => (
          <PressableScale
            key={f.key}
            onPress={() => setFilter(f.key)}
            style={[styles.chip, filter === f.key ? {backgroundColor: accent.color, borderColor: accent.color} : null]}>
            <T variant="label" color={filter === f.key ? accent.ink : 'text'}>
              {f.label}
            </T>
          </PressableScale>
        ))}
      </ScrollView>
      {filter === 'playlists' ? (
        <PlaylistsList
          onOpen={p => navigation.navigate('Playlist', {id: p.id, name: p.name, color: p.color, image: p.image})}
          onLiked={() => navigation.navigate('Liked')}
          onLastPlayed={() => navigation.navigate('LastPlayed')}
        />
      ) : filter === 'artists' ? (
        <ArtistsList
          onOpen={a => navigation.navigate('Artist', {id: a.id, name: a.name, image: a.image})}
        />
      ) : (
        <SongsList filter={filter} />
      )}
    </View>
  );
}

function PlaylistsList({
  onOpen,
  onLiked,
  onLastPlayed,
}: {
  onOpen: (p: Playlist) => void;
  onLiked: () => void;
  onLastPlayed: () => void;
}) {
  const accent = useAccent();
  const bottomSpace = useBottomSpace();
  const {isAdmin} = useSettings();
  const {data, refreshing, refresh} = useResource<Playlist[]>('playlists', api.playlists);
  const [selected, setSelected] = useState<Playlist | null>(null);

  useEffect(() => {
    if (data) {
      seedPlaylists(data);
    }
  }, [data]);

  const saveAll = async (playlist: Playlist) => {
    setSelected(null);
    try {
      const {queued} = await api.downloadPlaylist(playlist.id);
      nudgeLive();
      toast(queued ? `${queued} músicas na fila do servidor` : 'Tudo já está salvo', 'success');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const remove = (playlist: Playlist) => {
    setSelected(null);
    confirmRemovePlaylist(playlist.name, async audio => {
      try {
        toast(freedMessage('Playlist removida', await api.deletePlaylist(playlist.id, audio)), 'success');
        invalidate('home', 'playlists', 'library:');
      } catch (err: any) {
        toast(err.message, 'error');
      }
    }, isAdmin);
  };

  return (
    <>
      <FlatList
        data={data ?? []}
        keyExtractor={p => p.id}
        contentContainerStyle={{paddingBottom: bottomSpace}}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={accent.color}
            colors={[accent.ink]}
            progressBackgroundColor={accent.color}
          />
        }
        ListHeaderComponent={
          <>
            <PressableScale style={styles.likedRow} scaleTo={0.98} onPress={onLastPlayed}>
              <LastPlayedCover size={60} />
              <View style={styles.flex}>
                <T variant="bodyStrong">Últimas tocadas</T>
                <T variant="caption" color="muted">
                  Fora das playlists · as 20 mais recentes
                </T>
              </View>
            </PressableScale>
            <PressableScale style={styles.likedRow} scaleTo={0.98} onPress={onLiked}>
              <LikedCover size={60} />
              <View style={styles.flex}>
                <T variant="bodyStrong">Músicas curtidas</T>
                <T variant="caption" color="muted">
                  Playlist
                </T>
              </View>
            </PressableScale>
          </>
        }
        ListEmptyComponent={
          data ? (
            <EmptyState
              icon={LibraryBig}
              title="Nenhuma playlist"
              message="Adicione uma playlist pública do Spotify."
              action="Adicionar playlist"
              onAction={() => addMenu.set(true)}
            />
          ) : null
        }
        renderItem={({item}) => (
          <PlaylistRow playlist={item} onPress={() => onOpen(item)} onLongPress={() => setSelected(item)} />
        )}
      />
      <Sheet visible={!!selected} onClose={() => setSelected(null)}>
        {selected ? (
          <View>
            <T variant="subtitle" style={styles.sheetTitle} numberOfLines={1}>
              {selected.name}
            </T>
            <SheetItem icon={CloudDownload} label="Salvar tudo no servidor" onPress={() => saveAll(selected)} />
            <SheetItem icon={Trash2} label="Apagar playlist" color={palette.danger} onPress={() => remove(selected)} />
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

/** Artistas seguidos (botão Seguir na página do artista), do mais recente ao mais antigo. */
function ArtistsList({onOpen}: {onOpen: (a: FollowedArtist) => void}) {
  const accent = useAccent();
  const bottomSpace = useBottomSpace();
  const {data, refreshing, refresh} = useResource<FollowedArtist[]>('artists', () =>
    // servidor antigo, sem a rota: lista vazia
    api.followedArtists().catch(err => (err?.status === 404 ? [] : Promise.reject(err))),
  );
  return (
    <FlatList
      data={data ?? []}
      keyExtractor={a => a.id}
      contentContainerStyle={{paddingBottom: bottomSpace}}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={accent.color}
          colors={[accent.ink]}
          progressBackgroundColor={accent.color}
        />
      }
      ListEmptyComponent={
        data ? (
          <EmptyState icon={MicVocal} title="Nenhum artista" message="Abra um artista e toque em Seguir: ele fica aqui." />
        ) : null
      }
      renderItem={({item}) => (
        <PressableScale style={styles.likedRow} scaleTo={0.98} onPress={() => onOpen(item)}>
          <Artwork uri={item.image_small ?? item.image} size={60} radius={30} placeholder={UserRound} />
          <View style={styles.flex}>
            <T variant="bodyStrong" numberOfLines={1}>
              {item.name}
            </T>
            <T variant="caption" color="muted">
              Artista
            </T>
          </View>
        </PressableScale>
      )}
    />
  );
}

/** Todas as músicas da biblioteca (playlists + curtidas), salvas no servidor ou não. */
function SongsList({filter}: {filter: Exclude<Filter, 'playlists' | 'artists'>}) {
  const accent = useAccent();
  const bottomSpace = useBottomSpace();
  const {data, refreshing, refresh} = useResource<Track[]>('library:tracks', api.libraryTracks);
  const active = useActiveTrack();
  const {playing} = useIsPlaying();
  const all = useMemo(() => data ?? [], [data]);
  const offline = useOfflineItems();

  useEffect(() => {
    seedTracks(all);
  }, [all]);

  // "No celular" vem do próprio aparelho: funciona sem internet
  const items = useMemo(() => {
    if (filter === 'songs') {
      return all;
    }
    return Object.values(offline)
      .sort((a, b) => b.downloadedAt - a.downloadedAt)
      .map(item => item.track);
  }, [all, filter, offline]);

  const source = useMemo<PlaySource>(
    () => ({type: 'library', name: FILTERS.find(f => f.key === filter)?.label ?? 'Sua biblioteca'}),
    [filter],
  );
  const onPress = useCallback((track: Track) => playTracks(items, items.indexOf(track), source), [items, source]);
  const onMore = useCallback((track: Track) => openTrackActions(track, source), [source]);

  return (
    <FlatList
      data={items}
      keyExtractor={t => t.id}
      contentContainerStyle={{paddingBottom: bottomSpace}}
      initialNumToRender={14}
      windowSize={9}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={accent.color}
          colors={[accent.ink]}
          progressBackgroundColor={accent.color}
        />
      }
      ListHeaderComponent={
        data ? (
          <T variant="caption" color="muted" style={styles.count}>
            {items.length} músicas
          </T>
        ) : null
      }
      ListEmptyComponent={
        data ? (
          <EmptyState
            icon={Music}
            title="Nada por aqui"
            message={filter === 'phone' ? 'Nenhuma música baixada no celular.' : 'Nenhuma música ainda.'}
          />
        ) : null
      }
      renderItem={({item}) => (
        <TrackRow
          track={item}
          active={active?.id === item.id}
          playing={playing}
          onPress={onPress}
          onMore={onMore}
          source={source}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, marginBottom: 14},
  avatar: {width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center'},
  chipsScroll: {flexGrow: 0, marginBottom: 12},
  chips: {flexDirection: 'row', gap: 8, paddingHorizontal: 16},
  chip: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: rgba('#ffffff', 0.04),
    justifyContent: 'center',
  },
  likedRow: {flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 16, paddingVertical: 7},
  sheetTitle: {paddingHorizontal: 22, paddingBottom: 8},
  count: {paddingHorizontal: 16, paddingBottom: 6},
});
