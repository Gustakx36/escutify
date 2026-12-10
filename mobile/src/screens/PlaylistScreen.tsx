import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {
  ArrowDownToLine,
  CircleStop,
  CloudDownload,
  EllipsisVertical,
  ExternalLink,
  Music,
  Pencil,
  SmartphoneNfc,
  Trash2,
} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Alert, Linking, StyleSheet, View} from 'react-native';

import {api} from '../api/client';
import type {PlaylistDetail} from '../api/types';
import {Collection} from '../components/Collection';
import {confirmRemovePlaylist, freedMessage} from '../components/confirm';
import {EmptyState} from '../components/Common';
import {DownloadBar} from '../components/DownloadProgress';
import {IconButton} from '../components/IconButton';
import {PlaylistCover} from '../components/PlaylistCover';
import {usePlaylistSaved} from '../components/PlaylistViews';
import {Sheet, SheetItem} from '../components/Sheet';
import {ProgressRing} from '../components/StatusBadge';
import {T} from '../components/T';
import type {TabStackParamList} from '../navigation/types';
import {markStopped, nudgeLive, seedPlaylists, seedTracks, usePlaylistLive} from '../state/live';
import {downloadToPhone, removeFromPhone, useAnyDownloading, useOfflineCount} from '../state/offline';
import {getResource, invalidate, setResource, useResource} from '../state/resources';
import {useAccent, useSettings} from '../state/settings';
import {askName, toast} from '../state/ui';
import {palette} from '../theme';
import {rgba} from '../utils/color';
import {formatTotal, plural} from '../utils/format';

type Params = TabStackParamList['Playlist'] & {readOnly?: boolean};

