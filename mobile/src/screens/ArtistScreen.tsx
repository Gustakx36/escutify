import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {ExternalLink, MicVocal, UserRound} from 'lucide-react-native';
import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Linking, ScrollView, StyleSheet, View} from 'react-native';

import {api, type ApiError} from '../api/client';
import type {ArtistDetail, ArtistRelease, ArtistSummary} from '../api/types';
import {Artwork} from '../components/Artwork';
import {Button} from '../components/Button';
import {Collection} from '../components/Collection';
import {EmptyState, TopBar} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {PressableScale} from '../components/PressableScale';
import {ExplicitTag} from '../components/TrackRow';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {isMissingRoute, resolveKey} from '../state/artists';
import {seedTracks} from '../state/live';
import {invalidate, setResource, useResource} from '../state/resources';
import {toast} from '../state/ui';
import {palette, radius} from '../theme';
import {capitalize} from '../utils/format';

type Navigation = NativeStackNavigationProp<TabStackParamList>;

/**
 * Página do artista (YouTube Music): populares, álbuns, singles, relacionados e
 * "Sobre". Cada abertura consulta o YouTube, então a página fica guardada na
 * memória durante a sessão e nada é pré-carregado.
 */
export function ArtistScreen() {
  const route = useRoute<RouteProp<TabStackParamList, 'Artist'>>();
  const {id, name, image} = route.params;
  return id ? <ArtistPage id={id} name={name} image={image} /> : <ResolveArtist name={name} />;
}

/** Faixa sem id de artista (ex.: importada do Spotify): acha o artista pelo nome. */
function ResolveArtist({name}: {name: string}) {
  const navigation = useNavigation<Navigation>();
  const {data, error, refresh} = useResource<ArtistSummary | null>(
    resolveKey(name),
    () =>
      api.resolveArtist(name).catch(err => {
        // 404: não achou (ou servidor antigo, sem a rota)
        if ((err as ApiError).status === 404) {
          return null;
        }
        throw err;
      }),
    {session: true},
  );

  useEffect(() => {
    if (data === null) {
      toast('Artista não encontrado');
      if (navigation.isFocused()) {
        navigation.goBack();
      }
    }
  }, [data, navigation]);

  if (data) {
    return <ArtistPage id={data.id} name={data.name} image={data.image} />;
  }
  return <Loading title={name} error={data === null ? undefined : error} onRetry={refresh} />;
}

function ArtistPage({id, name, image}: {id: string; name: string; image?: string | null}) {
  const navigation = useNavigation<Navigation>();
  const {data, error, refreshing, refresh} = useResource<ArtistDetail>(
    `artist:${id}`,
    () => api.catalogArtist(id),
    {session: true},
  );

  useEffect(() => {
    if (data) {
      seedTracks(data.top_tracks);
    }
  }, [data]);

  if (!data) {
    return <Loading title={name} error={error} onRetry={refresh} />;
  }

  const openRelease = (release: {id: string; name: string; image: string | null}) =>
    navigation.navigate('CatalogPlaylist', {id: release.id, name: release.name, image: release.image});
  const audience = data.monthly_listeners
    ? `${data.monthly_listeners} ouvintes mensais`
    : data.subscribers
    ? `${data.subscribers} inscritos`
    : null;

  return (
    <Collection
      source={{type: 'artist', id, name: data.name}}
      title={data.name}
      color={data.color}
      round
      renderCover={size => (
        <Artwork uri={data.image ?? image} size={size} radius={size / 2} color={data.color} placeholder={UserRound} />
      )}
      meta={
        audience ? (
          <T variant="caption" color="muted">
            {audience}
          </T>
        ) : null
      }
      actions={
        <>
          <FollowButton artist={data} />
          {data.url ? (
            <IconButton
              icon={ExternalLink}
              color={palette.textMuted}
              onPress={() => Linking.openURL(data.url)}
              label="Abrir no YouTube Music"
            />
          ) : null}
        </>
      }
      tracks={data.top_tracks}
      tracksTitle="Populares"
      numbered
      refreshing={refreshing}
      onRefresh={refresh}
      footer={
        <View>
          {data.songs_playlist_id ? (
            <Button
              title="Ver todas as músicas"
              variant="secondary"
              compact
              style={styles.allSongs}
              onPress={() => openRelease({id: data.songs_playlist_id!, name: data.name, image: data.image})}
            />
          ) : null}
          <Releases title="Álbuns" items={data.albums} onOpen={openRelease} />
          <Releases title="Singles" items={data.singles} onOpen={openRelease} />
          {data.related.length > 0 ? (
            <Shelf title="Fãs também curtem">
              {data.related.map(artist => (
                <ArtistCard
                  key={artist.id}
                  artist={artist}
                  onPress={() => navigation.navigate('Artist', {id: artist.id, name: artist.name, image: artist.image})}
                />
              ))}
            </Shelf>
          ) : null}
          {data.description ? <About text={data.description} /> : null}
        </View>
      }
    />
  );
}

