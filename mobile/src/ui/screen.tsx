import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, View, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './text';
import { space, useTheme } from './theme';

/** Large title at the top-left of a tab screen; it scrolls away with the content. */
export function LargeTitle({ title, subtitle, actions }: { title: string; subtitle?: string | null; actions?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.lg, gap: space.md }}>
      <View style={{ flex: 1, gap: space.xs }}>
        <Text variant="display" weight="semibold" accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text variant="body" tone="lo">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actions ? <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: -2 }}>{actions}</View> : null}
    </View>
  );
}

/** Scrollable tab screen with the top safe area, pull-to-refresh and room for the tab bar. */
export function TabScreen({
  children, refreshing, onRefresh, ...rest
}: ScrollViewProps & { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xxxl * 2 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accentInk} colors={[colors.accent]} progressBackgroundColor={colors.surface} />
        ) : undefined
      }
      {...rest}
    >
      {children}
    </ScrollView>
  );
}
