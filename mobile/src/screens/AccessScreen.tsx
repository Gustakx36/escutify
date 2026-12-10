import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {ChevronRight, ShieldCheck, UserPlus} from 'lucide-react-native';
import React, {useState} from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {Person} from '../api/types';
import {Button} from '../components/Button';
import {TopBar} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {PressableScale} from '../components/PressableScale';
import {Sheet} from '../components/Sheet';
import {T} from '../components/T';
import {TokenReveal} from '../components/TokenReveal';
import type {RootStackParamList} from '../navigation/types';
import {useResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {capitalize, formatAgo, formatBytes, plural} from '../utils/format';

type Props = NativeStackScreenProps<RootStackParamList, 'Access'>;

/** Só admin: quem tem acesso, quanto cada um ocupou no servidor, gerar/revogar acessos. */
export function AccessScreen({navigation}: Props) {
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const {data, refreshing, refresh} = useResource<Person[]>(
    'admin:people',
    api.people,
  );
  const [creating, setCreating] = useState(false);
  const people = data ?? [];
  const totalBytes = people.reduce((sum, p) => sum + p.bytes, 0);
  const maxBytes = Math.max(1, ...people.map(p => p.bytes));

  return (
    <View style={styles.screen}>
      <TopBar
        title="Acessos"
        right={
          <IconButton
            icon={UserPlus}
            onPress={() => setCreating(true)}
            label="Gerar acesso"
          />
        }
      />
      <FlatList
        data={people}
        keyExtractor={p => p.name}
        contentContainerStyle={{paddingBottom: insets.bottom + 24}}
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
          <View style={styles.summary}>
            <View style={styles.flex}>
              <T variant="overline" color="muted">
                Espaço usado
              </T>
              <T variant="display">{formatBytes(totalBytes)}</T>
            </View>
            <Button
              title="Gerar acesso"
              icon={UserPlus}
              compact
              onPress={() => setCreating(true)}
            />
          </View>
        }
        renderItem={({item}) => (
          <PressableScale
            style={styles.row}
            scaleTo={0.98}
            onPress={() => navigation.navigate('Person', {name: item.name})}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor:
                    item.role === 'admin' ? accent.color : palette.surfaceHigh,
                },
              ]}>
              <T
                variant="subtitle"
                color={item.role === 'admin' ? accent.ink : 'text'}>
                {item.name[0]?.toUpperCase()}
              </T>
            </View>
            <View style={styles.flex}>
              <View style={styles.nameLine}>
                <T variant="bodyStrong" numberOfLines={1}>
                  {capitalize(item.name)}
                </T>
                {item.role === 'admin' ? (
                  <ShieldCheck size={15} color={accent.color} />
                ) : null}
              </View>
              <T variant="caption" color="muted" numberOfLines={1}>
                {formatBytes(item.bytes)} ·{' '}
                {plural(item.files, 'música', 'músicas')} ·{' '}
                {plural(item.playlists, 'playlist', 'playlists')}
              </T>
              <View style={styles.bar}>
                <View
                  style={[
                    styles.barFill,
                    {
                      width: `${(item.bytes / maxBytes) * 100}%`,
                      backgroundColor: accent.color,
                    },
                  ]}
                />
              </View>
            </View>
            <View style={styles.right}>
              <T variant="caption" color="faint">
                {formatAgo(item.last_used_at)}
              </T>
              <ChevronRight size={18} color={palette.textFaint} />
            </View>
          </PressableScale>
        )}
      />
      <CreateAccessSheet
        visible={creating}
        onClose={() => {
          setCreating(false);
          refresh();
        }}
      />
    </View>
  );
}

/** Gera um token e mostra uma única vez (o servidor só guarda o hash). */
function CreateAccessSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const accent = useAccent();
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState<{name: string; token: string} | null>(
    null,
  );

  const close = () => {
    setName('');
    setCreated(null);
    onClose();
  };

  const create = async () => {
    setLoading(true);
    try {
      const result = await api.createAccess(name.trim());
      setCreated({name: result.name, token: result.token});
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={close}>
      <View style={styles.sheet}>
        {created ? (
          <TokenReveal
            name={created.name}
            token={created.token}
            onDone={close}
          />
        ) : (
          <>
            <T variant="title">Gerar acesso</T>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Nome da pessoa"
              placeholderTextColor={palette.textFaint}
              style={styles.input}
              autoFocus
              maxLength={40}
              returnKeyType="done"
              onSubmitEditing={() => name.trim() && create()}
              selectionColor={accent.color}
            />
            <Button
              title="Gerar"
              onPress={create}
              loading={loading}
              disabled={!name.trim()}
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  flex: {flex: 1},
  summary: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameLine: {flexDirection: 'row', alignItems: 'center', gap: 6},
  bar: {
    height: 3,
    borderRadius: 2,
    backgroundColor: palette.surfaceHigh,
    marginTop: 7,
    overflow: 'hidden',
  },
  barFill: {height: 3, borderRadius: 2},
  right: {alignItems: 'flex-end', gap: 4},
  sheet: {paddingHorizontal: 20, paddingBottom: 8, gap: 14},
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
});
