import { useRouter } from 'expo-router';
import { Plus, StickyNote } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View, useWindowDimensions, type ListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { masonryRows, NOTE_GAP, NOTE_PADDING, sortNotesNewestFirst, type MasonryRow } from '@/features/notes/board';
import { NoteCard } from '@/features/notes/note-card';
import { useNotes } from '@/lib/data';
import { EmptyState, ErrorState, LoadingState } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { LargeTitle } from '@/ui/screen';
import { space, useTheme } from '@/ui/theme';

const FAB_SIZE = 56;

const renderRow: ListRenderItem<MasonryRow> = ({ item }) => (
  <View style={styles.row}>
    <View style={styles.column}>
      {item.left.map((n) => (
        <NoteCard key={n.id} note={n} />
      ))}
    </View>
    <View style={styles.column}>
      {item.right.map((n) => (
        <NoteCard key={n.id} note={n} />
      ))}
    </View>
  </View>
);

export default function NotesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const notes = useNotes();
  const [refreshing, setRefreshing] = useState(false);

  const textWidth = (width - space.xl * 2 - NOTE_GAP) / 2 - NOTE_PADDING * 2;
  const rows = useMemo(() => masonryRows(sortNotesNewestFirst(notes.data ?? []), textWidth), [notes.data, textWidth]);
  const count = notes.data?.length ?? 0;

  const { refetch } = notes;
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const openNew = () => router.push({ pathname: '/note/[id]', params: { id: 'new' } });

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={renderRow}
        contentContainerStyle={{ paddingTop: insets.top, paddingBottom: FAB_SIZE + space.xl * 2, flexGrow: 1 }}
        initialNumToRender={2}
        windowSize={5}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accentInk}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surface}
          />
        }
        ListHeaderComponent={<LargeTitle title="포스트잇" subtitle={count > 0 ? `메모 ${count}개` : null} />}
        ListEmptyComponent={
          notes.data ? (
            <EmptyState
              icon={StickyNote}
              title="아직 메모가 없어요"
              body="떠오른 생각이나 잊으면 안 될 일을 포스트잇에 적어 두세요."
              action={{ label: '첫 메모 쓰기', onPress: openNew }}
            />
          ) : notes.isError ? (
            <ErrorState error={notes.error} onRetry={() => notes.refetch()} />
          ) : (
            <LoadingState />
          )
        }
      />
      <Pressable
        onPress={openNew}
        accessibilityRole="button"
        accessibilityLabel="새 메모"
        style={({ pressed }) => [styles.fab, { backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1 }]}
      >
        <Icon icon={Plus} tone="onAccent" size={24} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: NOTE_GAP, paddingHorizontal: space.xl, paddingBottom: NOTE_GAP },
  column: { flex: 1, gap: NOTE_GAP },
  fab: {
    position: 'absolute',
    right: space.xl,
    bottom: space.xl,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
});
