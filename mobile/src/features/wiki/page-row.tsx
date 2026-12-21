import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { WikiPage } from '@/lib/types';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

export const DEFAULT_PAGE_ICON = '📄';
const INDENT = 16;
const CHEVRON = 28;

/**
 * A wiki page in a list. With `onToggle` the row keeps a chevron column (empty for pages without children) so titles
 * line up at each depth.
 */
export const PageRow = memo(function PageRow({
  page, depth = 0, childCount, expanded = false, subtitle, onPress, onToggle, first = false,
}: {
  page: WikiPage;
  depth?: number;
  childCount: number;
  expanded?: boolean;
  subtitle?: string;
  onPress: (page: WikiPage) => void;
  onToggle?: (page: WikiPage, expanded: boolean) => void;
  first?: boolean;
}) {
  const { colors } = useTheme();
  const title = page.title || '제목 없음';
  return (
    <Pressable
      onPress={() => onPress(page)}
      accessibilityRole="button"
      accessibilityLabel={childCount ? `${title}, 하위 페이지 ${childCount}개` : title}
      style={({ pressed }) => [
        styles.row,
        { paddingLeft: space.xl + depth * INDENT, backgroundColor: pressed ? colors.surface2 : 'transparent' },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
      ]}
    >
      {onToggle &&
        (childCount > 0 ? (
          <Pressable
            onPress={() => onToggle(page, expanded)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={expanded ? `${title} 접기` : `${title} 펼치기`}
            accessibilityState={{ expanded }}
            style={({ pressed }) => [styles.chevron, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Icon icon={expanded ? ChevronDown : ChevronRight} tone="lo" size={18} />
          </Pressable>
        ) : (
          <View style={styles.chevron} />
        ))}
      <Text variant="bodyLg" style={styles.icon} importantForAccessibility="no">
        {page.icon || DEFAULT_PAGE_ICON}
      </Text>
      <View style={styles.text}>
        <Text variant="body" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="mute" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {childCount > 0 && (
        <Text variant="small" tone="mute">
          {`하위 ${childCount}`}
        </Text>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.xl, paddingVertical: space.sm },
  chevron: { width: CHEVRON, height: CHEVRON, alignItems: 'center', justifyContent: 'center', marginLeft: -space.xs },
  icon: { width: 24, textAlign: 'center' },
  text: { flex: 1, gap: 2 },
});
