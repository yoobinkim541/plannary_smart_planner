import { useRouter } from 'expo-router';
import { ChevronRight, FolderKanban, Plus } from 'lucide-react-native';
import { memo, useCallback, useState } from 'react';
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { taskCountLabel } from '@/features/projects/palette';
import { EMPTY_PROJECT, ProjectForm, type ProjectDraft } from '@/features/projects/project-form';
import { ProjectTile } from '@/features/projects/project-tile';
import { useProjectMutations, useProjects } from '@/lib/data';
import type { Project } from '@/lib/types';
import { Button, ListSection } from '@/ui/controls';
import { EmptyState, ErrorState, LoadingState, ProgressBar, useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

export default function ProjectsScreen() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const projects = useProjects();
  const { create } = useProjectMutations();
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const { refetch } = projects;
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const submit = (draft: ProjectDraft) => {
    create.mutate(draft, {
      onSuccess: () => setCreating(false),
      onError: (err) => toast(err instanceof Error ? err.message : '프로젝트를 만들지 못했어요. 다시 시도해 주세요.', 'err'),
    });
  };

  const list = projects.data ?? [];

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: space.lg, paddingBottom: insets.bottom + space.xxxl, gap: space.xxl, flexGrow: 1 }}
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
      >
        {creating ? (
          <ProjectForm
            initial={EMPTY_PROJECT}
            title="새 프로젝트"
            submitLabel="만들기"
            busy={create.isPending}
            onSubmit={submit}
            onCancel={() => setCreating(false)}
          />
        ) : (
          list.length > 0 && (
            <View style={{ paddingHorizontal: space.xl }}>
              <Button kind="secondary" icon={Plus} label="새 프로젝트" onPress={() => setCreating(true)} />
            </View>
          )
        )}

        {list.length > 0 ? (
          <ListSection>
            {list.map((p, i) => (
              <ProjectRow key={p.id} project={p} first={i === 0} />
            ))}
          </ListSection>
        ) : projects.data ? (
          !creating && (
            <EmptyState
              icon={FolderKanban}
              title="프로젝트가 없어요"
              body="과목이나 과제별로 작업을 묶으면 얼마나 했는지 한눈에 볼 수 있어요."
              action={{ label: '새 프로젝트', onPress: () => setCreating(true) }}
            />
          )
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => projects.refetch()} />
        ) : (
          <LoadingState />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const ProjectRow = memo(function ProjectRow({ project, first }: { project: Project; first: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const count = taskCountLabel(project.totalTasks, project.doneTasks);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/projects/[id]', params: { id: project.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${project.name}, ${count}`}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? colors.surface2 : 'transparent' },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
      ]}
    >
      <ProjectTile color={project.color} icon={project.icon} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text variant="body" numberOfLines={1}>
          {project.name}
        </Text>
        <ProgressBar value={project.totalTasks ? project.doneTasks / project.totalTasks : 0} color={project.color} />
        <Text variant="small" tone="lo">
          {count}
        </Text>
      </View>
      <Icon icon={ChevronRight} tone="mute" size={18} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xl, paddingVertical: space.md },
});
