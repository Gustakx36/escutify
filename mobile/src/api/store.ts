import {STORE_KEY} from './storeKey';

/** Loja de apps: a atualização do Android vem daqui (não manda o login do Escutify). */
export const STORE = 'https://app.cutwise.site/escutify';

export interface StoreLatest {
  version?: string | null;
  sha256?: string | null;
  download?: string | null;
}

export async function storeLatest(): Promise<StoreLatest> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(`${STORE}/api/latest?platform=mobile`, {signal: ctrl.signal});
    if (!r.ok) {
      throw new Error(`loja respondeu ${r.status}`);
    }
    return (await r.json()) as StoreLatest;
  } finally {
    clearTimeout(timer);
  }
}

/** Endereço do APK com a chave da loja. */
export function storeDownloadUrl(download: string): string {
  return `${download}?k=${encodeURIComponent(STORE_KEY)}`;
}
