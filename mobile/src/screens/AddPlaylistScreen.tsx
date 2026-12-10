import {CommonActions} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {Link, X} from 'lucide-react-native';
import React, {useState} from 'react';
import {KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {api} from '../api/client';
import {Button} from '../components/Button';
import {Logo, TopBar} from '../components/Common';
import {withNameConflict} from '../components/nameConflict';
import {T} from '../components/T';
import type {RootStackParamList} from '../navigation/types';
import {seedTracks} from '../state/live';
import {invalidate, setResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';

type Props = NativeStackScreenProps<RootStackParamList, 'AddPlaylist'>;

const STEPS = ['Spotify ou YouTube Music → Compartilhar → Copiar link', 'A playlist precisa ser pública'];

export function AddPlaylistScreen({navigation}: Props) {
  const accent = useAccent();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const playlist = await withNameConflict(choice => api.importPlaylist(url.trim(), choice));
      if (!playlist) {
        return;
      }
      setResource(`playlist:${playlist.id}`, playlist);
      seedTracks(playlist.tracks);
      invalidate('home', 'playlists', 'library:');
      toast(
        playlist.existing
          ? `Você já tinha “${playlist.name}”`
          : `“${playlist.name}” adicionada · ${playlist.track_count} músicas`,
        playlist.existing ? 'info' : 'success',
      );
      // fecha o modal e abre a playlist na aba Início
      navigation.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [
            {
              name: 'Main',
              state: {
                routes: [
                  {
                    name: 'HomeTab',
                    state: {
                      routes: [
                        {name: 'Home'},
                        {name: 'Playlist', params: {id: playlist.id, name: playlist.name, color: playlist.color, image: playlist.image}},
                      ],
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="height">
      <TopBar icon={X} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Logo size={96} />
        <T variant="display" align="center">
          Importar playlist
        </T>

        <View style={[styles.inputWrap, error ? {borderColor: palette.danger} : null]}>
          <Link size={18} color={palette.textMuted} />
          <TextInput
            value={url}
            onChangeText={text => {
              setUrl(text);
              setError(null);
            }}
            placeholder="Link da playlist"
            placeholderTextColor={palette.textFaint}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={submit}
            selectionColor={accent.color}
            autoFocus
          />
        </View>
        {error ? (
          <T variant="caption" color={palette.danger} style={styles.error}>
            {error}
          </T>
        ) : null}
        <Button
          title={loading ? 'Lendo a playlist…' : 'Importar'}
          onPress={submit}
          loading={loading}
          disabled={url.trim().length < 10}
          style={styles.button}
        />

        <View style={styles.steps}>
          {STEPS.map((step, i) => (
            <View key={step} style={styles.step}>
              <View style={[styles.stepNum, {backgroundColor: rgba(accent.color, 0.14)}]}>
                <T variant="label" color={accent.color}>
                  {i + 1}
                </T>
              </View>
              <T variant="body" color="muted" style={styles.flex}>
                {step}
              </T>
            </View>
          ))}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  content: {paddingHorizontal: 24, paddingBottom: 40, alignItems: 'stretch', gap: 12},
  flex: {flex: 1},
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 54,
    paddingHorizontal: 16,
    marginTop: 14,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: palette.surface,
  },
  input: {flex: 1, color: palette.text, fontFamily: fonts.medium, fontSize: 15, paddingVertical: 0},
  error: {marginTop: -4},
  button: {marginTop: 4},
  steps: {marginTop: 22, gap: 12},
  step: {flexDirection: 'row', alignItems: 'center', gap: 12},
  stepNum: {width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center'},
});
