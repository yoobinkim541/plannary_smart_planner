import type { LucideIcon } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { Button } from './controls';
import { Icon } from './icon';
import { Text } from './text';
import { radius, space, useTheme } from './theme';

export function ProgressRing({ value, size = 64, stroke = 6, label }: { value: number; size?: number; stroke?: number; label?: string }) {
  const { colors } = useTheme();
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }} accessibilityLabel={label}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.surface3} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.accent}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
    </View>
  );
}

export function ProgressBar({ value, color, label }: { value: number; color?: string; label?: string }) {
  const { colors } = useTheme();
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{ height: 4, borderRadius: 2, backgroundColor: colors.surface3, overflow: 'hidden' }}
    >
      <View style={{ width: `${clamped * 100}%`, height: '100%', backgroundColor: color ?? colors.accent }} />
    </View>
  );
}

export function LoadingState() {
  const { colors } = useTheme();
  return (
    <View style={styles.center} accessibilityLabel="불러오는 중">
      <ActivityIndicator color={colors.accentInk} />
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: LucideIcon; title: string; body?: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.center}>
      <Icon icon={icon} tone="mute" size={28} />
      <Text variant="bodyLg" weight="semibold" style={{ textAlign: 'center' }}>
        {title}
      </Text>
      {body && (
        <Text variant="small" tone="lo" style={{ textAlign: 'center', maxWidth: 280 }}>
          {body}
        </Text>
      )}
      {action && <Button kind="secondary" label={action.label} onPress={action.onPress} style={{ marginTop: space.sm }} />}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const message = error instanceof Error ? error.message : '불러오지 못했어요.';
  return (
    <View style={styles.center}>
      <Text variant="bodyLg" weight="semibold" style={{ textAlign: 'center' }}>
        불러오지 못했어요
      </Text>
      <Text variant="small" tone="lo" style={{ textAlign: 'center', maxWidth: 300 }}>
        {message}
      </Text>
      <Button kind="secondary" label="다시 시도" onPress={onRetry} style={{ marginTop: space.sm }} />
    </View>
  );
}

/** Native confirm dialog; resolves true when the user picks the confirm button. */
export function confirm({ title, message, confirmLabel, destructive = false }: { title: string; message?: string; confirmLabel: string; destructive?: boolean }) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(title, message, [
      { text: '취소', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

// ── Toast ───────────────────────────────────────────────────────────────────

type ToastKind = 'ok' | 'err';
type ToastState = { id: number; text: string; kind: ToastKind } | null;
const ToastContext = createContext<(text: string, kind?: ToastKind) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<ToastState>(null);
  const [opacity] = useState(() => new Animated.Value(0));
  const seq = useRef(0);

  const show = useCallback((text: string, kind: ToastKind = 'ok') => {
    seq.current += 1;
    setToast({ id: seq.current, text, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setToast((t) => (t?.id === toast.id ? null : t)));
    }, 2600);
    return () => clearTimeout(timer);
  }, [toast, opacity]);

  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && (
        <Animated.View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={[
            styles.toast,
            {
              opacity,
              bottom: insets.bottom + 72,
              backgroundColor: colors.textHi,
            },
          ]}
        >
          <Text variant="small" weight="medium" style={{ color: toast.kind === 'err' ? '#ffb4b6' : colors.bg }}>
            {toast.text}
          </Text>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xxxl, minHeight: 240 },
  toast: {
    position: 'absolute',
    left: space.xl,
    right: space.xl,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
  },
});
