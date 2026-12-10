import {X} from 'lucide-react-native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Animated, Easing, FlatList, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {AdminQueue, AdminQueueItem} from '../api/types';
import {Artwork} from '../components/Artwork';
import {TopBar} from '../components/Common';
import {IconButton} from '../components/IconButton';
import {PressableScale} from '../components/PressableScale';
import {ProgressRing} from '../components/StatusBadge';
import {T} from '../components/T';
import {getResource, setResource, useResource} from '../state/resources';
import {useAccent} from '../state/settings';
import {toast} from '../state/ui';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';
import {capitalize, formatBytes, plural} from '../utils/format';

const KEY = 'admin:queue';
// tempo real, como o /api/live: rápido com download rolando, devagar parado
const BUSY_MS = 1500;
const IDLE_MS = 5000;

/** Só admin: a fila de "salvar tudo no servidor" de todo mundo, ao vivo. */
export function DownloadQueueScreen() {
  const insets = useSafeAreaInsets();
  const {data, error, refresh} = useResource<AdminQueue>(KEY, api.adminQueue);
  const [removing, setRemoving] = useState<string | null>(null);
  const active = !!data && (data.queued > 0 || data.downloading > 0);

  useEffect(() => {
    const timer = setInterval(refresh, active ? BUSY_MS : IDLE_MS);
    return () => clearInterval(timer);
  }, [refresh, active]);

  const remove = useCallback(async (id: string) => {
    setRemoving(id);
    try {
      await api.removeFromQueue(id);
      const current = getResource<AdminQueue>(KEY);
      if (current) {
        setResource(KEY, {...current, queued: current.queued - 1, items: current.items.filter(i => i.id !== id)});
      }
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setRemoving(null);
    }
  }, []);

  const clear = () => {
    if (!data?.queued) {
      return;
    }
    Alert.alert(`Tirar ${plural(data.queued, 'música', 'músicas')} da fila?`, undefined, [
      {text: 'Cancelar', style: 'cancel'},
      {
        text: 'Esvaziar',
        style: 'destructive',
        onPress: async () => {
          try {
            const {removed} = await api.clearQueue();
            toast(`${plural(removed, 'música removida', 'músicas removidas')} da fila`, 'success');
            refresh();
          } catch (err: any) {
            toast(err.message, 'error');
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.screen}>
      <TopBar title="Fila de downloads" />
      <FlatList
        data={data?.items ?? []}
        keyExtractor={item => item.id}
        contentContainerStyle={{paddingBottom: insets.bottom + 24}}
        ListHeaderComponent={
          <>
            <View style={styles.stats}>
              <Stat value={data ? String(data.queued) : '…'} label="na fila" />
              <Stat value={data ? String(data.downloading) : '…'} label="baixando agora" />
              <Stat
                value={data ? String(data.saved_total) : '…'}
                label={data ? `salvas · ${formatBytes(data.saved_bytes)}` : 'salvas'}
              />
            </View>
            {error && !data ? (
              <T variant="body" color={palette.danger} style={styles.note}>
                {error.message}
              </T>
            ) : null}
            {data && data.items.length === 0 ? (
              <T variant="caption" color="muted" style={styles.note}>
                Nada na fila agora.
              </T>
            ) : null}
            {data && data.items.length > 0 ? (
              <View style={styles.head}>
                <T variant="overline" color="muted">
                  Na fila
                </T>
                <PressableScale style={styles.clear} onPress={clear} accessibilityRole="button">
                  <T variant="label" color={palette.danger}>
                    Esvaziar fila
                  </T>
                </PressableScale>
              </View>
            ) : null}
          </>
        }
        renderItem={({item}) => <QueueItemRow item={item} busy={removing === item.id} onRemove={remove} />}
      />
    </View>
  );
}

function Stat({value, label}: {value: string; label: string}) {
  return (
    <View style={styles.stat}>
      <T variant="subtitle" style={styles.statValue}>
        {value}
      </T>
      <T variant="caption" color="muted">
        {label}
      </T>
    </View>
  );
}

const QueueItemRow = React.memo(function QueueItemRow({
  item,
  busy,
  onRemove,
}: {
  item: AdminQueueItem;
  busy: boolean;
  onRemove: (id: string) => void;
}) {
  return (
    <View style={styles.row}>
      <Artwork uri={item.image} size={44} radius={radius.sm} />
      <View style={styles.text}>
        <T variant="bodyStrong" numberOfLines={1}>
          {item.title}
        </T>
        <T variant="caption" color="muted" numberOfLines={1}>
          {item.artist}
          {item.owner ? ` · ${capitalize(item.owner)}` : ''}
        </T>
      </View>
      {item.downloading ? <LiveRing progress={item.progress} /> : null}
      <IconButton
        icon={X}
        size={20}
        onPress={() => onRemove(item.id)}
        disabled={busy}
        label={`Tirar “${item.title}” da fila`}
      />
    </View>
  );
});

/** Anel do download no servidor; ainda sem % ele gira. */
function LiveRing({progress}: {progress: number | null}) {
  const accent = useAccent();
  const spin = useRef(new Animated.Value(0)).current;
  const waiting = progress == null;
  useEffect(() => {
    if (!waiting) {
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true}),
    );
    loop.start();
    return () => loop.stop();
  }, [waiting, spin]);
  const rotate = spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']});
  return (
    <Animated.View style={[styles.ring, {transform: [{rotate}]}]}>
      <ProgressRing size={22} progress={progress} color={accent.color} track={rgba(accent.color, 0.22)} stroke={2.5} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  stats: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 4,
    paddingVertical: 14,
    borderRadius: radius.lg,
    backgroundColor: palette.surface,
  },
  stat: {flex: 1, alignItems: 'center', gap: 2},
  statValue: {fontFamily: fonts.bold, fontSize: 17, lineHeight: 22},
  note: {paddingHorizontal: 16, paddingVertical: 20},
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginTop: 18,
    marginBottom: 4,
  },
  clear: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {flexDirection: 'row', alignItems: 'center', gap: 13, paddingLeft: 16, paddingRight: 6, paddingVertical: 8},
  text: {flex: 1, gap: 3},
  ring: {marginRight: 4},
});