/** Playlist da pessoa (abas) ou, só leitura, a de outra pessoa (admin → Acessos). */
export function PlaylistScreen() {
  const route = useRoute<RouteProp<{Playlist: Params}, 'Playlist'>>();
  const navigation = useNavigation();
  const {id, readOnly} = route.params;
  const {isAdmin} = useSettings();
  const key = `playlist:${id}`;
  const {data, error, refreshing, refresh} = useResource<PlaylistDetail>(key, () => api.playlist(id));
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) {
      seedTracks(data.tracks);
      seedPlaylists([data]);
    }
  }, [data]);

  // logo após importar, o servidor ainda busca capas e versões no YouTube: atualiza
  // (só as faixas que mudaram re-renderizam)
  useEffect(() => {
    if (!data?.syncing) {
      return;
    }
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [data?.syncing, refresh]);

  const downloadAll = async () => {
    setMenu(false);
    setBusy(true);
    try {
      const {queued} = await api.downloadPlaylist(id);
      nudgeLive();
      toast(
        queued ? `${plural(queued, 'música entrou', 'músicas entraram')} na fila do servidor` : 'Tudo já está salvo',
        'success',
      );
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const stopDownload = async () => {
    setMenu(false);
    setBusy(true);
    try {
      await api.cancelPlaylistDownload(id);
      markStopped(id);
      nudgeLive();
      toast('Download parado', 'success');
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const rename = async () => {
    setMenu(false);
    if (!data) {
      return;
    }
    const answer = await askName({title: 'Renomear playlist', initial: data.name, confirmLabel: 'Salvar'});
    if (!answer || !('name' in answer)) {
      return;
    }
    try {
      const {name} = await api.renamePlaylist(id, answer.name);
      const current = getResource<PlaylistDetail>(key);
      if (current) {
        setResource(key, {...current, name});
      }
      invalidate('home', 'playlists');
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const remove = () => {
    setMenu(false);
    confirmRemovePlaylist(
      data?.name ?? 'playlist',
      async audio => {
        try {
          const freed = await api.deletePlaylist(id, audio);
          invalidate('home', 'playlists', 'library:');
          toast(freedMessage('Playlist apagada', freed), 'success');
          navigation.goBack();
        } catch (err: any) {
          toast(err.message, 'error');
        }
      },
      isAdmin,
    );
  };

  if (!data) {
    return (
      <View style={styles.center}>
        {error ? (
          <EmptyState
            icon={Music}
            title="Não deu para abrir"
            message={error.message}
            action="Tentar de novo"
            onAction={refresh}
          />
        ) : (
          <ActivityIndicator color={palette.textMuted} size="large" />
        )}
      </View>
    );
  }

  return (
    <>
      <Collection
        source={{type: 'playlist', id, name: data.name}}
        title={data.name}
        color={data.color ?? route.params.color}
        renderCover={size => <PlaylistCover playlist={data} size={size} radius={10} />}
        tracks={data.tracks}
        refreshing={refreshing}
        onRefresh={refresh}
        topRight={
          readOnly ? undefined : <IconButton icon={EllipsisVertical} onPress={() => setMenu(true)} label="Mais opções" />
        }
        meta={<PlaylistMeta playlist={data} />}
        actions={
          readOnly ? undefined : (
            <>
              <DownloadButton playlist={data} busy={busy} onStart={downloadAll} onStop={stopDownload} />
              <PhoneButton playlist={data} />
            </>
          )
        }
      />
      <Sheet visible={menu} onClose={() => setMenu(false)}>
        <SheetItem icon={Pencil} label="Renomear" onPress={rename} />
        <MenuDownloadItem playlist={data} onStart={downloadAll} onStop={stopDownload} />
        <MenuPhoneItem playlist={data} onDone={() => setMenu(false)} />
        {data.source_url ? (
          <SheetItem
            icon={ExternalLink}
            label={data.source === 'youtube' ? 'Abrir no YouTube Music' : 'Abrir no Spotify'}
            onPress={() => {
              setMenu(false);
              Linking.openURL(data.source_url!);
            }}
          />
        ) : null}
        <SheetItem icon={Trash2} label="Apagar playlist" color={palette.danger} onPress={remove} />
      </Sheet>
    </>
  );
}

/** Dono, total e — só enquanto o servidor baixa — a barra de progresso. */
function PlaylistMeta({playlist}: {playlist: PlaylistDetail}) {
  const accent = useAccent();
  return (
    <>
      <View style={styles.owner}>
        <View style={[styles.avatar, {backgroundColor: accent.color}]}>
          <T variant="overline" color={accent.ink} style={styles.avatarText}>
            {(playlist.owner ?? '?')[0]}
          </T>
        </View>
        <T variant="label">{playlist.owner ?? 'Você'}</T>
      </View>
      <T variant="caption" color="muted">
        {plural(playlist.track_count, 'música', 'músicas')} · {formatTotal(playlist.duration_ms)}
      </T>
      <DownloadBar playlist={playlist} />
    </>
  );
}

/** ☁ salvar tudo no servidor ↔ ■ parar, conforme a fila no servidor (tempo real). */
function DownloadButton({
  playlist,
  busy,
  onStart,
  onStop,
}: {
  playlist: PlaylistDetail;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const accent = useAccent();
  const live = usePlaylistLive(playlist);
  const saved = usePlaylistSaved(playlist);
  if (live.queued > 0) {
    return <IconButton icon={CircleStop} color={accent.color} onPress={onStop} disabled={busy} label="Parar download" />;
  }
  return (
    <IconButton
      icon={CloudDownload}
      color={saved.server ? accent.color : palette.textMuted}
      onPress={onStart}
      disabled={busy}
      label={saved.server ? 'Tudo salvo no servidor' : 'Salvar tudo no servidor'}
    />
  );
}

/** ⤓ baixar a playlist inteira no celular (anel enquanto baixa; na cor de destaque quando completa). */
function PhoneButton({playlist}: {playlist: PlaylistDetail}) {
  const accent = useAccent();
  const {allowMobileData} = useSettings();
  const ids = useMemo(() => playlist.tracks.filter(t => t.status !== 'unavailable').map(t => t.id), [playlist.tracks]);
  const onPhone = useOfflineCount(ids);
  const downloading = useAnyDownloading(ids);
  const complete = ids.length > 0 && onPhone >= ids.length;

  const press = () => {
    if (complete) {
      Alert.alert('Remover do celular?', `As ${ids.length} músicas desta playlist saem do celular.`, [
        {text: 'Cancelar', style: 'cancel'},
        {text: 'Remover', style: 'destructive', onPress: () => removeFromPhone(ids)},
      ]);
      return;
    }
    downloadToPhone(playlist.tracks, allowMobileData).then(queued => {
      if (queued) {
        toast(`Baixando ${plural(queued, 'música', 'músicas')} no celular`, 'success');
      }
    });
  };

  if (downloading) {
    return (
      <View style={styles.ringButton}>
        <ProgressRing size={26} progress={ids.length ? onPhone / ids.length : 0} color={accent.color} track={rgba(accent.color, 0.18)} stroke={3} />
      </View>
    );
  }
  return (
    <IconButton
      icon={ArrowDownToLine}
      color={complete ? accent.color : palette.textMuted}
      onPress={press}
      label={complete ? 'Remover do celular' : 'Baixar no celular'}
    />
  );
}

function MenuDownloadItem({
  playlist,
  onStart,
  onStop,
}: {
  playlist: PlaylistDetail;
  onStart: () => void;
  onStop: () => void;
}) {
  const live = usePlaylistLive(playlist);
  if (live.queued > 0) {
    return (
      <SheetItem
        icon={CircleStop}
        label="Parar download no servidor"
        hint={`${plural(live.queued, 'música', 'músicas')} ainda na fila`}
        onPress={onStop}
      />
    );
  }
  return <SheetItem icon={CloudDownload} label="Salvar tudo no servidor" onPress={onStart} />;
}

function MenuPhoneItem({playlist, onDone}: {playlist: PlaylistDetail; onDone: () => void}) {
  const {allowMobileData} = useSettings();
  const ids = useMemo(() => playlist.tracks.map(t => t.id), [playlist.tracks]);
  const onPhone = useOfflineCount(ids);
  if (onPhone > 0) {
    return (
      <SheetItem
        icon={SmartphoneNfc}
        label="Remover do celular"
        hint={`${plural(onPhone, 'música baixada', 'músicas baixadas')} no celular`}
        onPress={() => {
          onDone();
          removeFromPhone(ids);
        }}
      />
    );
  }
  return (
    <SheetItem
      icon={ArrowDownToLine}
      label="Baixar no celular"
      onPress={() => {
        onDone();
        downloadToPhone(playlist.tracks, allowMobileData);
      }}
    />
  );
}

const styles = StyleSheet.create({
  center: {flex: 1, backgroundColor: palette.bg, alignItems: 'center', justifyContent: 'center'},
  owner: {flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4},
  avatar: {width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center'},
  avatarText: {fontSize: 11, letterSpacing: 0},
  ringButton: {width: 40, height: 40, alignItems: 'center', justifyContent: 'center'},
});
