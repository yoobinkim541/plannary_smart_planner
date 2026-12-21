import type { LucideIcon } from 'lucide-react-native';
import { iconSize, iconStroke, useTheme } from './theme';

type Tone = 'hi' | 'md' | 'lo' | 'mute' | 'accent' | 'err' | 'onAccent';

/** Lucide icons at one size and stroke; color follows a text role so icons never carry their own hue. */
export function Icon({ icon: Glyph, tone = 'lo', size = iconSize, color }: { icon: LucideIcon; tone?: Tone; size?: number; color?: string }) {
  const { colors } = useTheme();
  const fill = color ?? {
    hi: colors.textHi,
    md: colors.textMd,
    lo: colors.textLo,
    mute: colors.textMute,
    accent: colors.accentInk,
    err: colors.err,
    onAccent: colors.onAccent,
  }[tone];
  return <Glyph size={size} strokeWidth={iconStroke} color={fill} />;
}
