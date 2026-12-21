import { CalendarDays, CircleCheck, ListTodo, Plus, Sun, type LucideIcon } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, RefreshControl, SectionList, StyleSheet, View, type SectionListRenderItem, type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TaskRow } from '@/features/task-row';
import { emptyTaskInput, useProjects, useTaskMutations, useTasks } from '@/lib/data';
import { localISODate } from '@/lib/dates';
import { FILTER_LABELS, sectionTasks, type TaskFilter, type TaskSection } from '@/lib/task-groups';
import type { Task } from '@/lib/types';
import { IconButton, Segmented, TextField } from '@/ui/controls';
import { EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { LargeTitle } from '@/ui/screen';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

const FILTERS: TaskFilter[] = ['today', 'upcoming', 'all', 'done'];
const FILTER_OPTIONS = FILTERS.map((value) => ({ value, label: FILTER_LABELS[value] }));

const EMPTY: Record<TaskFilter, { icon: LucideIcon; title: string; body: string }> = {
  today: { icon: Sun, title: '오늘 마감인 작업이 없어요', body: '아래에서 새 작업을 추가하세요.' },
  upcoming: { icon: CalendarDays, title: '앞으로 30일 동안 예정된 작업이 없어요', body: '작업에 마감일을 정하면 여기에 날짜별로 모여요.' },
  all: { icon: ListTodo, title: '아직 작업이 없어요', body: '아래 입력창에 할 일을 적어 바로 추가하세요.' },
  done: { icon: CircleCheck, title: '완료한 작업이 없어요', body: '작업을 체크하면 여기에 모여요.' },
};

export default function TasksScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const tasks = useTasks();
  const projects = useProjects();
  const { create } = useTaskMutations();
  const [filter, setFilter] = useState<TaskFilter>('today');
  const [draft, setDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const today = localISODate();

  const sections = useMemo(() => (tasks.data ? sectionTasks(tasks.data, filter, today) : []), [tasks.data, filter, today]);
  const projectById = useMemo(() => new Map((projects.data ?? []).map((p) => [p.id, p])), [projects.data]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([tasks.refetch(), projects.refetch()]);
    setRefreshing(false);
  }, [tasks, projects]);

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    const dueDate = filter === 'today' ? today : null;
    setDraft('');
    create.mutate(emptyTaskInput({ title, dueDate }), {
      onSuccess: () => {
        if (filter === 'upcoming' || filter === 'done') toast('날짜 없는 작업으로 추가했어요. 전체에서 볼 수 있어요.');
      },
      onError: (err) => {
        setDraft((current) => current || title);
        toast(err instanceof Error ? err.message : '작업을 추가하지 못했어요. 다시 시도해 주세요.', 'err');
      },
    });
    inputRef.current?.focus();
  };

  const renderItem: SectionListRenderItem<Task, TaskSection> = useCallback(
    ({ item, index }) => <TaskRow task={item} project={item.projectId ? projectById.get(item.projectId) : null} first={index === 0} />,
    [projectById],
  );

  const empty = EMPTY[filter];

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      <SectionList
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xxl, flexGrow: 1 }}
        sections={sections}
        keyExtractor={(t) => t.id}
        renderItem={renderItem}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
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
          <View style={{ paddingBottom: space.sm }}>
            <LargeTitle title="작업" />
            <View style={{ paddingHorizontal: space.xl }}>
              <Segmented options={FILTER_OPTIONS} value={filter} onChange={setFilter} accessibilityLabel="작업 보기" />
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={[styles.sectionHeader, { borderColor: colors.border }]}>
            <Text variant="body" weight="semibold" tone={section.tone === 'overdue' ? 'err' : 'hi'} accessibilityRole="header">
              {section.title}
            </Text>
          </View>
        )}
        renderSectionFooter={() => <View style={[styles.sectionFooter, { borderColor: colors.border }]} />}
        ListEmptyComponent={
          tasks.data ? (
            <EmptyState icon={empty.icon} title={empty.title} body={empty.body} />
          ) : tasks.isError ? (
            <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
          ) : (
            <LoadingState />
          )
        }
      />
      <View style={[styles.addBar, { borderColor: colors.border, backgroundColor: colors.bg }]}>
        <View style={{ flex: 1 }}>
          <TextField
            ref={inputRef}
            value={draft}
            onChangeText={setDraft}
            placeholder="새 작업"
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={add}
            maxLength={200}
          />
        </View>
        <IconButton icon={Plus} label="작업 추가" tone="accent" onPress={add} disabled={!draft.trim()} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  sectionHeader: { paddingHorizontal: space.xl, paddingTop: space.xxl, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  sectionFooter: { borderTopWidth: StyleSheet.hairlineWidth },
  addBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.xl,
    paddingRight: space.md,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
