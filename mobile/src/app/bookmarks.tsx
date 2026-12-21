import * as WebBrowser from 'expo-web-browser';
import { Bookmark as BookmarkIcon, Trash2 } from 'lucide-react-native';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  FlatList, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, View, type ListRenderItem, type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { filterByTag, hostOf, letterTile, parseTags, tagCounts } from '@/features/bookmarks/bookmarks';
import { useBookmarkMutations, useBookmarks } from '@/lib/data';
import type { Bookmark } from '@/lib/types';
import { Button, Chip, IconButton, TextField } from '@/ui/controls';
import { confirm, EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

export default function BookmarksScreen() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const bookmarks = useBookmarks();
  const { create, remove } = useBookmarkMutations();
  const { mutate: removeBookmark } = remove;
  const tagsRef = useRef<TextInputInstance>(null);
  const [url, setUrl] = useState('');
  const [tags, setTags] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const all = bookmarks.data;
  const counts = useMemo(() => tagCounts(all ?? []), [all]);
  // A filter whose last bookmark was deleted falls back to everything.
  const activeTag = selectedTag !== null && counts.some((c) => c.tag === selectedTag) ? selectedTag : null;
  const visible = useMemo(() => filterByTag(all ?? [], activeTag), [all, activeTag]);

  const { refetch } = bookmarks;
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const save = () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setUrlError('저장할 주소를 적어 주세요.');
      return;
    }
    const parsed = parseTags(tags);
    create.mutate(
      { url: trimmed, ...(parsed.length > 0 ? { tags: parsed } : {}) },
      {
        onSuccess: () => {
          setUrl('');
          setTags('');
          toast('저장했어요');
        },
        onError: (err) => setUrlError(err instanceof Error ? err.message : '저장하지 못했어요. 주소를 확인하고 다시 시도해 주세요.'),
      },
    );
  };

  const askDelete = useCallback(
    async (bookmark: Bookmark) => {
      const ok = await confirm({ title: '북마크를 삭제할까요?', message: bookmark.title, confirmLabel: '삭제', destructive: true });
      if (!ok) return;
      removeBookmark(bookmark.id, {
        onSuccess: () => toast('삭제했어요'),
        onError: (err) => toast(err instanceof Error ? err.message : '북마크를 삭제하지 못했어요. 다시 시도해 주세요.', 'err'),
      });
    },
    [removeBookmark, toast],
  );

  const renderItem: ListRenderItem<Bookmark> = useCallback(
    ({ item, index }) => <BookmarkRow bookmark={item} first={index === 0} onDelete={askDelete} />,
    [askDelete],
  );

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        style={{ flex: 1 }}
        data={visible}
        keyExtractor={(b) => b.id}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accentInk}
            colors={[colors.accent]}
            progressBackgroundColor={colors.surface}
          />
        }
        ListHeaderComponent={
          <View style={{ paddingTop: space.lg, gap: space.xl }}>
            <View style={{ paddingHorizontal: space.xl, gap: space.md }}>
              <TextField
                label="주소"
                value={url}
                onChangeText={(v) => {
                  setUrl(v);
                  if (urlError) setUrlError(null);
                }}
                placeholder="example.com"
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => tagsRef.current?.focus()}
                error={urlError}
              />
              <TextField
                ref={tagsRef}
                label="태그"
                value={tags}
                onChangeText={setTags}
                placeholder="과제, 참고자료"
                hint="선택 사항이에요. 여러 개는 쉼표로 나눠 적어요."
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={save}
              />
              <Button label="저장" onPress={save} loading={create.isPending} />
            </View>
            {counts.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                accessibilityLabel="태그로 거르기"
                contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.sm }}
              >
                <Chip label={`전체 ${all?.length ?? 0}`} selected={activeTag === null} onPress={() => setSelectedTag(null)} />
                {counts.map((c) => (
                  <Chip key={c.tag} label={`${c.tag} ${c.count}`} selected={activeTag === c.tag} onPress={() => setSelectedTag(c.tag)} />
                ))}
              </ScrollView>
            )}
            {visible.length > 0 && <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} />}
          </View>
        }
        ListFooterComponent={
          visible.length > 0 ? <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} /> : undefined
        }
        ListEmptyComponent={
          all ? (
            <EmptyState icon={BookmarkIcon} title="저장한 링크가 없어요" body="강의 자료나 참고할 사이트 주소를 위에 적고 저장하세요." />
          ) : bookmarks.isError ? (
            <ErrorState error={bookmarks.error} onRetry={() => bookmarks.refetch()} />
          ) : (
            <LoadingState />
          )
        }
      />
    </KeyboardAvoidingView>
  );
}

const BookmarkRow = memo(function BookmarkRow({
  bookmark, first, onDelete,
}: {
  bookmark: Bookmark;
  first: boolean;
  onDelete: (bookmark: Bookmark) => void;
}) {
  const { colors } = useTheme();
  const toast = useToast();
  const tile = letterTile(bookmark.title);
  const host = hostOf(bookmark.url);
  const open = () => {
    WebBrowser.openBrowserAsync(bookmark.url).catch(() => toast('링크를 열지 못했어요. 주소가 맞는지 확인해 주세요.', 'err'));
  };
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
      <Pressable
        onPress={open}
        accessibilityRole="link"
        accessibilityLabel={`${bookmark.title}, ${host}`}
        accessibilityHint="브라우저에서 열어요"
        style={({ pressed }) => [styles.main, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={[styles.tile, { backgroundColor: tile.color }]} importantForAccessibility="no-hide-descendants">
          <Text variant="body" weight="semibold" style={{ color: '#ffffff' }}>
            {tile.letter}
          </Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" numberOfLines={1}>
            {bookmark.title}
          </Text>
          <Text variant="small" tone="lo" numberOfLines={1}>
            {host}
          </Text>
          {bookmark.tags.length > 0 && (
            <Text variant="caption" tone="mute" numberOfLines={1}>
              {bookmark.tags.join(', ')}
            </Text>
          )}
        </View>
      </Pressable>
      <IconButton icon={Trash2} label={`${bookmark.title} 삭제`} onPress={() => onDelete(bookmark)} />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', paddingLeft: space.xl, paddingRight: space.sm },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  tile: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
