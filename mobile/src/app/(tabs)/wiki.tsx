import { useRouter } from 'expo-router';
import { BookOpen, Plus, Search } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWiki, useWikiMutations } from '@/lib/data';
import type { WikiPage } from '@/lib/types';
import { IconButton, TextField } from '@/ui/controls';
import { EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { LargeTitle } from '@/ui/screen';
import { space, useTheme } from '@/ui/theme';
import { PageRow } from '@/features/wiki/page-row';
import { buildTree, flattenTree, searchTree, type TreeRow } from '@/features/wiki/tree';

export default function WikiTab() {
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const wiki = useWiki();
  const { create } = useWikiMutations();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);

  const tree = useMemo(() => buildTree(wiki.data ?? []), [wiki.data]);
  const searching = query.trim().length > 0;
  const rows = useMemo(() => (searching ? searchTree(tree, query) : flattenTree(tree, expanded)), [tree, expanded, query, searching]);

  const open = useCallback((page: WikiPage) => router.push({ pathname: '/wiki/[id]', params: { id: page.id } }), [router]);
  const toggle = useCallback((page: WikiPage, isOpen: boolean) => setExpanded((prev) => ({ ...prev, [page.id]: !isOpen })), []);

  const createRoot = async () => {
    try {
      const { id } = await create.mutateAsync({ title: '새 페이지', parentId: null });
      router.push({ pathname: '/wiki/[id]', params: { id, edit: '1' } });
    } catch (err) {
      toast(err instanceof Error ? err.message : '페이지를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'err');
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    await wiki.refetch();
    setRefreshing(false);
  };

  const count = wiki.data?.length ?? 0;
  const header = (
    <View style={{ paddingBottom: space.md }}>
      <LargeTitle
        title="노트"
        subtitle={wiki.data ? `페이지 ${count}개` : null}
        actions={<IconButton icon={Plus} label="새 페이지" tone="hi" onPress={createRoot} disabled={create.isPending} />}
      />
      {count > 0 && (
        <View style={{ paddingHorizontal: space.xl }}>
          <TextField
            value={query}
            onChangeText={setQuery}
            placeholder="제목으로 찾기"
            returnKeyType="search"
            autoCorrect={false}
          />
        </View>
      )}
    </View>
  );

  const empty = wiki.isPending ? (
    <LoadingState />
  ) : wiki.isError ? (
    <ErrorState error={wiki.error} onRetry={() => wiki.refetch()} />
  ) : searching ? (
    <EmptyState icon={Search} title="찾는 페이지가 없어요" body="다른 단어로 찾아보세요. 제목만 찾을 수 있어요." />
  ) : (
    <EmptyState
      icon={BookOpen}
      title="아직 페이지가 없어요"
      body="수업 내용이나 생각을 정리할 첫 페이지를 만들어 보세요."
      action={{ label: '새 페이지', onPress: createRoot }}
    />
  );

  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row.page.id}
      renderItem={({ item, index }: { item: TreeRow; index: number }) => (
        <PageRow
          page={item.page}
          depth={item.depth}
          childCount={item.childCount}
          expanded={item.expanded}
          subtitle={item.parentTitle ? `${item.parentTitle} 아래` : undefined}
          onPress={open}
          onToggle={searching ? undefined : toggle}
          first={index === 0}
        />
      )}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xxxl * 2 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={colors.accentInk}
          colors={[colors.accent]}
          progressBackgroundColor={colors.surface}
        />
      }
    />
  );
}
