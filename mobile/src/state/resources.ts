import AsyncStorage from '@react-native-async-storage/async-storage';
import {useCallback, useEffect, useSyncExternalStore} from 'react';

import {ApiError} from '../api/client';
import {createStore} from './store';

/**
 * Cache simples de dados da API por chave ('home', 'playlist:<id>', …):
 * mostra o que já tem na hora e revalida em segundo plano, como um SWR mínimo.
 *
 * Ao revalidar, os objetos que não mudaram são reaproveitados (mesma referência):
 * linhas memorizadas (ex.: faixas) só re-renderizam se o conteúdo delas mudou.
 */
interface Entry {
  data?: unknown;
  error?: ApiError;
  loading: boolean;
  fetchedAt: number;
}

const EMPTY: Entry = {loading: false, fetchedAt: 0};
const entries = createStore<Record<string, Entry>>({});
const fetchers = new Map<string, () => Promise<unknown>>();
const inFlight = new Map<string, Promise<void>>();
const mounted = new Map<string, number>();
const STALE_MS = 4000;
/**
 * Chaves "da sessão" (ex.: página de artista, que consulta o YouTube Music): busca
 * uma vez, quando a tela abre, e guarda só na memória — voltar à tela não refaz a
 * chamada. Só "puxar para atualizar"/"Tentar de novo" buscam outra vez.
 */
const sessionKeys = new Set<string>();

// Guardado no celular: sem internet o app abre com a última versão de cada tela.
const PERSIST_PREFIX = 'escutify.cache.';
const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();
const hydrated = new Set<string>();

function persistable(key: string): boolean {
  return !key.startsWith('admin:') && key !== 'system' && !sessionKeys.has(key);
}

function persistLater(key: string, data: unknown) {
  if (!persistable(key)) {
    return;
  }
  const pending = persistTimers.get(key);
  if (pending) {
    clearTimeout(pending);
  }
  persistTimers.set(
    key,
    setTimeout(() => {
      persistTimers.delete(key);
      AsyncStorage.setItem(PERSIST_PREFIX + key, JSON.stringify(data)).catch(() => undefined);
    }, 800),
  );
}

async function hydrate(key: string) {
  if (hydrated.has(key) || !persistable(key)) {
    return;
  }
  hydrated.add(key);
  if (entries.get()[key]?.data !== undefined) {
    return;
  }
  try {
    const raw = await AsyncStorage.getItem(PERSIST_PREFIX + key);
    if (raw && entries.get()[key]?.data === undefined) {
      patch(key, {data: JSON.parse(raw)});
    }
  } catch {
    // cache ilegível: segue sem ele
  }
}

/** Ao sair da conta: apaga o que foi guardado das telas. */
export async function clearPersistedResources() {
  entries.set({});
  hydrated.clear();
  const keys = (await AsyncStorage.getAllKeys()).filter(k => k.startsWith(PERSIST_PREFIX));
  await AsyncStorage.multiRemove(keys);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Devolve `next`, mas reaproveitando as partes iguais de `prev`. */
export function reconcile<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) {
    return prev;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    // listas de itens com id (faixas, playlists): casa por id, não por posição
    const byId = new Map<unknown, unknown>();
    for (const item of prev) {
      if (isPlainObject(item) && 'id' in item) {
        byId.set(item.id, item);
      }
    }
    let changed = prev.length !== next.length;
    const out = next.map((item, i) => {
      const before = isPlainObject(item) && 'id' in item ? byId.get(item.id) : prev[i];
      const merged = reconcile(before, item);
      if (merged !== prev[i]) {
        changed = true;
      }
      return merged;
    });
    return (changed ? out : prev) as T;
  }
  if (isPlainObject(prev) && isPlainObject(next)) {
    const keys = Object.keys(next);
    let changed = keys.length !== Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      out[key] = reconcile(prev[key], next[key]);
      if (out[key] !== prev[key]) {
        changed = true;
      }
    }
    return (changed ? out : prev) as T;
  }
  return next;
}

function patch(key: string, value: Partial<Entry>) {
  entries.set(state => ({...state, [key]: {...(state[key] ?? EMPTY), ...value}}));
}

export function load(key: string, force = false): Promise<void> {
  const fetcher = fetchers.get(key);
  if (!fetcher) {
    return Promise.resolve();
  }
  const current = entries.get()[key];
  const fresh = sessionKeys.has(key)
    ? current?.data !== undefined
    : !!current && Date.now() - current.fetchedAt < STALE_MS;
  if (!force && fresh) {
    return Promise.resolve();
  }
  const running = inFlight.get(key);
  if (running) {
    return running;
  }
  patch(key, {loading: true});
  const promise = fetcher()
    .then(data => {
      patch(key, {
        data: reconcile(entries.get()[key]?.data, data),
        error: undefined,
        loading: false,
        fetchedAt: Date.now(),
      });
      persistLater(key, data);
    })
    .catch(err =>
      patch(key, {
        error: err instanceof ApiError ? err : new ApiError('error', String(err?.message ?? err)),
        loading: false,
      }),
    )
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

export function setResource<T>(key: string, data: T) {
  patch(key, {data: reconcile(entries.get()[key]?.data, data), error: undefined, fetchedAt: Date.now()});
  persistLater(key, data);
}

export function getResource<T>(key: string): T | undefined {
  return entries.get()[key]?.data as T | undefined;
}

/** Recarrega na hora o que está na tela; o resto recarrega quando voltar a aparecer. */
export function invalidate(...prefixes: string[]) {
  for (const key of Object.keys(entries.get())) {
    if (!prefixes.some(prefix => key.startsWith(prefix))) {
      continue;
    }
    if (mounted.get(key)) {
      load(key, true);
    } else {
      patch(key, {fetchedAt: 0});
    }
  }
}

export function useResource<T>(key: string, fetcher: () => Promise<T>, options: {session?: boolean} = {}) {
  fetchers.set(key, fetcher);
  if (options.session) {
    sessionKeys.add(key);
  }
  const entry = useSyncExternalStore(entries.subscribe, () => entries.get()[key] ?? EMPTY);

  useEffect(() => {
    mounted.set(key, (mounted.get(key) ?? 0) + 1);
    hydrate(key).then(() => load(key));
    return () => {
      mounted.set(key, (mounted.get(key) ?? 1) - 1);
    };
  }, [key]);

  const refresh = useCallback(() => load(key, true), [key]);

  return {
    data: entry.data as T | undefined,
    error: entry.error,
    loading: entry.loading && entry.data === undefined,
    refreshing: entry.loading && entry.data !== undefined,
    refresh,
  };
}
