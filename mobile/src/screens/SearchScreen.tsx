import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {Globe, Search, UserRound, X} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, TextInput, View, useWindowDimensions} from 'react-native';
import {useActiveTrack, useIsPlaying} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {ArtistSummary, CatalogPlaylist, Playlist, SearchResult, Track} from '../api/types';
import {Artwork} from '../components/Artwork';
import {IconButton} from '../components/IconButton';
import {PlaylistCover} from '../components/PlaylistCover';
import {PlaylistRow} from '../components/PlaylistViews';
import {PressableScale} from '../components/PressableScale';
import {useBottomSpace} from '../components/TabBar';
import {TrackRow} from '../components/TrackRow';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {playTracks, type PlaySource} from '../player';
import {artistSupport, checkArtistSupport, isMissingRoute, useArtistSupport} from '../state/artists';
import {seedTracks} from '../state/live';
import {useResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {openTrackActions} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {mix, rgba} from '../utils/color';
import {plural} from '../utils/format';

type Props = NativeStackScreenProps<TabStackParamList, 'Search'>;
type Tab = 'songs' | 'playlists' | 'artists';

const TAB_LABELS: Record<Tab, string> = {songs: 'Músicas', playlists: 'Playlists', artists: 'Artistas'};
const PLACEHOLDERS: Record<Tab, string> = {
  songs: 'O que você quer ouvir?',
  playlists: 'Buscar playlists',
  artists: 'Buscar artistas',
};

type Row =
  | {type: 'header'; key: string; title: string; icon?: 'globe'; loading?: boolean}
  | {type: 'playlist'; key: string; playlist: Playlist}
  | {type: 'catalog-playlist'; key: string; playlist: CatalogPlaylist}
  | {type: 'artist'; key: string; artist: ArtistSummary}
  | {type: 'track'; key: string; track: Track; group: 'library' | 'catalog'}
  | {type: 'note'; key: string; text: string};

// a biblioteca é local (barato); o catálogo é o YouTube: espera parar de digitar
const LIBRARY_DELAY = 200;
const CATALOG_DELAY = 700;

export function SearchScreen({navigation}: Props) {
  const insets = useSafeAreaInsets();
  const bottomSpace = useBottomSpace();
  const accent = useAccent();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('songs');
  const [library, setLibrary] = useState<SearchResult | null>(null);
  const [catalog, setCatalog] = useState<Track[] | null>(null);
  const [catalogPlaylists, setCatalogPlaylists] = useState<CatalogPlaylist[] | null>(null);
  const [catalogArtists, setCatalogArtists] = useState<ArtistSummary[] | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const latest = useRef('');
  const active = useActiveTrack();
  const {playing} = useIsPlaying();
  const {data: playlists} = useResource<Playlist[]>('playlists', api.playlists);
  // servidor antigo (sem artistas): a aba some
  const artistsOn = useArtistSupport() !== false;
  const tabs: Tab[] = artistsOn ? ['songs', 'playlists', 'artists'] : ['songs', 'playlists'];
  const q = query.trim();

  useEffect(checkArtistSupport, []);
  useEffect(() => {
    if (!artistsOn && tab === 'artists') {
      setTab('songs');
    }
  }, [artistsOn, tab]);

  // busca no YouTube Music só da aba aberta (cada busca conta para o limite do YouTube)
  const searchCatalog = useCallback(async (text: string, which: Tab) => {
    if (text.length < 2) {
      return;
    }
    const stamp = `${which}:${text}`;
    latest.current = stamp;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      if (which === 'songs') {
        const found = await api.catalog(text);
        if (latest.current === stamp) {
          seedTracks(found);
          setCatalog(found);
        }
      } else if (which === 'playlists') {
        const found = await api.catalogPlaylists(text);
        if (latest.current === stamp) {
          setCatalogPlaylists(found);
        }
      } else {
        const found = await api.catalogArtists(text);
        if (latest.current === stamp) {
          artistSupport.set(true);
          setCatalogArtists(found);
        }
      }
    } catch (err: any) {
      if (which === 'artists' && isMissingRoute(err)) {
        artistSupport.set(false);
      }
      if (latest.current === stamp) {
        setCatalogError(err.message);
      }
    } finally {
      if (latest.current === stamp) {
        setCatalogLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setCatalog(null);
    setCatalogPlaylists(null);
    setCatalogArtists(null);
    setCatalogError(null);
    if (!q) {
      latest.current = '';
      setLibrary(null);
      setCatalogLoading(false);
      return;
    }
    const libraryTimer = setTimeout(async () => {
      try {
        const found = await api.search(q);
        seedTracks(found.tracks);
        setLibrary(found);
      } catch {
        // mantém o último resultado
      }
    }, LIBRARY_DELAY);
    const catalogTimer = setTimeout(() => searchCatalog(q, tab), CATALOG_DELAY);
    return () => {
      clearTimeout(libraryTimer);
      clearTimeout(catalogTimer);
    };
  }, [q, tab, searchCatalog]);

  const librarySource = useMemo<PlaySource>(() => ({type: 'search', name: `Sua biblioteca: ${q}`}), [q]);
  const catalogSource = useMemo<PlaySource>(() => ({type: 'search', name: `YouTube Music: ${q}`}), [q]);

  const onPressLibrary = useCallback(
    (track: Track) => library && playTracks(library.tracks, library.tracks.indexOf(track), librarySource),
    [library, librarySource],
  );
  const onPressCatalog = useCallback(
    (track: Track) => catalog && playTracks(catalog, catalog.indexOf(track), catalogSource),
    [catalog, catalogSource],
  );
  const onMoreLibrary = useCallback((track: Track) => openTrackActions(track, librarySource), [librarySource]);
  const onMoreCatalog = useCallback((track: Track) => openTrackActions(track, catalogSource), [catalogSource]);
  const openPlaylist = (p: Playlist) =>
    navigation.navigate('Playlist', {id: p.id, name: p.name, color: p.color, image: p.image});

  const rows = useMemo<Row[]>(() => {
    if (!q) {
      return [];
    }
    const out: Row[] = [];
    const catalogNotes = (empty: boolean, emptyText = `Nada encontrado para “${q}”.`) => {
      if (catalogError) {
        out.push({type: 'note', key: 'n-err', text: catalogError});
      } else if (empty && !catalogLoading) {
        out.push({type: 'note', key: 'n-empty', text: emptyText});
      } else if (q.length < 2 && !catalogLoading) {
        out.push({type: 'note', key: 'n-short', text: 'Digite pelo menos 2 letras.'});
      }
    };
    if (tab === 'songs') {
      const libTracks = library?.tracks ?? [];
      if (libTracks.length) {
        out.push({type: 'header', key: 'h-lib', title: 'Na sua biblioteca'});
        libTracks.forEach(t => out.push({type: 'track', key: `l-${t.id}`, track: t, group: 'library'}));
      }
      out.push({type: 'header', key: 'h-cat', title: 'No YouTube Music', icon: 'globe', loading: catalogLoading});
      catalogNotes(!!catalog && catalog.length === 0);
      (catalog ?? []).forEach(t => out.push({type: 'track', key: `c-${t.id}`, track: t, group: 'catalog'}));
    } else if (tab === 'artists') {
      // artista só existe no catálogo (a biblioteca não tem)
      out.push({type: 'header', key: 'h-cat', title: 'No YouTube Music', icon: 'globe', loading: catalogLoading});
      catalogNotes(!!catalogArtists && catalogArtists.length === 0, 'Nenhum artista encontrado');
      (catalogArtists ?? []).forEach(a => out.push({type: 'artist', key: `a-${a.id}`, artist: a}));
    } else {
      const libPlaylists = library?.playlists ?? [];
      if (libPlaylists.length) {
        out.push({type: 'header', key: 'h-lib', title: 'Na sua biblioteca'});
        libPlaylists.forEach(p => out.push({type: 'playlist', key: `p-${p.id}`, playlist: p}));
      }
      out.push({type: 'header', key: 'h-cat', title: 'No YouTube Music', icon: 'globe', loading: catalogLoading});
      catalogNotes(!!catalogPlaylists && catalogPlaylists.length === 0);
      (catalogPlaylists ?? []).forEach(p => out.push({type: 'catalog-playlist', key: `cp-${p.id}`, playlist: p}));
    }
    return out;
  }, [q, tab, library, catalog, catalogPlaylists, catalogArtists, catalogLoading, catalogError]);

  const renderRow = ({item}: {item: Row}) => {
    switch (item.type) {
      case 'header':
        return (
          <View style={styles.header}>
            {item.icon ? <Globe size={16} color={palette.textMuted} /> : null}
            <T variant="overline" color="muted" style={styles.flex}>
              {item.title}
            </T>
            {item.loading ? <ActivityIndicator size="small" color={accent.color} /> : null}
          </View>
        );
      case 'playlist':
        return <PlaylistRow playlist={item.playlist} onPress={() => openPlaylist(item.playlist)} />;
      case 'catalog-playlist':
        return (
          <CatalogPlaylistRow
            playlist={item.playlist}
            onPress={() =>
              navigation.navigate('CatalogPlaylist', {
                id: item.playlist.id,
                name: item.playlist.name,
                image: item.playlist.image,
              })
            }
          />
        );
      case 'artist':
        return (
          <ArtistRow
            artist={item.artist}
            onPress={() =>
              navigation.navigate('Artist', {id: item.artist.id, name: item.artist.name, image: item.artist.image})
            }
          />
        );
      case 'note':
        return (
          <T variant="body" color="muted" style={styles.note}>
            {item.text}
          </T>
        );
      case 'track':
        return (
          <TrackRow
            track={item.track}
            active={active?.id === item.track.id}
            playing={playing}
            onPress={item.group === 'library' ? onPressLibrary : onPressCatalog}
            onMore={item.group === 'library' ? onMoreLibrary : onMoreCatalog}
            source={item.group === 'library' ? librarySource : catalogSource}
          />
        );
    }
  };

  return (
    <View style={[styles.screen, {paddingTop: insets.top + 12}]}>
      <T variant="display" style={styles.title}>
        Buscar
      </T>
      <View style={styles.inputWrap}>
        <Search size={20} color={palette.bg} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={PLACEHOLDERS[tab]}
          placeholderTextColor="#55605A"
          style={styles.input}
          selectionColor={accent.deep}
          returnKeyType="search"
          onSubmitEditing={() => searchCatalog(q, tab)}
          autoCorrect={false}
        />
        {query ? <IconButton icon={X} size={18} color={palette.bg} onPress={() => setQuery('')} /> : null}
      </View>
      <View style={styles.tabs}>
        {tabs.map(key => (
          <PressableScale
            key={key}
            onPress={() => setTab(key)}
            style={[styles.tab, tab === key ? {backgroundColor: accent.color, borderColor: accent.color} : null]}>
            <T variant="label" color={tab === key ? accent.ink : 'text'}>
              {TAB_LABELS[key]}
            </T>
          </PressableScale>
        ))}
      </View>

      {q ? (
        <FlatList
          // listas diferentes (1 x 2 colunas): key distinta força montar uma nova
          key="results"
          data={rows}
          keyExtractor={row => row.key}
          renderItem={renderRow}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{paddingBottom: bottomSpace}}
        />
      ) : (
        <FlatList
          key="browse"
          data={playlists ?? []}
          keyExtractor={p => p.id}
          numColumns={2}
          contentContainerStyle={[styles.browse, {paddingBottom: bottomSpace}]}
          columnWrapperStyle={styles.browseRow}
          ListHeaderComponent={
            playlists?.length ? (
              <T variant="subtitle" style={styles.browseTitle}>
                Suas playlists
              </T>
            ) : null
          }
          renderItem={({item}) => <BrowseTile playlist={item} onPress={() => openPlaylist(item)} />}
        />
      )}
    </View>
  );
}

/** Playlist do YouTube Music nos resultados (abre sem salvar). */
function CatalogPlaylistRow({playlist, onPress}: {playlist: CatalogPlaylist; onPress: () => void}) {
  return (
    <PressableScale style={styles.catalogRow} scaleTo={0.98} onPress={onPress}>
      <Artwork uri={playlist.image_small ?? playlist.image} size={60} radius={radius.sm} />
      <View style={styles.flex}>
        <T variant="bodyStrong" numberOfLines={1}>
          {playlist.name}
        </T>
        <T variant="caption" color="muted" numberOfLines={1}>
          Playlist{playlist.owner ? ` · ${playlist.owner}` : ''}
          {playlist.count ? ` · ${plural(playlist.count, 'música', 'músicas')}` : ''}
        </T>
      </View>
    </PressableScale>
  );
}

/** Artista do YouTube Music nos resultados: foto redonda (capas são quadradas). */
function ArtistRow({artist, onPress}: {artist: ArtistSummary; onPress: () => void}) {
  return (
    <PressableScale style={styles.catalogRow} scaleTo={0.98} onPress={onPress}>
      <Artwork uri={artist.image_small ?? artist.image} size={60} radius={30} placeholder={UserRound} />
      <View style={styles.flex}>
        <T variant="bodyStrong" numberOfLines={1}>
          {artist.name}
        </T>
        <T variant="caption" color="muted" numberOfLines={1}>
          Artista{artist.subscribers ? ` · ${artist.subscribers} inscritos` : ''}
        </T>
      </View>
    </PressableScale>
  );
}

/** Bloco colorido com a capa inclinada no canto (estilo "Navegar"). */
function BrowseTile({playlist, onPress}: {playlist: Playlist; onPress: () => void}) {
  const {width} = useWindowDimensions();
  const tileWidth = (width - 32 - 12) / 2;
  const base = playlist.color ?? '#2b3a32';
  return (
    <PressableScale onPress={onPress} style={[styles.tile, {width: tileWidth, backgroundColor: mix(base, '#ffffff', 0.08)}]}>
      <T variant="subtitle" numberOfLines={2} style={styles.tileText}>
        {playlist.name}
      </T>
      <View style={styles.tileArt}>
        <PlaylistCover playlist={playlist} size={70} radius={radius.sm} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1, gap: 3},
  title: {paddingHorizontal: 16, marginBottom: 14},
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 10,
    paddingLeft: 14,
    paddingRight: 4,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: palette.text,
    gap: 10,
  },
  input: {flex: 1, fontFamily: fonts.medium, fontSize: 15, color: palette.bg, paddingVertical: 0},
  tabs: {flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 6},
  tab: {
    height: 34,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: rgba('#ffffff', 0.04),
    justifyContent: 'center',
  },
  header: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 8},
  note: {paddingHorizontal: 16, paddingVertical: 8},
  catalogRow: {flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 16, paddingVertical: 7},
  browse: {paddingHorizontal: 16},
  browseRow: {gap: 12, marginBottom: 12},
  browseTitle: {marginBottom: 12, marginTop: 8},
  tile: {height: 100, borderRadius: radius.md, overflow: 'hidden', padding: 12},
  tileText: {width: '72%'},
  tileArt: {position: 'absolute', right: -14, bottom: -6, transform: [{rotate: '22deg'}], elevation: 6},
});
