import {
  ArrowDownToLine,
  ChevronLeft,
  CircleX,
  Disc3,
  ExternalLink,
  Heart,
  HeartOff,
  ListEnd,
  ListMinus,
  ListPlus,
  ListVideo,
  MicVocal,
  Radio,
  SmartphoneNfc,
  Trash2,
} from 'lucide-react-native';
import React, {useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import {api} from '../api/client';
import type {Playlist, PlaylistDetail, Track} from '../api/types';
import {navigationRef} from '../navigation/types';
import {addToQueue, playNext, type PlaySource} from '../player';
import {openArtist, openRadio, trackArtists, useArtistSupport} from '../state/artists';
import {seedTracks, setLiked, useLive} from '../state/live';
import {downloadToPhone, removeFromPhone, useOfflineState} from '../state/offline';
import {
  getResource,
  invalidate,
  setResource,
  useResource,
} from '../state/resources';
import {useAccent, useSettings} from '../state/settings';
import {useStore} from '../state/store';
import {toast, trackActions} from '../state/ui';
import {palette, radius} from '../theme';
import {ArtistChoices} from './ArtistChoices';
import {Artwork} from './Artwork';
import {IconButton} from './IconButton';
import {PressableScale} from './PressableScale';
import {Sheet, SheetItem} from './Sheet';
import {T} from './T';
import {PhoneBadge} from './TrackState';

export function TrackActionsSheet() {
  const current = useStore(trackActions, s => s);
  return (
    <Sheet visible={!!current} onClose={() => trackActions.set(null)}>
      {current ? (
        <Content
          key={current.track.id}
          track={current.track}
          source={current.source}
        />
      ) : null}
    </Sheet>
  );
}

function Content({track, source}: {track: Track; source: PlaySource}) {
  const [view, setView] = useState<'actions' | 'playlists' | 'artists'>(
    'actions',
  );
  const close = () => trackActions.set(null);
  if (view === 'playlists') {
    return (
      <PlaylistPicker
        track={track}
        onBack={() => setView('actions')}
        onDone={close}
      />
    );
  }
  if (view === 'artists') {
    return (
      <View>
        <View style={styles.pickerHeader}>
          <IconButton
            icon={ChevronLeft}
            size={24}
            onPress={() => setView('actions')}
            label="Voltar"
          />
          <T variant="subtitle">Ir para o artista</T>
        </View>
        <ArtistChoices
          artists={trackArtists(track)}
          onPick={artist => {
            close();
            openArtist(artist);
          }}
        />
      </View>
    );
  }
  return (
    <Actions
      track={track}
      source={source}
      onPick={() => setView('playlists')}
      onArtists={() => setView('artists')}
      close={close}
    />
  );
}

function Actions({
  track,
  source,
  onPick,
  onArtists,
  close,
}: {
  track: Track;
  source: PlaySource;
  onPick: () => void;
  onArtists: () => void;
  close: () => void;
}) {
  const accent = useAccent();
  // servidor antigo (sem página de artista): esconde
  const artistsOn = useArtistSupport() !== false;
  const artists = trackArtists(track);
  const {user, isAdmin} = useSettings();
  const live = useLive(track);
  // dentro de uma playlist sua (não na visão de admin de outra pessoa)
  const ownPlaylist =
    source.type === 'playlist' &&
    !!source.id &&
    !!getResource<Playlist[]>('playlists')?.some(p => p.id === source.id);

  const statusText = {
    cached: 'Salva no seu servidor',
    downloading: 'Salvando no servidor agora',
    ready: 'Ainda não salva — fica salva no primeiro play',
    pending: 'Procurando no YouTube…',
    unavailable: 'Não encontrada no YouTube — escolha uma versão',
  }[live.status];

  const run =
    (action: () => Promise<unknown> | void, message?: string) => async () => {
      close();
      try {
        await action();
        if (message) {
          toast(message, 'success');
        }
      } catch (err: any) {
        toast(err?.message ?? 'Algo deu errado.', 'error');
      }
    };

  const removeFromPlaylist = async () => {
    const playlistId = source.id!;
    await api.removeFromPlaylist(playlistId, track.id);
    // tira só essa linha da tela; o resto da lista não re-renderiza
    const key = `playlist:${playlistId}`;
    const detail = getResource<PlaylistDetail>(key);
    if (detail) {
      setResource(key, {
        ...detail,
        tracks: detail.tracks.filter(t => t.id !== track.id),
        track_count: detail.track_count - 1,
      });
    }
    invalidate('playlists', 'home', 'library:');
  };

  const deleteAudio = () =>
    Alert.alert(
      'Apagar do servidor?',
      'Se tocar de novo, ela é baixada outra vez.',
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Apagar',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteAudio(track.id);
              seedTracks(
                [
                  {
                    ...track,
                    status: 'ready',
                    progress: null,
                    liked: live.liked,
                    saved_by: null,
                  },
                ],
                {
                  override: true,
                },
              );
              invalidate('admin:');
              toast('Apagada do servidor', 'success');
            } catch (err: any) {
              toast(err.message, 'error');
            }
          },
        },
      ],
    );

  return (
    <View>
      <View style={styles.header}>
        <Artwork
          uri={track.image_small ?? track.image}
          size={52}
          radius={radius.sm}
          color={track.color}
        />
        <View style={styles.headerText}>
          <T variant="subtitle" numberOfLines={1}>
            {track.title}
          </T>
          <T variant="caption" color="muted" numberOfLines={1}>
            {track.artist}
          </T>
          <View style={styles.status}>
            <PhoneBadge trackId={track.id} size={13} />
            <T
              variant="caption"
              color={live.status === 'cached' ? accent.color : 'faint'}>
              {statusText}
            </T>
          </View>
        </View>
      </View>
      <View style={styles.divider} />
      <SheetItem
        icon={live.liked ? HeartOff : Heart}
        label={live.liked ? 'Remover das curtidas' : 'Curtir'}
        onPress={run(
          async () => {
            await setLiked(track, !live.liked);
            invalidate('liked', 'home', 'library:');
          },
          live.liked ? 'Removida das curtidas' : 'Adicionada às curtidas',
        )}
      />
      <PhoneItem track={track} close={close} />
      <SheetItem
        icon={ListVideo}
        label="Adicionar à playlist"
        onPress={onPick}
      />
      {ownPlaylist ? (
        <SheetItem
          icon={ListMinus}
          label="Remover desta playlist"
          onPress={run(removeFromPlaylist, `Removida de “${source.name}”`)}
        />
      ) : null}
      <SheetItem
        icon={ListPlus}
        label="Tocar em seguida"
        onPress={run(() => playNext(track, source), 'Toca em seguida')}
      />
      <SheetItem
        icon={ListEnd}
        label="Adicionar à fila"
        onPress={run(() => addToQueue(track, source), 'Adicionada à fila')}
      />
      {live.status !== 'unavailable' ? (
        <SheetItem
          icon={Radio}
          label="Ir para o rádio da música"
          hint="Ela e as parecidas, como no YouTube Music"
          onPress={run(() => openRadio(track))}
        />
      ) : null}
      {artistsOn ? (
        <SheetItem
          icon={MicVocal}
          label="Ir para o artista"
          onPress={() => {
            if (artists.length > 1) {
              onArtists();
            } else {
              close();
              openArtist(artists[0]);
            }
          }}
        />
      ) : null}
      <SheetItem
        icon={Disc3}
        label="Escolher outra versão"
        hint={
          track.match && !track.match.confident
            ? 'Versão incerta: confira se é a certa'
            : track.match?.title
            ? `Atual: ${track.match.title}`
            : undefined
        }
        color={
          track.match && !track.match.confident ? palette.warning : palette.text
        }
        onPress={run(() => navigationRef.navigate('ChooseVersion', {track}))}
      />
      {live.status === 'cached' && isAdmin ? (
        <SheetItem
          icon={Trash2}
          label="Apagar do servidor"
          hint={
            track.saved_by && track.saved_by !== user
              ? `Salva por ${track.saved_by}`
              : undefined
          }
          color={palette.danger}
          onPress={() => {
            close();
            deleteAudio();
          }}
        />
      ) : null}
      {track.match ? (
        <SheetItem
          icon={ExternalLink}
          label="Abrir no YouTube Music"
          onPress={run(() =>
            Linking.openURL(
              `https://music.youtube.com/watch?v=${track.match!.video_id}`,
            ),
          )}
        />
      ) : null}
    </View>
  );
}

