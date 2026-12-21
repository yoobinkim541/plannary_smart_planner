import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react-native';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import { IconButton, ListRow } from '@/ui/controls';
import { ErrorState, LoadingState } from '@/ui/feedback';
import { Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';
import { savedAtLabel } from './format';

/** Saved versions of a page, newest first. The server keeps the last 50. */
export function RevisionsSheet({ pageId, visible, onClose }: { pageId: string; visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const revisions = useQuery({ queryKey: queryKeys.revisions(pageId), queryFn: () => api.wikiRevisions(pageId), enabled: visible });

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityRole="button" accessibilityLabel="닫기" />
      <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.header}>
          <Text variant="bodyLg" weight="semibold" accessibilityRole="header" style={styles.flex}>
            버전 기록
          </Text>
          <IconButton icon={X} label="닫기" onPress={onClose} />
        </View>
        {revisions.isPending ? (
          <LoadingState />
        ) : revisions.isError ? (
          <ErrorState error={revisions.error} onRetry={() => revisions.refetch()} />
        ) : (
          <FlatList
            data={revisions.data}
            keyExtractor={(r) => r.id}
            renderItem={({ item, index }) => (
              <ListRow
                first={index === 0}
                title={savedAtLabel(item.savedAt)}
                subtitle={`${item.authorName || '이름 없음'}, 블록 ${item.blocks.length}개`}
              />
            )}
            ListEmptyComponent={
              <Text variant="body" tone="lo" style={styles.empty}>
                아직 저장된 버전이 없어요. 내용을 고치면 저장할 때마다 여기에 남아요.
              </Text>
            }
            ListFooterComponent={
              revisions.data.length ? (
                <Text variant="small" tone="mute" style={styles.footer}>
                  최근 50개 버전까지 보관해요.
                </Text>
              ) : undefined
            }
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '75%',
    minHeight: 280,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: space.sm,
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.xl, paddingRight: space.sm, minHeight: 52 },
  empty: { paddingHorizontal: space.xl, paddingVertical: space.xxl },
  footer: { paddingHorizontal: space.xl, paddingTop: space.md },
});
