import type { LucideIcon } from 'lucide-react-native';
import { forwardRef, type ReactNode } from 'react';
import {
  ActivityIndicator, Pressable, StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type TextInputProps, type ViewStyle,
} from 'react-native';
import { Icon } from './icon';
import { FONT_FAMILY, Text } from './text';
import { radius, space, type as typeScale, useTheme } from './theme';

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label, onPress, kind = 'primary', icon, loading = false, disabled = false, style, accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
}) {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  const bg = { primary: colors.accent, secondary: colors.surface2, ghost: 'transparent', danger: colors.errSoft }[kind];
  const fg = { primary: colors.onAccent, secondary: colors.textHi, ghost: colors.accentInk, danger: colors.err }[kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: inactive ? 0.5 : pressed ? 0.75 : 1 },
        kind === 'secondary' && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon && <Icon icon={icon} color={fg} size={18} />}
          <Text variant="body" weight="semibold" style={{ color: fg }}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({
  icon, label, onPress, tone = 'lo', disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  tone?: 'hi' | 'lo' | 'accent' | 'err';
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      <Icon icon={icon} tone={tone} />
    </Pressable>
  );
}

type FieldProps = TextInputProps & { label?: string; error?: string | null; hint?: string };

export const TextField = forwardRef<TextInputInstance, FieldProps>(function TextField({ label, error, hint, style, multiline, ...rest }, ref) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: space.xs }}>
      {label && (
        <Text variant="small" tone="md" weight="medium">
          {label}
        </Text>
      )}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.textMute}
        selectionColor={colors.accentInk}
        cursorColor={colors.accentInk}
        multiline={multiline}
        accessibilityLabel={label ?? rest.placeholder}
        {...rest}
        style={[
          styles.input,
          typeScale.body,
          {
            fontFamily: FONT_FAMILY,
            color: colors.textHi,
            backgroundColor: colors.surface2,
            borderColor: error ? colors.err : colors.border,
            minHeight: multiline ? 96 : 48,
            textAlignVertical: multiline ? 'top' : 'center',
          },
          style,
        ]}
      />
      {error ? (
        <Text variant="small" tone="err" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="mute">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

/** Single-choice row of options (filters, priority). */
export function Segmented<T extends string>({
  options, value, onChange, accessibilityLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={accessibilityLabel} style={[styles.segmented, { backgroundColor: colors.surface2 }]}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[styles.segment, selected && { backgroundColor: colors.surface3 }]}
          >
            <Text variant="small" weight={selected ? 'semibold' : 'medium'} tone={selected ? 'hi' : 'lo'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, selected = false, onPress, leading }: { label: string; selected?: boolean; onPress?: () => void; leading?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityState={{ selected }}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.accentSoft : colors.surface2,
          borderColor: selected ? colors.accentInk : colors.border,
        },
      ]}
    >
      {leading}
      <Text variant="small" weight="medium" tone={selected ? 'accent' : 'md'}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Grouped list section: a heading, then rows separated by hairlines. */
export function ListSection({ title, tone = 'hi', children, footer }: { title?: string; tone?: 'hi' | 'err'; children: ReactNode; footer?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      {title && (
        <Text variant="body" weight="semibold" tone={tone} accessibilityRole="header" style={{ paddingHorizontal: space.xl }}>
          {title}
        </Text>
      )}
      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        {children}
      </View>
      {footer && (
        <Text variant="small" tone="mute" style={{ paddingHorizontal: space.xl }}>
          {footer}
        </Text>
      )}
    </View>
  );
}

export function ListRow({
  title, subtitle, icon, trailing, onPress, destructive = false, accessibilityLabel, first = false,
}: {
  title: string;
  subtitle?: string | null;
  icon?: LucideIcon;
  trailing?: ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  accessibilityLabel?: string;
  first?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? colors.surface2 : 'transparent' },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
      ]}
    >
      {icon && <Icon icon={icon} tone={destructive ? 'err' : 'lo'} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" tone={destructive ? 'err' : 'hi'}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="lo" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.md },
  segmented: { flexDirection: 'row', borderRadius: radius.md, padding: 3, gap: 2 },
  segment: { flex: 1, minHeight: 36, borderRadius: radius.md - 3, alignItems: 'center', justifyContent: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xl, paddingVertical: space.md },
});
