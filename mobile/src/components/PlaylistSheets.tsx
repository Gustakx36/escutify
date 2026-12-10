import {Link, ListPlus} from 'lucide-react-native';
import React, {useEffect, useState} from 'react';
import {StyleSheet, TextInput, View} from 'react-native';

import {api} from '../api/client';
import {navigationRef} from '../navigation/types';
import {invalidate} from '../state/resources';
import {useAccent} from '../state/settings';
import {useStore} from '../state/store';
import {addMenu, createPlaylistSheet, namePrompt, toast} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {Button} from './Button';
import {withNameConflict} from './nameConflict';
import {DEFAULT_PLAYLIST_ICON, PLAYLIST_ICONS} from './PlaylistCover';
import {PressableScale} from './PressableScale';
import {Sheet, SheetItem} from './Sheet';
import {T} from './T';

export function openPlaylist(id: string, name: string) {
  navigationRef.navigate('Main', {screen: 'LibraryTab', params: {screen: 'Playlist', params: {id, name}}});
}

/** "+" do Início e da Biblioteca: criar playlist ou importar por link. */
export function AddMenuSheet() {
  const open = useStore(addMenu, s => s);
  const close = () => addMenu.set(false);
  return (
    <Sheet visible={open} onClose={close}>
      <SheetItem
        icon={ListPlus}
        label="Criar playlist"
        onPress={() => {
          close();
          createPlaylistSheet.set(true);
        }}
      />
      <SheetItem
        icon={Link}
        label="Importar por link"
        hint="Spotify ou YouTube Music"
        onPress={() => {
          close();
          navigationRef.navigate('AddPlaylist');
        }}
      />
    </Sheet>
  );
}

export function CreatePlaylistSheet() {
  const open = useStore(createPlaylistSheet, s => s);
  const accent = useAccent();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(DEFAULT_PLAYLIST_ICON);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setIcon(DEFAULT_PLAYLIST_ICON);
    }
  }, [open]);

  const close = () => createPlaylistSheet.set(false);

  const create = async () => {
    setSaving(true);
    close();
    try {
      const created = await withNameConflict(choice => api.createPlaylist(name.trim(), icon, choice));
      if (created) {
        invalidate('home', 'playlists');
        openPlaylist(created.id, created.name);
      }
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet visible={open} onClose={close}>
      <View style={styles.body}>
        <T variant="title">Criar playlist</T>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Nome da playlist"
          placeholderTextColor={palette.textFaint}
          style={styles.input}
          maxLength={100}
          autoFocus
          selectionColor={accent.color}
        />
        <View style={styles.icons}>
          {Object.entries(PLAYLIST_ICONS).map(([key, Icon]) => {
            const selected = key === icon;
            return (
              <PressableScale
                key={key}
                onPress={() => setIcon(key)}
                accessibilityLabel={key}
                style={[styles.iconCell, selected ? {borderColor: accent.color, backgroundColor: rgba(accent.color, 0.1)} : null]}>
                <Icon size={24} color={selected ? accent.color : '#7c8580'} fill={selected ? accent.color : '#7c8580'} strokeWidth={1.4} />
              </PressableScale>
            );
          })}
        </View>
        <Button title="Criar" onPress={create} loading={saving} disabled={!name.trim()} />
      </View>
    </Sheet>
  );
}

/** Pergunta de nome: "já existe — renomear ou manter?" e também "Renomear playlist". */
export function NamePromptSheet() {
  const prompt = useStore(namePrompt, s => s);
  const accent = useAccent();
  const [value, setValue] = useState('');

  useEffect(() => {
    if (prompt) {
      setValue(prompt.initial);
    }
  }, [prompt]);

  const answer = (result: Parameters<NonNullable<typeof prompt>['resolve']>[0]) => {
    prompt?.resolve(result);
    namePrompt.set(null);
  };

  return (
    <Sheet visible={!!prompt} onClose={() => answer(null)}>
      {prompt ? (
        <View style={styles.body}>
          <T variant="title">{prompt.title}</T>
          <TextInput
            value={value}
            onChangeText={setValue}
            style={styles.input}
            maxLength={100}
            autoFocus
            selectTextOnFocus
            selectionColor={accent.color}
          />
          <Button
            title={prompt.confirmLabel}
            disabled={!value.trim()}
            onPress={() => answer({name: value.trim()})}
          />
          {prompt.keepLabel ? (
            <Button title={prompt.keepLabel} variant="secondary" onPress={() => answer({keep: true})} />
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {paddingHorizontal: 20, paddingBottom: 8, gap: 14},
  input: {
    height: 52,
    borderRadius: radius.lg,
    paddingHorizontal: 16,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    color: palette.text,
    fontFamily: fonts.medium,
    fontSize: 15,
  },
  icons: {flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between'},
  iconCell: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
  },
});
