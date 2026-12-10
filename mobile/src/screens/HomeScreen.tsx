import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {Plus, Settings} from 'lucide-react-native';
import React, {useEffect} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {Home, Track} from '../api/types';
import {Artwork} from '../components/Artwork';
import {Button} from '../components/Button';
import {Logo} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {
  LastPlayedCover,
  LikedCover,
  PlaylistCard,
  PlaylistTile,
} from '../components/PlaylistViews';
import {PlaylistCover} from '../components/PlaylistCover';
import {UpdateBanner} from '../components/UpdateBanner';
import {PressableScale} from '../components/PressableScale';
import {PhoneBadge} from '../components/TrackState';
import {useBottomSpace} from '../components/TabBar';
import {T} from '../components/T';
import {navigationRef, type TabStackParamList} from '../navigation/types';
import {playTracks} from '../player';
import {seedPlaylists, seedTracks} from '../state/live';
import {useResource} from '../state/resources';
import {useAccent, useSettings} from '../state/settings';
import {addMenu} from '../state/ui';
import {palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {capitalize, greeting} from '../utils/format';

type Props = NativeStackScreenProps<TabStackParamList, 'Home'>;

export function HomeScreen({navigation}: Props) {
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const bottomSpace = useBottomSpace();
  const {user} = useSettings();
  const {data, refreshing, refresh} = useResource<Home>('home', api.home);

  useEffect(() => {
    if (data) {
      seedTracks(data.recent_tracks);
      seedPlaylists(data.playlists);
    }
  }, [data]);

  const openPlaylist = (p: {
    id: string;
    name: string;
    color: string | null;
    image: string | null;
  }) =>
    navigation.navigate('Playlist', {
      id: p.id,
      name: p.name,
      color: p.color,
      image: p.image,
    });

  // atalhos: tocadas recentemente primeiro, depois o resto da biblioteca
  const shortcuts = data
    ? [
        ...data.recent_playlists,
        ...data.playlists.filter(
          p => !data.recent_playlists.some(r => r.id === p.id),
        ),
      ].slice(0, 4)
    : [];
  const name = capitalize(data?.user ?? user);

  return (
    <View style={styles.screen}>
      <LinearGradient
        colors={[
          rgba(accent.color, 0.22),
          rgba(accent.color, 0.04),
          'rgba(0,0,0,0)',
        ]}
        style={styles.glow}
        pointerEvents="none"
      />
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 10,
          paddingBottom: bottomSpace,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={accent.color}
            colors={[accent.ink]}
            progressBackgroundColor={accent.color}
            progressViewOffset={insets.top}
          />
        }>
        <View style={styles.header}>
          <Logo size={40} glow={false} />
          <View style={styles.flex}>
            <T variant="caption" color="muted">
              {greeting()}
              {name ? ',' : ''}
            </T>
            <T variant="title" numberOfLines={1}>
              {name || 'Escutify'}
            </T>
          </View>
          <IconButton
            icon={Plus}
            onPress={() => addMenu.set(true)}
            label="Adicionar playlist"
          />
          <IconButton
            icon={Settings}
            onPress={() => navigationRef.navigate('Settings')}
            label="Ajustes"
          />
        </View>

        <UpdateBanner style={styles.update} />

        {data && data.playlists.length === 0 ? (
          <Welcome onAdd={() => addMenu.set(true)} />
        ) : null}

        {data && data.playlists.length > 0 ? (
          <View style={styles.grid}>
            {[{id: 'last'} as const, {id: 'liked'} as const, ...shortcuts]
              .reduce<React.ReactNode[][]>((rows, item, index) => {
                const tile =
                  'name' in item ? (
                    <PlaylistTile
                      key={item.id}
                      title={item.name}
                      cover={<PlaylistCover playlist={item} size={56} radius={0} />}
                      onPress={() => openPlaylist(item)}
                    />
                  ) : item.id === 'liked' ? (
                    <PlaylistTile
                      key="liked"
                      title="Músicas curtidas"
                      cover={<LikedCover size={56} radius={0} />}
                      onPress={() => navigation.navigate('Liked')}
                    />
                  ) : (
                    <PlaylistTile
                      key="last"
                      title="Últimas tocadas"
                      cover={<LastPlayedCover size={56} radius={0} />}
                      onPress={() => navigation.navigate('LastPlayed')}
                    />
                  );
                if (index % 2 === 0) {
                  rows.push([tile]);
                } else {
                  rows[rows.length - 1].push(tile);
                }
                return rows;
              }, [])
              .map((row, i) => (
                <View key={i} style={styles.gridRow}>
                  {row}
                  {row.length === 1 ? <View style={styles.flex} /> : null}
                </View>
              ))}
          </View>
        ) : null}

        {data && data.recent_tracks.length > 0 ? (
          <Section title="Tocadas recentemente">
            {data.recent_tracks.map((track, index) => (
              <TrackCard
                key={track.id}
                track={track}
                onPress={() =>
                  playTracks(data.recent_tracks, index, {
                    type: 'recent',
                    name: 'Tocadas recentemente',
                  })
                }
              />
            ))}
          </Section>
        ) : null}

        {data && data.playlists.length > 0 ? (
          <Section title="Suas playlists">
            {data.playlists.map(playlist => (
              <PlaylistCard
                key={playlist.id}
                playlist={playlist}
                onPress={() => openPlaylist(playlist)}
              />
            ))}
          </Section>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <T variant="title" style={styles.sectionTitle}>
        {title}
      </T>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sectionRow}>
        {children}
      </ScrollView>
    </View>
  );
}

function TrackCard({track, onPress}: {track: Track; onPress: () => void}) {
  return (
    <PressableScale style={styles.trackCard} onPress={onPress}>
      <Artwork
        uri={track.image}
        size={132}
        radius={radius.md}
        color={track.color}
      />
      <T variant="label" numberOfLines={1} style={styles.cardTitle}>
        {track.title}
      </T>
      <View style={styles.cardSub}>
        <PhoneBadge trackId={track.id} size={12} />
        <T
          variant="caption"
          color="muted"
          numberOfLines={1}
          style={styles.flex}>
          {track.artist}
        </T>
      </View>
    </PressableScale>
  );
}

function Welcome({onAdd}: {onAdd: () => void}) {
  const accent = useAccent();
  return (
    <LinearGradient
      colors={[rgba(accent.color, 0.18), palette.surface]}
      start={{x: 0, y: 0}}
      end={{x: 1, y: 1}}
      style={styles.welcome}>
      <Logo size={120} />
      <T variant="display" align="center">
        Sua música, do seu servidor
      </T>
      <Button
        title="Adicionar playlist"
        icon={Plus}
        onPress={onAdd}
        style={styles.welcomeButton}
      />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  update: {marginHorizontal: 16, marginBottom: 16},
  screen: {flex: 1, backgroundColor: palette.bg},
  glow: {position: 'absolute', top: 0, left: 0, right: 0, height: 320},
  flex: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 18,
  },
  grid: {paddingHorizontal: 16, gap: 8},
  gridRow: {flexDirection: 'row', gap: 8},
  section: {marginTop: 30},
  sectionTitle: {paddingHorizontal: 16, marginBottom: 12},
  sectionRow: {paddingHorizontal: 16, gap: 14},
  trackCard: {width: 132},
  cardTitle: {marginTop: 9, marginBottom: 3},
  cardSub: {flexDirection: 'row', alignItems: 'center', gap: 5},
  welcome: {
    marginHorizontal: 16,
    borderRadius: radius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: palette.border,
  },
  welcomeButton: {marginTop: 8, alignSelf: 'stretch'},
});
