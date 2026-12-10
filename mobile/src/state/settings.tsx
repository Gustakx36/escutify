import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';

import {configureApi} from '../api/client';
import {clearPersistedResources} from './resources';
import type {Role} from '../api/types';
import {accents, DEFAULT_ACCENT, type Accent, type AccentKey} from '../theme';

const KEYS = {
  token: 'escutify.token',
  accent: 'escutify.accent',
  user: 'escutify.user',
  role: 'escutify.role',
  mobileData: 'escutify.mobileData',
};

interface SettingsValue {
  ready: boolean;
  token: string;
  user: string;
  role: Role;
  isAdmin: boolean;
  accent: Accent;
  connected: boolean;
  /** baixar no celular usando dados móveis sem perguntar */
  allowMobileData: boolean;
  setAllowMobileData(value: boolean): Promise<void>;
  connect(token: string, user: string, role: Role): Promise<void>;
  /** atualiza nome/papel com o que o servidor diz (ex.: virou admin) */
  refreshIdentity(user: string, role: Role): Promise<void>;
  disconnect(): Promise<void>;
  setAccent(key: AccentKey): Promise<void>;
}

const SettingsContext = createContext<SettingsValue | null>(null);

export function SettingsProvider({children}: {children: React.ReactNode}) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState('');
  const [user, setUser] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [accentKey, setAccentKey] = useState<AccentKey>(DEFAULT_ACCENT);
  const [allowMobileData, setMobileData] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.multiGet([KEYS.token, KEYS.accent, KEYS.user, KEYS.role, KEYS.mobileData]);
        const map = Object.fromEntries(stored);
        const nextToken = map[KEYS.token] || '';
        configureApi(nextToken);
        setToken(nextToken);
        setUser(map[KEYS.user] || '');
        setRole(map[KEYS.role] === 'admin' ? 'admin' : 'user');
        setMobileData(map[KEYS.mobileData] === '1');
        const storedAccent = map[KEYS.accent];
        if (storedAccent && storedAccent in accents) {
          setAccentKey(storedAccent as AccentKey);
        }
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const connect = useCallback(async (nextToken: string, nextUser: string, nextRole: Role) => {
    configureApi(nextToken);
    await AsyncStorage.multiSet([
      [KEYS.token, nextToken.trim()],
      [KEYS.user, nextUser],
      [KEYS.role, nextRole],
    ]);
    setToken(nextToken.trim());
    setUser(nextUser);
    setRole(nextRole);
  }, []);

  const refreshIdentity = useCallback(async (nextUser: string, nextRole: Role) => {
    setUser(nextUser);
    setRole(nextRole);
    await AsyncStorage.multiSet([
      [KEYS.user, nextUser],
      [KEYS.role, nextRole],
    ]);
  }, []);

  const disconnect = useCallback(async () => {
    await AsyncStorage.multiRemove([KEYS.token, KEYS.user, KEYS.role]);
    await clearPersistedResources();
    configureApi('');
    setToken('');
    setUser('');
    setRole('user');
  }, []);

  const setAllowMobileData = useCallback(async (value: boolean) => {
    setMobileData(value);
    await AsyncStorage.setItem(KEYS.mobileData, value ? '1' : '0');
  }, []);

  const setAccent = useCallback(async (key: AccentKey) => {
    setAccentKey(key);
    await AsyncStorage.setItem(KEYS.accent, key);
  }, []);

  const value = useMemo<SettingsValue>(
    () => ({
      ready,
      token,
      user,
      role,
      isAdmin: role === 'admin',
      accent: accents[accentKey],
      connected: Boolean(token),
      allowMobileData,
      setAllowMobileData,
      connect,
      refreshIdentity,
      disconnect,
      setAccent,
    }),
    [ready, token, user, role, accentKey, allowMobileData, setAllowMobileData, connect, refreshIdentity, disconnect, setAccent],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  const value = useContext(SettingsContext);
  if (!value) {
    throw new Error('useSettings fora do SettingsProvider');
  }
  return value;
}

export function useAccent(): Accent {
  return useSettings().accent;
}