/** Escolher a playlist (suas) onde a música entra. */
function PlaylistPicker({
  track,
  onBack,
  onDone,
}: {
  track: Track;
  onBack: () => void;
  onDone: () => void;
}) {
  const accent = useAccent();
  const {data: playlists} = useResource<Playlist[]>('playlists', api.playlists);
  const [saving, setSaving] = useState<string | null>(null);

  const add = async (playlist: Playlist) => {
    setSaving(playlist.id);
    try {
      await api.addToPlaylist(playlist.id, track.id);
      invalidate(`playlist:${playlist.id}`, 'playlists', 'home', 'library:');
      toast(`Adicionada a “${playlist.name}”`, 'success');
      onDone();
    } catch (err: any) {
      toast(err.message, err.code === 'already_there' ? 'info' : 'error');
      setSaving(null);
    }
  };

  return (
    <View>
      <View style={styles.pickerHeader}>
        <IconButton
          icon={ChevronLeft}
          size={24}
          onPress={onBack}
          label="Voltar"
        />
        <T variant="subtitle">Adicionar à playlist</T>
      </View>
      {!playlists ? (
        <ActivityIndicator color={accent.color} style={styles.loader} />
      ) : playlists.length === 0 ? (
        <T variant="body" color="muted" style={styles.empty}>
          Você ainda não tem playlists.
        </T>
      ) : (
        <ScrollView style={styles.pickerList}>
          {playlists.map(p => (
            <PressableScale
              key={p.id}
              style={styles.pickerRow}
              scaleTo={0.98}
              onPress={() => add(p)}
              disabled={!!saving}>
              <Artwork
                uri={p.image_small ?? p.image}
                size={44}
                radius={radius.sm}
                color={p.color}
              />
              <View style={styles.headerText}>
                <T variant="bodyStrong" numberOfLines={1}>
                  {p.name}
                </T>
                <T variant="caption" color="muted">
                  {p.track_count} músicas
                </T>
              </View>
              {saving === p.id ? (
                <ActivityIndicator color={accent.color} />
              ) : null}
            </PressableScale>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  headerText: {flex: 1, gap: 3},
  status: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3},
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: palette.borderStrong,
    marginBottom: 6,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  pickerList: {maxHeight: 420},
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  loader: {marginVertical: 24},
  empty: {paddingHorizontal: 22, paddingVertical: 16},
});

/** Baixar no celular / cancelar / remover do celular. */
function PhoneItem({track, close}: {track: Track; close: () => void}) {
  const {allowMobileData} = useSettings();
  const {downloaded, downloading} = useOfflineState(track.id);
  if (downloaded || downloading) {
    return (
      <SheetItem
        icon={downloading ? CircleX : SmartphoneNfc}
        label={downloading ? 'Cancelar download no celular' : 'Remover do celular'}
        onPress={() => {
          close();
          removeFromPhone([track.id]);
        }}
      />
    );
  }
  if (track.status === 'unavailable') {
    return null;
  }
  return (
    <SheetItem
      icon={ArrowDownToLine}
      label="Baixar no celular"
      onPress={() => {
        close();
        downloadToPhone([track], allowMobileData);
      }}
    />
  );
}
