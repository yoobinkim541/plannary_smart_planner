import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronRight, FileText, FolderKanban, Pencil, Plus, Trash2 } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { KeyboardAvoidingView, RefreshControl, SectionList, StyleSheet, View, type SectionListRenderItem } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { projectTaskSummary, taskCountLabel } from '@/features/projects/palette';
import { ProjectForm, type ProjectDraft } from '@/features/projects/project-form';
import { ProjectTile } from '@/features/projects/project-tile';
import { TaskRow } from '@/features/task-row';
import { useProjectMutations, useProjects, useTasks, useWiki } from '@/lib/data';
import type { Task } from '@/lib/types';
import { Button, IconButton, ListRow, ListSection } from '@/ui/controls';
import { confirm, EmptyState, ErrorState, LoadingState, ProgressBar, useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

type Section = { key: string; title: string; data: Task[] };

const chevron = <Icon icon={ChevronRight} tone="mute" size={18} />;
const renderTask: SectionListRenderItem<Task, Section> = ({ item, index }) => <TaskRow task={item} first={index === 0} showProject={false} />;

export default function ProjectDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const projects = useProjects();
  const tasks = useTasks();
  const wiki = useWiki();
  const { update, remove } = useProjectMutations();
  const [editing, setEditing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const project = projects.data?.find((p) => p.id === id);
  const summary = useMemo(() => projectTaskSummary(tasks.data ?? [], id), [tasks.data, id]);
  const pages = useMemo(
    () => (wiki.data ?? []).filter((p) => p.projectId === id).sort((a, b) => a.orderIndex - b.orderIndex || a.title.localeCompare(b.title, 'ko')),
    [wiki.data, id],
  );
  const sections = useMemo<Section[]>(
    () =>
      [
        { key: 'open', title: '진행 중', data: summary.open },
        { key: 'done', title: '완료', data: summary.done },
      ].filter((s) => s.data.length > 0),
    [summary],
  );

  const { refetch: refetchProjects } = projects;
  const { refetch: refetchTasks } = tasks;
  const { refetch: refetchWiki } = wiki;
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refetchProjects(), refetchTasks(), refetchWiki()]);
    } finally {
      setRefreshing(false);
    }
  }, [refetchProjects, refetchTasks, refetchWiki]);

  if (!project) {
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        {projects.isPending ? (
          <LoadingState />
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
        ) : (
          <EmptyState
            icon={FolderKanban}
            title="프로젝트를 찾을 수 없어요"
            body="다른 기기에서 삭제했을 수 있어요. 프로젝트 목록을 확인해 주세요."
            action={{ label: '목록으로', onPress: () => router.back() }}
          />
        )}
      </>
    );
  }

  // Counts come from the task cache when it is loaded so a tick on this screen moves the bar at once.
  const total = tasks.data ? summary.total : project.totalTasks;
  const done = tasks.data ? summary.done.length : project.doneTasks;
  const ratio = total === 0 ? 0 : done / total;
  const progressText = total === 0 ? taskCountLabel(0, 0) : `${Math.round(ratio * 100)}% 완료, ${taskCountLabel(total, done)}`;

  const saveEdit = (draft: ProjectDraft) => {
    update.mutate(
      { id: project.id, ...draft },
      { onError: (err) => toast(err instanceof Error ? err.message : '프로젝트를 고치지 못했어요. 다시 시도해 주세요.', 'err') },
    );
    setEditing(false);
  };

  const askDelete = async () => {
    const ok = await confirm({
      title: `"${project.name}" 프로젝트를 삭제할까요?`,
      message: '작업과 노트는 지워지지 않고 프로젝트 연결만 풀려요.',
      confirmLabel: '삭제',
      destructive: true,
    });
    if (!ok) return;
    router.back();
    remove
      .mutateAsync(project.id)
      .then(() => toast('삭제했어요'))
      .catch((err) => toast(err instanceof Error ? err.message : '프로젝트를 삭제하지 못했어요. 다시 시도해 주세요.', 'err'));
  };

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          title: project.name,
          headerRight: editing
            ? undefined
            : () => <IconButton icon={Pencil} label="프로젝트 고치기" tone="hi" onPress={() => setEditing(true)} />,
        }}
      />
      <SectionList
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl }}
        sections={sections}
        keyExtractor={(t) => t.id}
        renderItem={renderTask}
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
          <View style={{ paddingTop: space.lg, gap: space.xl }}>
            {editing ? (
              <ProjectForm
                initial={{ name: project.name, color: project.color, icon: project.icon }}
                title="프로젝트 고치기"
                submitLabel="저장"
                busy={false}
                onSubmit={saveEdit}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <View style={styles.summary}>
                <ProjectTile color={project.color} icon={project.icon} size={44} />
                <View style={{ flex: 1, gap: space.sm }}>
                  <ProgressBar value={ratio} color={project.color} label={`${project.name} 진행률`} />
                  <Text variant="body" tone="md">
                    {progressText}
                  </Text>
                </View>
              </View>
            )}
            <View style={{ paddingHorizontal: space.xl }}>
              <Button
                kind="secondary"
                icon={Plus}
                label="작업 추가"
                onPress={() => router.push({ pathname: '/task/[id]', params: { id: 'new', projectId: project.id } })}
              />
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={[styles.sectionHeader, { borderColor: colors.border }]}>
            <Text variant="body" weight="semibold" accessibilityRole="header">
              {section.title}
            </Text>
          </View>
        )}
        renderSectionFooter={() => <View style={[styles.sectionFooter, { borderColor: colors.border }]} />}
        ListEmptyComponent={
          tasks.data ? (
            <Text variant="small" tone="lo" style={{ paddingHorizontal: space.xl, paddingTop: space.xxl }}>
              이 프로젝트에 작업이 없어요. 위의 작업 추가로 첫 작업을 넣어 보세요.
            </Text>
          ) : tasks.isError ? (
            <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
          ) : (
            <LoadingState />
          )
        }
        ListFooterComponent={
          <View style={{ paddingTop: space.xxl, gap: space.xxl }}>
            {pages.length > 0 && (
              <ListSection title="연결된 노트">
                {pages.map((p, i) => (
                  <ListRow
                    key={p.id}
                    first={i === 0}
                    icon={FileText}
                    title={p.title || '제목 없음'}
                    trailing={chevron}
                    onPress={() => router.push({ pathname: '/wiki/[id]', params: { id: p.id } })}
                  />
                ))}
              </ListSection>
            )}
            <ListSection footer="작업과 노트는 남고 프로젝트 연결만 풀려요.">
              <ListRow first icon={Trash2} title="프로젝트 삭제" destructive onPress={askDelete} />
            </ListSection>
          </View>
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.xl, gap: space.lg },
  sectionHeader: { paddingHorizontal: space.xl, paddingTop: space.xxl, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  sectionFooter: { borderTopWidth: StyleSheet.hairlineWidth },
});
