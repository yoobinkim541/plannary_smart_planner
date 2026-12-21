import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ellipsis, FileX, Pencil } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Keyboard, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWiki, useWikiMutations } from '@/lib/data';
import type { WikiPage } from '@/lib/types';
import { stripInlineHtml } from '@/lib/wiki-blocks';
import { Button, IconButton, ListSection } from '@/ui/controls';
import { confirm, EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { FONT_FAMILY, Text } from '@/ui/text';
import { radius, space, type as typeScale, useTheme } from '@/ui/theme';
import { BlockEditor } from '@/features/wiki/block-editor';
import { BlockView } from '@/features/wiki/blocks-view';
import { isTextBlock, toggleTodoItem } from '@/features/wiki/edit';
import { savedAtLabel } from '@/features/wiki/format';
import { DEFAULT_PAGE_ICON, PageRow } from '@/features/wiki/page-row';
import { RevisionsSheet } from '@/features/wiki/revisions-sheet';
import { buildTree, countDescendants } from '@/features/wiki/tree';
import { usePageDraft, type SaveStatus } from '@/features/wiki/use-page-draft';

export default function WikiPageScreen() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const wiki = useWiki();
  const { create, remove } = useWikiMutations();
  const page = wiki.data?.find((p) => p.id === id);
  const tree = useMemo(() => buildTree(wiki.data ?? []), [wiki.data]);
  const [editing, setEditing] = useState(edit === '1');
  const [showRevisions, setShowRevisions] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const draft = usePageDraft(page, editing);
  const { updateBlocks, flush } = draft;

  const toggleTodo = useCallback(
    (blockId: string, index: number) => updateBlocks((list) => list.map((b) => (b.id === blockId ? toggleTodoItem(b, index) : b)), true),
    [updateBlocks],
  );
  const openPage = useCallback((p: WikiPage) => router.push({ pathname: '/wiki/[id]', params: { id: p.id } }), [router]);

  const finishEditing = () => {
    Keyboard.dismiss();
    setEditing(false);
    flush();
  };

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/wiki'));

  const addChild = async () => {
    await flush();
    try {
      const { id: childId } = await create.mutateAsync({ title: '새 페이지', parentId: id });
      router.push({ pathname: '/wiki/[id]', params: { id: childId, edit: '1' } });
    } catch (err) {
      toast(err instanceof Error ? err.message : '하위 페이지를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'err');
    }
  };

  const askDelete = async () => {
    const descendants = countDescendants(tree, id);
    const ok = await confirm({
      title: '페이지를 삭제할까요?',
      message: descendants
        ? `하위 페이지 ${descendants}개와 버전 기록도 함께 지워지고 되돌릴 수 없어요.`
        : '버전 기록도 함께 지워지고 되돌릴 수 없어요.',
      confirmLabel: '삭제',
      destructive: true,
    });
    if (!ok) return;
    draft.discard();
    setDeleting(true);
    try {
      await remove.mutateAsync(id);
      toast('삭제했어요');
      leave();
    } catch (err) {
      setDeleting(false);
      toast(err instanceof Error ? err.message : '페이지를 삭제하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'err');
    }
  };

  const openMenu = () =>
    Alert.alert(
      draft.title || '페이지',
      undefined,
      [
        { text: '하위 페이지 추가', onPress: addChild },
        {
          text: '버전 기록',
          onPress: () => {
            flush();
            setShowRevisions(true);
          },
        },
        { text: '삭제', style: 'destructive', onPress: askDelete },
      ],
      { cancelable: true },
    );

  const refresh = async () => {
    setRefreshing(true);
    await wiki.refetch();
    setRefreshing(false);
  };

  if (deleting || (!page && (wiki.isPending || wiki.isFetching))) {
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <LoadingState />
      </>
    );
  }
  if (!page) {
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        {wiki.isError ? (
          <ErrorState error={wiki.error} onRetry={() => wiki.refetch()} />
        ) : (
          <EmptyState
            icon={FileX}
            title="페이지를 찾을 수 없어요"
            body="다른 기기에서 삭제했을 수 있어요. 노트 목록에서 다시 골라 주세요."
            action={{ label: '노트 목록으로', onPress: leave }}
          />
        )}
      </>
    );
  }

  const header = (
    <Stack.Screen
      options={{
        title: '',
        headerRight: () => (
          <View style={styles.headerActions}>
            {editing ? (
              <Pressable onPress={finishEditing} accessibilityRole="button" hitSlop={8} style={({ pressed }) => [styles.done, { opacity: pressed ? 0.6 : 1 }]}>
                <Text variant="body" weight="semibold" tone="accent">
                  완료
                </Text>
              </Pressable>
            ) : (
              <IconButton icon={Pencil} label="편집" tone="hi" onPress={() => setEditing(true)} />
            )}
            <IconButton icon={Ellipsis} label="페이지 메뉴" tone="hi" onPress={openMenu} />
          </View>
        ),
      }}
    />
  );

  const status = <SaveLine status={draft.status} onRetry={flush} />;
  const revisions = <RevisionsSheet pageId={page.id} visible={showRevisions} onClose={() => setShowRevisions(false)} />;

  if (editing) {
    return (
      <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl * 2 }]}
        >
          <View style={styles.pageHead}>
            <View style={styles.titleRow}>
              <TextInput
                value={draft.icon}
                onChangeText={draft.setIcon}
                placeholder={DEFAULT_PAGE_ICON}
                placeholderTextColor={colors.textMute}
                accessibilityLabel="페이지 아이콘"
                maxLength={8}
                style={[styles.iconInput, { backgroundColor: colors.surface2, color: colors.textHi }]}
              />
              <TextInput
                value={draft.title}
                onChangeText={draft.setTitle}
                placeholder="제목 없음"
                placeholderTextColor={colors.textMute}
                selectionColor={colors.accentInk}
                cursorColor={colors.accentInk}
                accessibilityLabel="제목"
                autoFocus={edit === '1'}
                selectTextOnFocus={edit === '1'}
                multiline
                submitBehavior="blurAndSubmit"
                style={[styles.titleInput, { color: colors.textHi }]}
              />
            </View>
            {status}
          </View>
          <BlockEditor blocks={draft.blocks} update={updateBlocks} />
        </ScrollView>
        {revisions}
      </KeyboardAvoidingView>
    );
  }

  const children = tree.children.get(page.id) ?? [];
  const blank = draft.blocks.every((b) => isTextBlock(b) && !stripInlineHtml(b.content).trim());

  return (
    <>
      {header}
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl * 2, gap: space.xxl }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accentInk} colors={[colors.accent]} progressBackgroundColor={colors.surface} />
        }
      >
        <View style={[styles.content, { paddingBottom: 0 }]}>
          <View style={styles.pageHead}>
            <View style={styles.titleRow}>
              <Text variant="title" importantForAccessibility="no" style={styles.icon}>
                {draft.icon || DEFAULT_PAGE_ICON}
              </Text>
              <Text variant="title" weight="semibold" accessibilityRole="header" style={styles.flex}>
                {draft.title || '제목 없음'}
              </Text>
            </View>
            <Text variant="small" tone="mute">{`${savedAtLabel(page.updatedAt)} 수정`}</Text>
            {status}
          </View>
          {blank ? (
            <View style={{ gap: space.md, alignItems: 'flex-start' }}>
              <Text variant="body" tone="lo">
                아직 내용이 없어요. 편집을 눌러 첫 문단을 써 보세요.
              </Text>
              <Button kind="secondary" icon={Pencil} label="편집" onPress={() => setEditing(true)} />
            </View>
          ) : (
            <View style={{ gap: space.md }}>
              {draft.blocks.map((block) => (
                <BlockView key={block.id} block={block} onToggleTodo={toggleTodo} />
              ))}
            </View>
          )}
        </View>
        {children.length > 0 && (
          <ListSection title="하위 페이지">
            {children.map((child, i) => (
              <PageRow key={child.id} page={child} childCount={tree.children.get(child.id)?.length ?? 0} onPress={openPage} first={i === 0} />
            ))}
          </ListSection>
        )}
      </ScrollView>
      {revisions}
    </>
  );
}

