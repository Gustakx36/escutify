export const palette = {
  bg: '#050706',
  bgRaised: '#0B0F0D',
  surface: '#111613',
  surfaceHigh: '#182019',
  surfacePressed: '#212a24',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.14)',
  text: '#F1F6F2',
  textMuted: '#A0ABA4',
  textFaint: '#5F6A63',
  danger: '#FF5D6C',
  warning: '#FFC145',
  white: '#FFFFFF',
  black: '#000000',
};

export type AccentKey = 'neon' | 'lima' | 'violeta' | 'coral' | 'ciano';

export interface Accent {
  key: AccentKey;
  name: string;
  /** cor principal (botões, destaques, tag "salva") */
  color: string;
  /** versão escura para gradientes */
  deep: string;
  /** texto sobre a cor principal */
  ink: string;
}

// "neon" é o verde do logo (#66EA76) puxado para o lima elétrico
export const accents: Record<AccentKey, Accent> = {
  neon: {key: 'neon', name: 'Escutify', color: '#62F27A', deep: '#17652D', ink: '#03140A'},
  lima: {key: 'lima', name: 'Lima', color: '#C6FF3D', deep: '#56740F', ink: '#121A02'},
  violeta: {key: 'violeta', name: 'Violeta', color: '#A98BFF', deep: '#4A31A8', ink: '#120A2C'},
  coral: {key: 'coral', name: 'Coral', color: '#FF7A59', deep: '#93311A', ink: '#2A0B03'},
  ciano: {key: 'ciano', name: 'Ciano', color: '#3DD9F5', deep: '#0F6677', ink: '#03191E'},
};

export const DEFAULT_ACCENT: AccentKey = 'neon';

export const fonts = {
  display: 'SpaceGrotesk-Bold',
  displayMedium: 'SpaceGrotesk-Medium',
  regular: 'Inter-Regular',
  medium: 'Inter-Medium',
  semibold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
};

export const radius = {xs: 4, sm: 6, md: 10, lg: 16, xl: 24, pill: 999};

/** altura da barra de abas + mini player, para o conteúdo não ficar por baixo */
export const TAB_BAR_HEIGHT = 64;
export const MINI_PLAYER_HEIGHT = 64;
