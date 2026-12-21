// Design tokens shared with the web app (redesign/src/styles/tokens.css): graphite neutrals, the logo's teal as the
// single accent, paper colors only on sticky notes. Direction: calm, exact, a little warm — a student's desk.
import { useColorScheme } from 'react-native';

export type Palette = {
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
  border: string;
  borderStrong: string;
  textHi: string;
  textMd: string;
  textLo: string;
  textMute: string;
  accent: string;
  /** Accent used as text or ink on the background (meets 4.5:1). */
  accentInk: string;
  accentSoft: string;
  onAccent: string;
  ok: string;
  warn: string;
  err: string;
  errSoft: string;
  overlay: string;
};

const dark: Palette = {
  bg: '#121415',
  surface: '#17191b',
  surface2: '#1d2022',
  surface3: '#24282a',
  border: 'rgba(236,239,240,0.08)',
  borderStrong: 'rgba(236,239,240,0.14)',
  textHi: '#eceff0',
  textMd: '#c4c9cc',
  textLo: '#969da2',
  textMute: '#80878c',
  accent: '#0f7a6a',
  accentInk: '#4cc3a8',
  accentSoft: 'rgba(76,195,168,0.12)',
  onAccent: '#ffffff',
  ok: '#4cc38a',
  warn: '#e0a84a',
  err: '#e5484d',
  errSoft: 'rgba(229,72,77,0.12)',
  overlay: 'rgba(0,0,0,0.55)',
};

const light: Palette = {
  bg: '#f7f7f6',
  surface: '#ffffff',
  surface2: '#f3f4f3',
  surface3: '#eaeceb',
  border: 'rgba(23,25,26,0.09)',
  borderStrong: 'rgba(23,25,26,0.16)',
  textHi: '#17191a',
  textMd: '#3d4245',
  textLo: '#5f666a',
  textMute: '#757c80',
  accent: '#0f7a6a',
  accentInk: '#0b5f53',
  accentSoft: 'rgba(15,122,106,0.10)',
  onAccent: '#ffffff',
  ok: '#16a34a',
  warn: '#b7791f',
  err: '#dc2626',
  errSoft: 'rgba(220,38,38,0.08)',
  overlay: 'rgba(0,0,0,0.35)',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14, xl: 18, pill: 999 } as const;
/** Size / line height pairs. Hierarchy comes from size and color; weights stay at 400, 500 and 600. */
export const type = {
  caption: { fontSize: 12, lineHeight: 16 },
  small: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 15, lineHeight: 22 },
  bodyLg: { fontSize: 17, lineHeight: 24 },
  title: { fontSize: 22, lineHeight: 28 },
  display: { fontSize: 28, lineHeight: 34 },
} as const;
export const weight = { regular: '400', medium: '500', semibold: '600' } as const;
export const iconSize = 20;
export const iconStroke = 1.75;

/** Sticky-note paper, same as the web board (.note-*). Text on them is always dark. */
export const NOTE_COLORS = {
  yellow: '#fef3c7',
  pink: '#fbcfe8',
  blue: '#bfdbfe',
  green: '#bbf7d0',
  purple: '#ddd6fe',
  orange: '#fed7aa',
  mint: '#99f6e4',
} as const;
export type NoteColor = keyof typeof NOTE_COLORS;
export const NOTE_INK = '#1f2328';

export const PRIORITY_COLORS = { high: '#e5484d', medium: '#d4a03a', low: '#6b9bd1' } as const;

export function useTheme() {
  const scheme = useColorScheme();
  const isDark = scheme !== 'light';
  return { colors: isDark ? dark : light, isDark };
}

export const palettes = { dark, light };
