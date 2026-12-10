import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {KeyRound, RefreshCw, Trash2, UserX} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert, ScrollView, StyleSheet, View} from 'react-native';
import {useActiveTrack, useIsPlaying} from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {Person, PersonDetail, Track} from '../api/types';
import {Button} from '../components/Button';
import {TopBar} from '../components/Common';
import {confirmRemovePlaylist, freedMessage} from '../components/confirm';
import {IconButton} from '../components/IconButton';
import {PlaylistRow} from '../components/PlaylistViews';
import {Sheet} from '../components/Sheet';
import {TokenReveal} from '../components/TokenReveal';
import {TrackRow} from '../components/TrackRow';
import {T} from '../components/T';
import type {RootStackParamList} from '../navigation/types';
import {playTracks, type PlaySource} from '../player';
import {seedTracks} from '../state/live';
import {getResource, invalidate, useResource} from '../state/resources';
import {openTrackActions, toast} from '../state/ui';
import {palette, radius} from '../theme';
import {capitalize, formatAgo, formatBytes} from '../utils/format';

type Props = NativeStackScreenProps<RootStackParamList, 'Person'>;

/** O que uma pessoa ouve e salvou. Só o admin vê, e só por aqui (Ajustes → Acessos). */
export function PersonScreen({route, navigation}: Props) {
  const {name} = route.params;
  const insets = useSafeAreaInsets();
  const {data, refresh} = useResource<PersonDetail>(`admin:person:${name}`, () => api.person(name));
  const summary = getResource<Person[]>('admin:people')?.find(p => p.name === name);
  const active = useActiveTrack();
  const {playing} = useIsPlaying();
  const [newToken, setNewToken] = useState<string | null>(null);
  // admin e tokens do .env não mudam pelo app
  const editable = summary ? summary.role !== 'admin' : false;

  const refreshAll = () => {
    refresh();
    invalidate('admin:people');
  };

  const regenerate = () =>
    Alert.alert('Gerar novo token?', 'Os tokens atuais param de funcionar na hora.', [
      {text: 'Cancelar', style: 'cancel'},
      {
        text: 'Gerar',
        onPress: async () => {
          try {
            const created = await api.regenerateAccess(name);
            setNewToken(created.token);
            refreshAll();
          } catch (err: any) {
            toast(err.message, 'error');
          }
        },
      },
    ]);

  const deletePerson = () => {
    const run = async (media: 'keep' | 'delete') => {
      try {
        const freed = await api.deletePerson(name, media);
        invalidate('admin:people');
        toast(freedMessage(`${capitalize(name)} apagado`, freed), 'success');
        navigation.goBack();
      } catch (err: any) {
        toast(err.message, 'error');
      }
    };
    Alert.alert(`Apagar ${capitalize(name)}?`, 'Tokens, playlists, curtidas e histórico somem.', [
      {text: 'Cancelar', style: 'cancel'},
      {text: 'Manter músicas', onPress: () => run('keep')},
      {text: 'Apagar tudo', style: 'destructive', onPress: () => run('delete')},
    ]);
  };

  const removePlaylist = (id: string, playlistName: string) =>
    confirmRemovePlaylist(playlistName, async audio => {
      try {
        toast(freedMessage('Playlist removida', await api.deletePersonPlaylist(name, id, audio)), 'success');
        refreshAll();
      } catch (err: any) {
        toast(err.message, 'error');
      }
    }, true);

  useEffect(() => {
    if (data) {
      seedTracks([...data.saved_tracks, ...data.recent_tracks]);
    }
  }, [data]);

  const savedSource = useMemo<PlaySource>(() => ({type: 'single', name: `Salvas por ${capitalize(name)}`}), [name]);
  const recentSource = useMemo<PlaySource>(() => ({type: 'single', name: `Tocadas por ${capitalize(name)}`}), [name]);
  const onPressSaved = useCallback(
    (t: Track) => data && playTracks(data.saved_tracks, data.saved_tracks.indexOf(t), savedSource),
    [data, savedSource],
  );
  const onPressRecent = useCallback(
    (t: Track) => data && playTracks(data.recent_tracks, data.recent_tracks.indexOf(t), recentSource),
    [data, recentSource],
  );
  const onMore = useCallback((t: Track) => openTrackActions(t, savedSource), [savedSource]);

  const revoke = (id: number, hint: string) =>
    Alert.alert('Revogar acesso?', `O token …${hint} para de funcionar na hora.`, [
      {text: 'Cancelar', style: 'cancel'},
      {
        text: 'Revogar',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.revokeAccess(id);
            toast('Acesso revogado', 'success');
            refresh();
            invalidate('admin:people');
          } catch (err: any) {
            toast(err.message, 'error');
          }
        },
      },
    ]);

  return (
    <View style={styles.screen}>
      <TopBar title={capitalize(name)} />
      <ScrollView contentContainerStyle={{paddingBottom: insets.bottom + 24}}>
        <View style={styles.stats}>
          <Stat label="Espaço" value={summary ? formatBytes(summary.bytes) : '…'} />
          <Stat label="Salvas" value={summary ? String(summary.files) : '…'} />
          <Stat label="Playlists" value={data ? String(data.playlists.length) : '…'} />
          <Stat label="Curtidas" value={summary ? String(summary.likes) : '…'} />
        </View>

        {editable ? (
          <View style={styles.actions}>
            <Button title="Novo token" icon={RefreshCw} variant="secondary" compact onPress={regenerate} />
            <Button title="Apagar usuário" icon={UserX} variant="danger" compact onPress={deletePerson} />
          </View>
        ) : null}

        {data && data.tokens.length > 0 ? (
          <Section title="Tokens">
            {data.tokens.map(token => (
              <View key={token.id} style={styles.token}>
                <KeyRound size={18} color={palette.textMuted} />
                <View style={styles.flex}>
                  <T variant="label">…{token.hint}</T>
                  <T variant="caption" color="muted">
                    criado {formatAgo(token.created_at)} · usado {formatAgo(token.last_used_at)}
                  </T>
                </View>
                <IconButton
                  icon={Trash2}
                  size={19}
                  color={palette.danger}
                  onPress={() => revoke(token.id, token.hint)}
                  label="Revogar"
                />
              </View>
            ))}
          </Section>
        ) : null}

        {data?.playlists.length ? (
          <Section title="Playlists">
            {data.playlists.map(p => (
              <View key={p.id} style={styles.playlistLine}>
                <View style={styles.flex}>
                  <PlaylistRow
                    playlist={p}
                    onPress={() =>
                      navigation.navigate('PersonPlaylist', {id: p.id, name: p.name, color: p.color, image: p.image})
                    }
                  />
                </View>
                <IconButton
                  icon={Trash2}
                  size={19}
                  color={palette.textMuted}
                  onPress={() => removePlaylist(p.id, p.name)}
                  label="Remover playlist"
                />
              </View>
            ))}
          </Section>
        ) : null}

        {data?.saved_tracks.length ? (
          <Section title="Salvas no servidor">
            {data.saved_tracks.map(t => (
              <TrackRow
                key={t.id}
                track={t}
                active={active?.id === t.id}
                playing={playing}
                onPress={onPressSaved}
                onMore={onMore}
              />
            ))}
          </Section>
        ) : null}

        {data?.recent_tracks.length ? (
          <Section title="Tocadas recentemente">
            {data.recent_tracks.map(t => (
              <TrackRow
                key={`r-${t.id}`}
                track={t}
                active={active?.id === t.id}
                playing={playing}
                onPress={onPressRecent}
                onMore={onMore}
              />
            ))}
          </Section>
        ) : null}

        {data && !data.playlists.length && !data.saved_tracks.length && !data.recent_tracks.length ? (
          <T variant="body" color="muted" align="center" style={styles.empty}>
            Ainda não ouviu nada.
          </T>
        ) : null}
      </ScrollView>
      <Sheet visible={!!newToken} onClose={() => setNewToken(null)}>
        {newToken ? (
          <View style={styles.sheet}>
            <TokenReveal name={name} token={newToken} onDone={() => setNewToken(null)} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

function Stat({label, value}: {label: string; value: string}) {
  return (
    <View style={styles.stat}>
      <T variant="title">{value}</T>
      <T variant="caption" color="muted">
        {label}
      </T>
    </View>
  );
}

function Section({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <View style={styles.section}>
      <T variant="overline" color="muted" style={styles.sectionTitle}>
        {title}
      </T>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1, gap: 2},
  stats: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 4,
    paddingVertical: 14,
    borderRadius: radius.lg,
    backgroundColor: palette.surface,
  },
  stat: {flex: 1, alignItems: 'center', gap: 2},
  section: {marginTop: 22},
  sectionTitle: {paddingHorizontal: 16, marginBottom: 6},
  token: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 6, paddingVertical: 6},
  empty: {marginTop: 40},
  actions: {flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 14},
  playlistLine: {flexDirection: 'row', alignItems: 'center', paddingRight: 6},
  sheet: {paddingHorizontal: 20, paddingBottom: 8},
});
