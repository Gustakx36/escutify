import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { BrowserRouter } from "react-router-dom";

import { api } from "./api/client";
import { LastPlayedCover, LikedCover } from "./components/covers";
import { AppLayout } from "./components/Layout";
import { CreatePlaylistScreen, GlobalSheets, ToastHost } from "./components/overlays";
import { PlayerLayer } from "./components/PlayerLayer";
import { AccessScreen, PersonScreen } from "./screens/AccessScreen";
import { ArtistScreen } from "./screens/ArtistScreen";
import { CatalogPlaylistScreen } from "./screens/CatalogPlaylistScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { ImportScreen } from "./screens/ImportScreen";
import { LibraryScreen } from "./screens/LibraryScreen";
import { PlaylistScreen, TrackListScreen } from "./screens/PlaylistScreen";
import { RadioScreen } from "./screens/RadioScreen";
import { SearchScreen } from "./screens/SearchScreen";
import { InstallPrompt } from "./components/InstallPrompt";
import { OfflineScreen } from "./screens/OfflineScreen";
import { DownloadQueueScreen } from "./screens/DownloadQueueScreen";
import { offlineEnabled } from "./state/offline";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SetupScreen } from "./screens/SetupScreen";
import { startLiveSync, stopLiveSync } from "./state/live";
import { PlayerProvider } from "./state/player";
import { SettingsProvider, useSettings } from "./state/settings";
import { UiProvider } from "./state/ui";

function LiveSync() {
  useEffect(() => {
    startLiveSync();
    return () => stopLiveSync();
  }, []);
  return null;
}

function LikedRoute() {
  return (
    <TrackListScreen
      title="Músicas curtidas"
      kind="liked"
      cover={<LikedCover size={220} radius={12} />}
      fetchTracks={api.likes}
    />
  );
}

function LastRoute() {
  return (
    <TrackListScreen
      title="Últimas tocadas"
      kind="last"
      color="#24302b"
      cover={<LastPlayedCover size={220} radius={12} />}
      fetchTracks={api.lastPlayed}
    />
  );
}

function MainRoutes() {
  const { connected, ready, isAdmin } = useSettings();
  if (!ready) return <div className="stage" />;
  if (!connected) return <SetupScreen />;

  return (
    <PlayerProvider>
      <UiProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<HomeScreen />} />
            <Route path="/buscar" element={<SearchScreen />} />
            <Route path="/biblioteca" element={<LibraryScreen />} />
            <Route path="/playlist/:id" element={<PlaylistScreen />} />
            <Route path="/curtidas" element={<LikedRoute />} />
            <Route path="/ultimas" element={<LastRoute />} />
            <Route path="/catalog/:id" element={<CatalogPlaylistScreen />} />
            <Route path="/artista/:id" element={<ArtistScreen />} />
            <Route path="/radio/:id" element={<RadioScreen />} />
            <Route path="/ajustes" element={<SettingsScreen />} />
            {offlineEnabled ? <Route path="/baixadas" element={<OfflineScreen />} /> : null}
            <Route path="/importar" element={<ImportScreen />} />
            <Route path="/criar" element={<CreatePlaylistScreen />} />
            {isAdmin ? <Route path="/acessos" element={<AccessScreen />} /> : null}
            {isAdmin ? <Route path="/fila-downloads" element={<DownloadQueueScreen />} /> : null}
            {isAdmin ? <Route path="/pessoa/:name" element={<PersonScreen />} /> : null}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <LiveSync />
        <PlayerLayer />
        <ToastHost />
        <GlobalSheets />
        <InstallPrompt />
      </UiProvider>
    </PlayerProvider>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <BrowserRouter>
        <MainRoutes />
      </BrowserRouter>
    </SettingsProvider>
  );
}
