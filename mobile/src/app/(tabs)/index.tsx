import { useRouter } from 'expo-router';
import { ChevronRight, FolderKanban } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { overdueSummary, todaySummary } from '@/features/tasks/summary';
import { TaskRow } from '@/features/task-row';
import { useProjects, useTasks } from '@/lib/data';
import { localISODate, longDate } from '@/lib/dates';
import { taskCounts, todayTasks, upcomingTasks } from '@/lib/task-groups';
import type { Project } from '@/lib/types';
import { Button, ListRow, ListSection } from '@/ui/controls';
import { ErrorState, LoadingState, ProgressBar, ProgressRing } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { TabScreen } from '@/ui/screen';
import { Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';

const HOME_PROJECTS = 3;

export default function HomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const tasks = useTasks();
  const projects = useProjects();
  const [refreshing, setRefreshing] = useState(false);
  const today = localISODate();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([tasks.refetch(), projects.refetch()]);
    setRefreshing(false);
  }, [tasks, projects]);

  const projectById = useMemo(() => new Map((projects.data ?? []).map((p) => [p.id, p])), [projects.data]);
  const view = useMemo(() => {
    const list = tasks.data ?? [];
    return { today: todayTasks(list, today), upcoming: upcomingTasks(list, 7, today), counts: taskCounts(list, today) };
  }, [tasks.data, today]);

  const header = (
    <View style={styles.header}>
      <Text variant="display" weight="semibold" accessibilityRole="header">
        {longDate(today)}
      </Text>
      {tasks.data && (
        <>
          <Text variant="body" tone="lo">
            {todaySummary(view.counts)}
          </Text>
          {overdueSummary(view.counts.overdue) && (
            <Text variant="body" tone="err">
              {overdueSummary(view.counts.overdue)}
            </Text>
          )}
        </>
      )}
    </View>
  );

  if (!tasks.data) {
    return (
      <TabScreen>
        {header}
        {tasks.isError ? <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} /> : <LoadingState />}
      </TabScreen>
    );
  }

  const { counts } = view;
  const addToday = () => router.push({ pathname: '/task/[id]', params: { id: 'new', dueDate: today } });
  const shownProjects = (projects.data ?? []).slice(0, HOME_PROJECTS);

  return (
    <TabScreen refreshing={refreshing} onRefresh={onRefresh}>
      {header}
      <View style={{ gap: space.xxl }}>
        <View
          style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          accessible
          accessibilityLabel={
            counts.todayTotal ? `오늘 할 일 ${counts.todayTotal}개 중 ${counts.todayDone}개 완료` : '오늘 마감인 작업 없음'
          }
        >
          <ProgressRing value={counts.todayTotal ? counts.todayDone / counts.todayTotal : 0} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyLg" weight="semibold">
              {counts.todayTotal === 0 ? '오늘은 비어 있어요' : counts.todayLeft === 0 ? '모두 끝냈어요' : `남은 일 ${counts.todayLeft}개`}
            </Text>
            <Text variant="small" tone="lo">
              {counts.todayTotal === 0 ? '다가오는 일을 미리 해 둘 수 있어요' : `${counts.todayTotal}개 중 ${counts.todayDone}개 완료`}
            </Text>
          </View>
        </View>

        <View style={{ gap: space.md }}>
          <ListSection title="오늘">
            {view.today.length ? (
              view.today.map((t, i) => <TaskRow key={t.id} task={t} project={t.projectId ? projectById.get(t.projectId) : null} first={i === 0} />)
            ) : (
              <Text variant="body" tone="lo" style={styles.emptyRow}>
                오늘 마감인 작업이 없어요. 아래에서 새 작업을 추가하세요
              </Text>
            )}
          </ListSection>
          <Button kind="secondary" label="작업 추가" onPress={addToday} style={{ marginHorizontal: space.xl }} />
        </View>

        <ListSection title="다가오는 일">
          {view.upcoming.length ? (
            view.upcoming.map((t, i) => <TaskRow key={t.id} task={t} project={t.projectId ? projectById.get(t.projectId) : null} first={i === 0} />)
          ) : (
            <Text variant="body" tone="lo" style={styles.emptyRow}>
              앞으로 7일 동안 마감인 작업이 없어요
            </Text>
          )}
        </ListSection>

        <ListSection title="프로젝트">
          {shownProjects.map((p, i) => (
            <ProjectRow key={p.id} project={p} first={i === 0} onPress={() => router.push({ pathname: '/projects/[id]', params: { id: p.id } })} />
          ))}
          <ListRow
            first={shownProjects.length === 0}
            icon={FolderKanban}
            title="모든 프로젝트"
            trailing={<Icon icon={ChevronRight} tone="mute" size={18} />}
            onPress={() => router.push('/projects')}
          />
        </ListSection>
      </View>
    </TabScreen>
  );
}

function ProjectRow({ project, first, onPress }: { project: Project; first: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${project.name}, 진행률 ${project.progress}%`}
      style={({ pressed }) => [
        styles.projectRow,
        { backgroundColor: pressed ? colors.surface2 : 'transparent' },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
      ]}
    >
      <View style={styles.projectTitle}>
        <Text variant="body" numberOfLines={1} style={{ flex: 1 }}>
          {project.icon ? `${project.icon} ${project.name}` : project.name}
        </Text>
        <Text variant="small" tone="lo">
          {`${project.progress}%`}
        </Text>
      </View>
      <ProgressBar value={project.progress / 100} color={project.color || undefined} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: space.xl, paddingTop: space.lg, paddingBottom: space.lg, gap: space.xs },
  card: {
    marginHorizontal: space.xl,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
  },
  emptyRow: { paddingHorizontal: space.xl, paddingVertical: space.lg },
  projectRow: { minHeight: 52, justifyContent: 'center', gap: space.sm, paddingHorizontal: space.xl, paddingVertical: space.md },
  projectTitle: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
