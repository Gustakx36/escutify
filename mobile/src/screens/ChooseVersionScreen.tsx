import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {Check, Play, RefreshCw, Square} from 'lucide-react-native';
import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, FlatList, Image, Pressable, StyleSheet, TextInput, View} from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {Candidate} from '../api/types';
import {Artwork} from '../components/Artwork';
import {Button} from '../components/Button';
import {TopBar} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {PressableScale} from '../components/PressableScale';
import {T} from '../components/T';
import type {RootStackParamList} from '../navigation/types';
import {toPlayerTrack, type EscutifyPlayerTrack} from '../player';
import {previewState, stopPreview, togglePreview} from '../player/preview';
import {seedTracks} from '../state/live';
import {invalidate} from '../state/resources';
import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {toast} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {formatDuration, formatTime} from '../utils/format';

type Props = NativeStackScreenProps<RootStackParamList, 'ChooseVersion'>;

export function ChooseVersionScreen({route, navigation}: Props) {
  const {track} = route.params;
  const accent = useAccent();
  const insets = useSafeAreaInsets();
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const currentId = track.match?.video_id;

  const load = useCallback(
    async (refresh = false) => {
      setLoading(true);
      try {
        setCandidates(await api.candidates(track.id, refresh));
      } catch (err: any) {
        toast(err.message, 'error');
        setCandidates(prev => prev ?? []);
      } finally {
        setLoading(false);
      }
    },
    [track.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  // saiu da tela: para a prévia e volta a música que estava tocando
  useEffect(() => () => {
    stopPreview();
  }, []);

  const choose = async (video: string) => {
    setSaving(video);
    try {
      await stopPreview();
      const updated = await api.setMatch(track.id, video);
      seedTracks([updated], {override: true});
      invalidate('playlist:', 'liked', 'home');
      // se é a faixa tocando, recarrega para já ouvir a versão nova
      const active = (await TrackPlayer.getActiveTrack()) as EscutifyPlayerTrack | undefined;
      if (active?.id === track.id) {
        await TrackPlayer.load(toPlayerTrack(updated, active.source));
        await TrackPlayer.play();
      }
      toast('Versão trocada', 'success');
      navigation.goBack();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(null);
    }
  };

  const original = (track.duration_ms ?? 0) / 1000;

  return (
    <View style={styles.screen}>
      <TopBar
        title="Escolher versão"
        right={<IconButton icon={RefreshCw} size={20} onPress={() => load(true)} disabled={loading} label="Buscar de novo" />}
      />
      <FlatList
        data={candidates ?? []}
        keyExtractor={c => c.video_id}
        contentContainerStyle={{paddingBottom: insets.bottom + 24}}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.trackRow}>
              <Artwork uri={track.image_small ?? track.image} size={56} radius={radius.sm} color={track.color} />
              <View style={styles.flex}>
                <T variant="subtitle" numberOfLines={1}>
                  {track.title}
                </T>
                <T variant="caption" color="muted" numberOfLines={1}>
                  {track.artist} · {formatDuration(track.duration_ms)} no Spotify
                </T>
              </View>
            </View>
            <View style={styles.linkRow}>
              <TextInput
                value={link}
                onChangeText={setLink}
                placeholder="Ou cole um link do YouTube"
                placeholderTextColor={palette.textFaint}
                style={styles.input}
                autoCapitalize="none"
                autoCorrect={false}
                selectionColor={accent.color}
              />
              <Button
                title="Usar"
                compact
                disabled={link.trim().length < 11}
                loading={saving === link}
                onPress={() => choose(link.trim())}
              />
            </View>
            {loading && !candidates?.length ? <ActivityIndicator color={accent.color} style={styles.loader} /> : null}
          </View>
        }
        renderItem={({item}) => {
          const selected = item.video_id === currentId;
          const diff = item.duration && original ? Math.round(item.duration - original) : null;
          return (
            <PressableScale
              style={[styles.candidate, selected ? {borderColor: accent.color, backgroundColor: rgba(accent.color, 0.08)} : null]}
              scaleTo={0.98}
              onPress={() => !selected && choose(item.video_id)}>
              <PreviewThumb candidate={item} />
              <View style={styles.flex}>
                <T variant="label" numberOfLines={2}>
                  {item.title}
                </T>
                <T variant="caption" color="muted" numberOfLines={1}>
                  {item.artist}
                  {item.album ? ` · ${item.album}` : ''}
                </T>
                <View style={styles.tags}>
                  <Tag text={item.kind === 'song' ? 'Música' : 'Vídeo'} />
                  {item.duration ? (
                    <Tag
                      text={`${formatTime(item.duration)}${diff ? ` (${diff > 0 ? '+' : ''}${diff}s)` : ''}`}
                      warn={diff !== null && Math.abs(diff) > 8}
                    />
                  ) : null}
                  {item.score != null ? <Tag text={`${Math.max(0, Math.round(Math.min(1, item.score) * 100))}% parecida`} /> : null}
                </View>
              </View>
              {saving === item.video_id ? (
                <ActivityIndicator color={accent.color} />
              ) : selected ? (
                <Check size={22} color={accent.color} strokeWidth={3} />
              ) : null}
            </PressableScale>
          );
        }}
      />
    </View>
  );
}

function Tag({text, warn}: {text: string; warn?: boolean}) {
  return (
    <View style={[styles.tag, warn ? {backgroundColor: rgba(palette.warning, 0.15)} : null]}>
      <T variant="caption" color={warn ? palette.warning : 'muted'} style={styles.tagText}>
        {text}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1, gap: 3},
  header: {paddingHorizontal: 16, gap: 14, marginBottom: 10},
  trackRow: {flexDirection: 'row', alignItems: 'center', gap: 12},
  linkRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  input: {
    flex: 1,
    height: 40,
    borderRadius: radius.pill,
    paddingHorizontal: 16,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    color: palette.text,
    fontFamily: fonts.regular,
    fontSize: 14,
  },
  loader: {marginTop: 20},
  candidate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 12,
    marginVertical: 4,
    padding: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  thumbWrap: {borderRadius: radius.sm, overflow: 'hidden'},
  thumb: {width: 64, height: 64},
  thumbOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  tags: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4},
  tag: {paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.xs, backgroundColor: palette.surfaceHigh},
  tagText: {fontSize: 11},
});

/** Capinha da versão: tocar nela ouve 30 s do meio (prévia); tocar no resto escolhe. */
function PreviewThumb({candidate}: {candidate: Candidate}) {
  const accent = useAccent();
  const preview = useStore(previewState, p => p);
  const current = preview.videoId === candidate.video_id;
  return (
    <Pressable
      hitSlop={4}
      onPress={() => togglePreview(candidate.video_id, candidate.duration)}
      accessibilityLabel={current ? 'Parar prévia' : 'Ouvir prévia'}
      style={styles.thumbWrap}>
      {candidate.thumbnail ? (
        <Image source={{uri: candidate.thumbnail}} style={styles.thumb} />
      ) : (
        <View style={[styles.thumb, {backgroundColor: palette.surfaceHigh}]} />
      )}
      <View style={[styles.thumbOverlay, current ? {backgroundColor: rgba(palette.bg, 0.55)} : null]}>
        {current && preview.loading ? (
          <ActivityIndicator color={accent.color} />
        ) : current ? (
          <Square size={20} color={accent.color} fill={accent.color} />
        ) : (
          <Play size={20} color={palette.white} fill={palette.white} />
        )}
      </View>
    </Pressable>
  );
}
