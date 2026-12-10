import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {Check, ChevronRight, CloudDownload, LogOut, ShieldCheck, Users} from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {useEffect, useState} from 'react';
import {Alert, ScrollView, StyleSheet, Switch, View} from 'react-native';
import TrackPlayer from 'react-native-track-player';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api} from '../api/client';
import type {SystemInfo} from '../api/types';
import {Button} from '../components/Button';
import {Logo, TopBar} from '../components/Common';
import {PressableScale} from '../components/PressableScale';
import {ProgressRing} from '../components/StatusBadge';
import {T} from '../components/T';
import {UpdateBanner} from '../components/UpdateBanner';
import type {RootStackParamList} from '../navigation/types';
import {AUTOPLAY_KEY, autoplayEnabled} from '../player';
import {useOfflineItems} from '../state/offline';
import {useResource} from '../state/resources';
import {useSettings} from '../state/settings';
import {toast} from '../state/ui';
import {APP_VERSION} from '../state/update';
import {accents, palette, radius, type AccentKey} from '../theme';
import {rgba} from '../utils/color';
import {formatBytes} from '../utils/format';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

export function SettingsScreen({navigation}: Props) {
  const insets = useSafeAreaInsets();
  const {user, isAdmin, accent, setAccent, disconnect, refreshIdentity, allowMobileData, setAllowMobileData} =
    useSettings();
  const offline = useOfflineItems();
  const offlineList = Object.values(offline);
  const offlineBytes = offlineList.reduce((sum, item) => sum + item.size, 0);
  const {data, error, refresh} = useResource<SystemInfo>('system', api.system);
  const [autoplay, setAutoplay] = useState(true);

  useEffect(() => {
    autoplayEnabled().then(setAutoplay);
  }, []);

  const changeAutoplay = (value: boolean) => {
    setAutoplay(value);
    AsyncStorage.setItem(AUTOPLAY_KEY, value ? '1' : '0').catch(() => undefined);
  };

  // nome/papel vêm do servidor (ex.: o token virou admin)
  useEffect(() => {
    if (data && (data.user !== user || (data.role === 'admin') !== isAdmin)) {
      refreshIdentity(data.user, data.role);
    }
  }, [data, user, isAdmin, refreshIdentity]);

  // downloads em andamento: atualiza enquanto a tela está aberta
  useEffect(() => {
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const logout = () =>
    Alert.alert('Desconectar?', 'Você vai precisar do token de novo para entrar.', [
      {text: 'Cancelar', style: 'cancel'},
      {
        text: 'Desconectar',
        style: 'destructive',
        onPress: async () => {
          await TrackPlayer.reset().catch(() => undefined);
          await disconnect();
        },
      },
    ]);

  const cancelQueue = async () => {
    try {
      const {removed} = await api.cancelDownloads();
      toast(`${removed} downloads cancelados`, 'success');
      refresh();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const storage = data?.storage;
  const used = storage?.total_bytes && storage.free_bytes != null ? 1 - storage.free_bytes / storage.total_bytes : null;

  return (
    <View style={styles.screen}>
      <TopBar title="Ajustes" />
      <ScrollView contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + 32}]}>
        <View style={styles.profile}>
          <View style={[styles.avatar, {backgroundColor: accent.color}]}>
            <T variant="display" color={accent.ink}>
              {(user || 'E')[0].toUpperCase()}
            </T>
          </View>
          <View style={styles.flex}>
            <T variant="title">{user || 'Escutify'}</T>
            {isAdmin ? (
              <View style={styles.badge}>
                <ShieldCheck size={13} color={accent.color} />
                <T variant="caption" color={accent.color}>
                  Administrador
                </T>
              </View>
            ) : null}
          </View>
        </View>

        {isAdmin ? (
          <View style={styles.adminLinks}>
            <PressableScale style={styles.accessRow} scaleTo={0.98} onPress={() => navigation.navigate('Access')}>
              <Users size={22} color={palette.text} />
              <View style={styles.flex}>
                <T variant="bodyStrong">Acessos</T>
                <T variant="caption" color="muted">
                  Gerar, revogar e ver o espaço de cada pessoa
                </T>
              </View>
              <ChevronRight size={20} color={palette.textFaint} />
            </PressableScale>
            <PressableScale
              style={styles.accessRow}
              scaleTo={0.98}
              onPress={() => navigation.navigate('DownloadQueue')}>
              <CloudDownload size={22} color={palette.text} />
              <View style={styles.flex}>
                <T variant="bodyStrong">Fila de downloads</T>
                <T variant="caption" color="muted">
                  O que está na fila do servidor e quanto já foi salvo
                </T>
              </View>
              <ChevronRight size={20} color={palette.textFaint} />
            </PressableScale>
          </View>
        ) : null}

        <Section title="Servidor">
          {error && !data ? (
            <T variant="body" color={palette.danger}>
              {error.message}
            </T>
          ) : null}
          <Row
            label="Storagebox"
            value={storage ? (storage.available ? 'Montado' : 'NÃO montado — músicas não são salvas') : '…'}
            tone={storage && !storage.available ? palette.danger : undefined}
          />
          <Row label="Músicas salvas" value={data ? `${data.cache.files} · ${formatBytes(data.cache.bytes)}` : '…'} />
          {storage?.free_bytes != null ? (
            <Row
              label="Espaço livre"
              value={`${formatBytes(storage.free_bytes)} de ${formatBytes(storage.total_bytes ?? 0)}`}
              extra={used != null ? <ProgressRing size={18} progress={used} color={accent.color} stroke={3} /> : null}
            />
          ) : null}
          {data ? <YoutubeRow info={data} /> : null}
          <Row label="yt-dlp" value={data ? `${data.ytdlp}${data.js_runtime ? '' : ' · sem Deno!'}` : '…'} />
          <Row label="API" value={data ? `v${data.version}` : '…'} />
        </Section>

        <Section title="Downloads no servidor">
          {data && data.downloads.active.length === 0 && data.downloads.queued === 0 ? (
            <T variant="body" color="muted">
              Nada baixando agora.
            </T>
          ) : null}
          {data?.downloads.active.map(job => (
            <Row
              key={job.video_id}
              label={job.video_id}
              value={job.progress != null ? `${Math.round(job.progress * 100)}%` : job.state}
              extra={<ProgressRing size={18} progress={job.progress} color={accent.color} stroke={3} />}
            />
          ))}
          {data && data.downloads.queued > 0 ? (
            <>
              <Row label="Na fila" value={`${data.downloads.queued} músicas`} />
              <Button title="Cancelar fila" variant="secondary" compact onPress={cancelQueue} style={styles.inlineButton} />
            </>
          ) : null}
        </Section>

        <Section title="Reprodução">
          <View style={styles.row}>
            <View style={styles.rowLabel}>
              <T variant="body" color="muted">
                Reprodução automática
              </T>
              <T variant="caption" color="faint">
                Quando a fila acaba, continua com músicas parecidas
              </T>
            </View>
            <Switch
              value={autoplay}
              onValueChange={changeAutoplay}
              trackColor={{false: palette.surfaceHigh, true: rgba(accent.color, 0.55)}}
              thumbColor={autoplay ? accent.color : palette.textMuted}
            />
          </View>
        </Section>

        <Section title="Celular">
          <View style={styles.row}>
            <T variant="body" color="muted" style={styles.rowLabel}>
              Baixar usando dados móveis
            </T>
            <Switch
              value={allowMobileData}
              onValueChange={setAllowMobileData}
              trackColor={{false: palette.surfaceHigh, true: rgba(accent.color, 0.55)}}
              thumbColor={allowMobileData ? accent.color : palette.textMuted}
            />
          </View>
          <Row
            label="Baixadas no celular"
            value={offlineList.length ? `${offlineList.length} · ${formatBytes(offlineBytes)}` : 'Nenhuma'}
          />
        </Section>

        <Section title="Cor de destaque">
          <View style={styles.swatches}>
            {(Object.keys(accents) as AccentKey[]).map(key => {
              const item = accents[key];
              const selected = item.key === accent.key;
              return (
                <PressableScale key={key} style={styles.swatchItem} onPress={() => setAccent(key)}>
                  <View style={[styles.swatch, {backgroundColor: item.color}, selected ? styles.swatchSelected : null]}>
                    {selected ? <Check size={20} color={item.ink} strokeWidth={3} /> : null}
                  </View>
                  <T variant="caption" color={selected ? 'text' : 'muted'}>
                    {item.name}
                  </T>
                </PressableScale>
              );
            })}
          </View>
        </Section>

        <Section title="App">
          <Row label="Versão" value={APP_VERSION} />
          <UpdateBanner />
        </Section>

        <Button title="Desconectar" variant="danger" icon={LogOut} onPress={logout} style={styles.logout} />

        <View style={styles.about}>
          <Logo size={56} />
          <T variant="caption" color="faint" align="center">
            Escutify · suas playlists, tocando do seu servidor
          </T>
        </View>
      </ScrollView>
    </View>
  );
}

function Section({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <View style={styles.section}>
      <T variant="overline" color="muted" style={styles.sectionTitle}>
        {title}
      </T>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

/** O YouTube costuma barrar IPs de datacenter: mostra se o servidor foi barrado recentemente. */
function YoutubeRow({info}: {info: SystemInfo}) {
  const {youtube} = info;
  const minutes = youtube.last_error_at ? Math.round((Date.now() / 1000 - youtube.last_error_at) / 60) : null;
  const recent = minutes !== null && minutes < 60;
  const value = youtube.fallback_active
    ? `Barrado há ${minutes} min · usando ${youtube.client}`
    : recent
    ? `Barrado há ${minutes} min`
    : 'OK';
  return <Row label="YouTube" value={value} tone={recent ? palette.warning : undefined} />;
}

function Row({label, value, tone, extra}: {label: string; value: string; tone?: string; extra?: React.ReactNode}) {
  return (
    <View style={styles.row}>
      <T variant="body" color="muted" style={styles.rowLabel} numberOfLines={1}>
        {label}
      </T>
      {extra}
      <T variant="label" color={tone ?? 'text'} style={styles.rowValue} numberOfLines={2}>
        {value}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  content: {paddingHorizontal: 16, gap: 22},
  flex: {flex: 1, gap: 2},
  profile: {flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 6},
  badge: {flexDirection: 'row', alignItems: 'center', gap: 5},
  adminLinks: {gap: 10},
  accessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: radius.lg,
    backgroundColor: palette.surface,
  },
  avatar: {width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center'},
  section: {gap: 8},
  sectionTitle: {marginLeft: 4},
  card: {backgroundColor: palette.surface, borderRadius: radius.lg, padding: 14, gap: 12},
  row: {flexDirection: 'row', alignItems: 'center', gap: 10},
  rowLabel: {flex: 1},
  rowValue: {flexShrink: 1, textAlign: 'right', maxWidth: '62%'},
  inlineButton: {alignSelf: 'flex-start'},
  swatches: {flexDirection: 'row', justifyContent: 'space-between'},
  swatchItem: {alignItems: 'center', gap: 6},
  swatch: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center'},
  swatchSelected: {borderWidth: 3, borderColor: rgba('#ffffff', 0.9)},
  logout: {marginTop: 4},
  about: {alignItems: 'center', gap: 8, marginTop: 8},
});
