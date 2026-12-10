import packageJson from '../../package.json';
import {storeDownloadUrl, storeLatest} from '../api/store';
import {
  addUpdateProgressListener,
  canRequestInstalls,
  downloadAndInstallApk,
  openInstallPermissionSettings,
} from '../native/appUpdate';
import {createStore} from './store';

/**
 * Atualização automática pela loja (app.cutwise.site/escutify): ao abrir e ao voltar
 * para o app consulta /api/latest?platform=mobile; se a versão publicada for MAIOR que a
 * instalada, aparece o aviso com "Atualizar". O APK é baixado pelo módulo nativo (com a
 * chave da loja) e o instalador do Android abre (o Android sempre pede a confirmação e
 * só aceita APK assinado com a mesma chave do app).
 */
export const APP_VERSION: string = packageJson.version;

/** >0 se a > b ("1.10.0" > "1.9.3"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(p => parseInt(p, 10) || 0);
  const pb = b.split('.').map(p => parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const delta = (pa[i] || 0) - (pb[i] || 0);
    if (delta !== 0) {
      return delta;
    }
  }
  return 0;
}

export interface UpdateState {
  available: string | null;
  phase: 'idle' | 'downloading' | 'installing';
  /** 0..1; -1 = tamanho desconhecido */
  progress: number;
}

export const updateStore = createStore<UpdateState>({available: null, phase: 'idle', progress: 0});
let pendingAfterPermission = false;

export async function checkForUpdate(): Promise<void> {
  try {
    const latest = await storeLatest();
    const available = latest.version && compareVersions(latest.version, APP_VERSION) > 0 ? latest.version : null;
    if (updateStore.get().available !== available) {
      updateStore.set(s => ({...s, available}));
    }
  } catch {
    // sem rede: tenta na próxima vez
  }
}

export async function startUpdate(): Promise<'ok' | 'needs-permission' | 'error'> {
  if (updateStore.get().phase !== 'idle') {
    return 'ok';
  }
  if (!(await canRequestInstalls())) {
    pendingAfterPermission = true;
    await openInstallPermissionSettings();
    return 'needs-permission';
  }
  pendingAfterPermission = false;
  updateStore.set(s => ({...s, phase: 'downloading', progress: -1}));
  const remove = addUpdateProgressListener((received, total) =>
    updateStore.set(s => ({...s, progress: total > 0 ? Math.min(1, received / total) : -1})),
  );
  try {
    const latest = await storeLatest();
    if (!latest.download) {
      throw new Error('nenhuma versão publicada na loja');
    }
    await downloadAndInstallApk(storeDownloadUrl(latest.download));
    updateStore.set(s => ({...s, phase: 'installing'}));
    return 'ok';
  } catch {
    updateStore.set(s => ({...s, phase: 'idle'}));
    return 'error';
  } finally {
    remove();
  }
}

/** App voltou ao primeiro plano: retoma depois da permissão ou revalida a versão. */
export async function onAppResumed(): Promise<void> {
  if (pendingAfterPermission && (await canRequestInstalls())) {
    pendingAfterPermission = false;
    startUpdate();
    return;
  }
  if (updateStore.get().phase === 'installing') {
    updateStore.set(s => ({...s, phase: 'idle'}));
  }
  checkForUpdate();
}
