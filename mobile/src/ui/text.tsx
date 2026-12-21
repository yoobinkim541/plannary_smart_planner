import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { type as typeScale, useTheme, weight as weights, type Palette } from './theme';

export const FONT_FAMILY = 'Pretendard';

export type TextVariant = keyof typeof typeScale;
export type TextTone = 'hi' | 'md' | 'lo' | 'mute' | 'accent' | 'err' | 'onAccent';

const toneColor = (c: Palette, tone: TextTone) =>
  ({ hi: c.textHi, md: c.textMd, lo: c.textLo, mute: c.textMute, accent: c.accentInk, err: c.err, onAccent: c.onAccent })[tone];

type Props = TextProps & {
  variant?: TextVariant;
  tone?: TextTone;
  weight?: keyof typeof weights;
  style?: TextStyle | TextStyle[];
};

/** All app text. Pretendard is embedded at build time (app.config.ts → expo-font); sizes follow the system font scale. */
export function Text({ variant = 'body', tone = 'hi', weight = 'regular', style, ...rest }: Props) {
  const { colors } = useTheme();
  return (
    <RNText
      {...rest}
      style={[
        { fontFamily: FONT_FAMILY, color: toneColor(colors, tone), fontWeight: weights[weight] },
        typeScale[variant],
        style,
      ]}
    />
  );
}
