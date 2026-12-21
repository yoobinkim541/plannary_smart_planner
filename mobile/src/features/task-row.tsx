import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTaskMutations } from '@/lib/data';
import { daysBetween, dueLabel, localISODate } from '@/lib/dates';
import type { Project, Task } from '@/lib/types';
import { Checkbox } from '@/ui/checkbox';
import { useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { PRIORITY_COLORS, space, useTheme } from '@/ui/theme';

/**
 * One task in any list. Tap opens the editor; the box toggles completion with the signature check.
 * Subtitle: due label (red when overdue), project name. Priority is a small dot after the title, high only.
 */
export const TaskRow = memo(function TaskRow({
  task, project, first = false, showProject = true,
}: {
  task: Task;
  project?: Project | null;
  first?: boolean;
  showProject?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const { toggle } = useTaskMutations();
  const today = localISODate();
  const due = dueLabel(task.dueDate, task.dueTime, today);
  const overdue = !task.completed && task.dueDate !== null && daysBetween(today, task.dueDate) < 0;
  const meta = [due, showProject && project ? project.name : null].filter(Boolean).join(', ');

  const onToggle = () => {
    if (!task.completed) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    toggle.mutate(task, {
      onError: (err) => toast(err instanceof Error ? err.message : '바꾸지 못했어요.', 'err'),
    });
  };

  return (
    <Pressable
      onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${task.title}${due ? `, ${due}` : ''}${task.completed ? ', 완료' : ''}`}
      accessibilityHint="작업을 열어 고쳐요"
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? colors.surface2 : 'transparent' },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
      ]}
    >
      <Checkbox checked={task.completed} onToggle={onToggle} label={`${task.title} 완료`} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text
            variant="body"
            tone={task.completed ? 'mute' : 'hi'}
            numberOfLines={2}
            style={[{ flexShrink: 1 }, task.completed ? { textDecorationLine: 'line-through' } : {}]}
          >
            {task.title}
          </Text>
          {task.priority === 'high' && !task.completed && (
            <View accessibilityLabel="중요" style={[styles.dot, { backgroundColor: PRIORITY_COLORS.high }]} />
          )}
        </View>
        {meta ? (
          <Text variant="small" tone={overdue ? 'err' : 'lo'} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
      </View>
      {task.reminderMinutes.length > 0 && !task.completed && <Icon icon={Bell} tone="mute" size={16} />}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xl, paddingVertical: space.md },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
