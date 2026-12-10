import type {Track} from '../api/types';
import type {PlaySource} from '../player';
import {createStore} from './store';

/** Folha de ações de uma faixa (curtir, tocar a seguir, trocar versão…), uma só no app. */
export const trackActions = createStore<{track: Track; source: PlaySource} | null>(null);

export function openTrackActions(track: Track, source: PlaySource) {
  trackActions.set({track, source});
}

export type ToastTone = 'info' | 'success' | 'error';
export const toasts = createStore<{id: number; message: string; tone: ToastTone} | null>(null);
let toastId = 0;

export function toast(message: string, tone: ToastTone = 'info') {
  toastId += 1;
  toasts.set({id: toastId, message, tone});
}

/** Menu do "+": criar playlist ou importar por link. */
export const addMenu = createStore(false);
/** Folha de criar playlist (nome + ícone). */
export const createPlaylistSheet = createStore(false);

/** Pergunta de nome (nome repetido ou renomear), respondida pela NamePromptSheet. */
export type NameAnswer = {name: string} | {keep: true} | null;
export interface NamePrompt {
  title: string;
  initial: string;
  confirmLabel: string;
  /** mostra "Manter nome igual" (nome repetido) */
  keepLabel?: string;
  resolve: (answer: NameAnswer) => void;
}
export const namePrompt = createStore<NamePrompt | null>(null);

export function askName(options: Omit<NamePrompt, 'resolve'>): Promise<NameAnswer> {
  return new Promise(resolve => namePrompt.set({...options, resolve}));
}