function SaveLine({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  switch (status.state) {
    case 'idle':
      return null;
    case 'pending':
    case 'saving':
      return (
        <Text variant="small" tone="mute" accessibilityLiveRegion="polite">
          저장 중…
        </Text>
      );
    case 'saved':
      return (
        <Text variant="small" tone="mute" accessibilityLiveRegion="polite">
          저장됨
        </Text>
      );
    case 'error':
      return (
        <View style={styles.errorRow} accessibilityLiveRegion="polite">
          <Text variant="small" tone="err" style={styles.flex}>
            {`저장하지 못했어요. ${status.message}`}
          </Text>
          <Pressable onPress={onRetry} accessibilityRole="button" hitSlop={12}>
            <Text variant="small" weight="semibold" tone="accent">
              다시 시도
            </Text>
          </Pressable>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  done: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md },
  content: { paddingHorizontal: space.xl, paddingTop: space.sm, gap: space.xxl },
  pageHead: { gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  icon: { minWidth: 28 },
  iconInput: { width: 44, height: 44, borderRadius: radius.md, textAlign: 'center', fontSize: 22, padding: 0 },
  titleInput: { flex: 1, fontFamily: FONT_FAMILY, ...typeScale.title, fontWeight: '600', padding: 0, paddingTop: 8, margin: 0 },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
});