/** Seguir / Seguindo: o artista fica fixo na aba Artistas da biblioteca. */
function FollowButton({artist}: {artist: ArtistDetail}) {
  const [busy, setBusy] = useState(false);
  const followed = !!artist.followed;
  const set = (value: boolean) => setResource<ArtistDetail>(`artist:${artist.id}`, {...artist, followed: value});
  const toggle = async () => {
    setBusy(true);
    set(!followed);
    try {
      await api.followArtist(artist.id, !followed);
      invalidate('artists');
      toast(followed ? 'Você deixou de seguir' : 'Seguindo: está na sua biblioteca', 'success');
    } catch (err: any) {
      set(followed);
      toast(isMissingRoute(err) ? 'Atualize o servidor para seguir artistas.' : err.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <PressableScale
      onPress={toggle}
      disabled={busy}
      style={[styles.follow, followed ? styles.followOn : null, busy ? styles.busy : null]}
      accessibilityLabel={followed ? 'Deixar de seguir' : 'Seguir artista'}>
      <T variant="label">{followed ? 'Seguindo' : 'Seguir'}</T>
    </PressableScale>
  );
}

function Loading({title, error, onRetry}: {title: string; error?: ApiError; onRetry: () => void}) {
  return (
    <View style={styles.screen}>
      <TopBar title={title} />
      <View style={styles.center}>
        {error ? (
          <EmptyState
            icon={MicVocal}
            title="Não deu para abrir"
            message={isMissingRoute(error) ? 'Este servidor ainda não tem páginas de artista.' : error.message}
            action="Tentar de novo"
            onAction={onRetry}
          />
        ) : (
          <ActivityIndicator color={palette.textMuted} size="large" />
        )}
      </View>
    </View>
  );
}

/** Carrossel com título (mesmo das seções do Início). */
function Shelf({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <View style={styles.section}>
      <T variant="title" style={styles.sectionTitle}>
        {title}
      </T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelfRow}>
        {children}
      </ScrollView>
    </View>
  );
}

const RELEASE_TYPES: Record<string, string> = {album: 'Álbum', single: 'Single', ep: 'EP'};

function Releases({
  title,
  items,
  onOpen,
}: {
  title: string;
  items: ArtistRelease[];
  onOpen: (release: ArtistRelease) => void;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <Shelf title={title}>
      {items.map(release => (
        <ReleaseCard key={release.id} release={release} onPress={() => onOpen(release)} />
      ))}
    </Shelf>
  );
}

const CARD = 148;

function ReleaseCard({release, onPress}: {release: ArtistRelease; onPress: () => void}) {
  const type = release.type ?? '';
  const kind = RELEASE_TYPES[type.toLowerCase()] ?? capitalize(type);
  return (
    <PressableScale style={styles.card} onPress={onPress}>
      <Artwork uri={release.image ?? release.image_small} size={CARD} radius={radius.md} />
      <T variant="label" numberOfLines={1} style={styles.cardTitle}>
        {release.name}
      </T>
      <View style={styles.cardSub}>
        {release.explicit ? <ExplicitTag /> : null}
        <T variant="caption" color="muted" numberOfLines={1} style={styles.flex}>
          {[release.year, kind].filter(Boolean).join(' · ')}
        </T>
      </View>
    </PressableScale>
  );
}

function ArtistCard({artist, onPress}: {artist: ArtistSummary; onPress: () => void}) {
  return (
    <PressableScale style={styles.card} onPress={onPress}>
      <Artwork uri={artist.image ?? artist.image_small} size={CARD} radius={CARD / 2} placeholder={UserRound} />
      <T variant="label" numberOfLines={1} align="center" style={styles.cardTitle}>
        {artist.name}
      </T>
      <T variant="caption" color="muted" numberOfLines={1} align="center">
        {artist.subscribers ? `${artist.subscribers} inscritos` : 'Artista'}
      </T>
    </PressableScale>
  );
}

// a partir daqui o texto passa de ~3 linhas: mostra "mais"
const ABOUT_SHORT = 160;

function About({text}: {text: string}) {
  const [open, setOpen] = useState(false);
  const long = text.length > ABOUT_SHORT;
  return (
    <View style={styles.section}>
      <T variant="title" style={styles.sectionTitle}>
        Sobre
      </T>
      <PressableScale style={styles.about} scaleTo={0.98} disabled={!long} onPress={() => setOpen(value => !value)}>
        <T variant="body" color="muted" numberOfLines={open ? undefined : 3}>
          {text}
        </T>
        {long ? <T variant="label">{open ? 'menos' : 'mais'}</T> : null}
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  // a fila de ações começa com marginLeft -8 (padding dos ícones): o botão compensa
  follow: {
    height: 32,
    paddingHorizontal: 16,
    marginLeft: 8,
    marginRight: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    justifyContent: 'center',
  },
  followOn: {borderColor: palette.textMuted},
  busy: {opacity: 0.6},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  flex: {flex: 1},
  allSongs: {alignSelf: 'flex-start', marginLeft: 16, marginTop: 12},
  section: {marginTop: 30},
  sectionTitle: {paddingHorizontal: 16, marginBottom: 12},
  shelfRow: {paddingHorizontal: 16, gap: 14},
  card: {width: CARD},
  cardTitle: {marginTop: 9, marginBottom: 2},
  cardSub: {flexDirection: 'row', alignItems: 'center', gap: 5},
  about: {
    marginHorizontal: 16,
    padding: 16,
    gap: 8,
    borderRadius: radius.lg,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
});
