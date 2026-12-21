import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Stack, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { SearchX, X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { REMINDER_OPTIONS, toggleReminder } from '@/features/tasks/summary';
import { emptyTaskInput, taskToInput, useProjects, useTaskMutations, useTasks } from '@/lib/data';
import { addDays, dueMoment, localISODate, longDate, parseLocalDate, relativeDayLabel, timeString } from '@/lib/dates';
import type { Priority, Task, TaskInput } from '@/lib/types';
import { Checkbox } from '@/ui/checkbox';
import { Button, Chip, IconButton, Segmented, TextField } from '@/ui/controls';
import { confirm, EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';

const PRIORITY_OPTIONS: { value: Priority; label: string }[] = [
  { value: 'low', label: '낮음' },
  { value: 'medium', label: '보통' },
  { value: 'high', label: '높음' },
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Params = { id: string; dueDate?: string; projectId?: string };

export default function TaskEditorScreen() {
  const { id, dueDate: dueParam, projectId: projectParam } = useLocalSearchParams<Params>();
  const isNew = id === 'new';
  const tasks = useTasks();
  const task = isNew ? undefined : tasks.data?.find((t) => t.id === id);
  const { colors } = useTheme();

  const header = <Stack.Screen options={{ title: isNew ? '새 작업' : '작업' }} />;

  if (isNew) {
    return (
      <>
        {header}
        <TaskForm
          initial={emptyTaskInput({
            dueDate: dueParam && ISO_DATE.test(dueParam) ? dueParam : null,
            projectId: projectParam || null,
          })}
        />
      </>
    );
  }
  if (task) {
    return (
      <>
        {header}
        <TaskForm key={task.id} task={task} initial={taskToInput(task)} />
      </>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      {tasks.data ? (
        <EmptyState icon={SearchX} title="작업을 찾을 수 없어요" body="이미 삭제된 작업일 수 있어요. 목록을 새로 고쳐 확인해 주세요." />
      ) : tasks.isError ? (
        <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
      ) : (
        <LoadingState />
      )}
    </View>
  );
}

function TaskForm({ task, initial }: { task?: Task; initial: TaskInput }) {
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const toast = useToast();
  const { colors } = useTheme();
  const projects = useProjects();
  const { create, update, archive, remove } = useTaskMutations();
  const [form, setForm] = useState<TaskInput>(initial);
  const [baseline] = useState(() => JSON.stringify(initial));
  const [titleError, setTitleError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const today = localISODate();

  const dirty = JSON.stringify(form) !== baseline;
  const saving = create.isPending || update.isPending;
  const busy = saving || archive.isPending || remove.isPending;

  // Back gesture, header back and hardware back all go through this guard while the form has unsaved edits.
  const disablePrevention = usePreventRemove(dirty && !leaving, ({ repeat }) => {
    confirm({ title: '저장하지 않고 나갈까요?', message: '고친 내용은 사라져요.', confirmLabel: '나가기', destructive: true }).then((ok) => {
      if (!ok) return;
      setLeaving(true);
      repeat();
    });
  });

  const patch = (change: Partial<TaskInput>) => setForm((f) => ({ ...f, ...change }));

  const close = () => {
    setLeaving(true);
    disablePrevention();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const fail = (err: unknown, fallback: string) => toast(err instanceof Error ? err.message : fallback, 'err');

  const save = async () => {
    if (busy) return;
    const title = form.title.trim();
    if (!title) {
      setTitleError('제목을 입력해 주세요');
      return;
    }
    const input: TaskInput = {
      ...form,
      title,
      memo: form.memo?.trim() ? form.memo : null,
      dueTime: form.dueDate ? form.dueTime : null,
      reminderMinutes: form.dueDate ? form.reminderMinutes : [],
    };
    try {
      if (task) await update.mutateAsync({ id: task.id, input });
      else await create.mutateAsync(input);
      close();
    } catch (err) {
      fail(err, '저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
    }
  };

  const toggleArchive = async () => {
    if (!task) return;
    const archived = !task.archived;
    try {
      await archive.mutateAsync({ id: task.id, archived });
      toast(archived ? '보관했어요' : '보관을 풀었어요');
      close();
    } catch (err) {
      fail(err, '바꾸지 못했어요. 다시 시도해 주세요.');
    }
  };

  const askDelete = async () => {
    if (!task) return;
    const ok = await confirm({ title: '작업을 삭제할까요?', message: '삭제하면 되돌릴 수 없어요.', confirmLabel: '삭제', destructive: true });
    if (!ok) return;
    // Leave first: once the task is gone from the cache this screen would show "not found" during the transition.
    // The promise still settles after unmount, so the result is reported on the screen underneath.
    close();
    remove
      .mutateAsync(task.id)
      .then(() => toast('삭제했어요'))
      .catch((err) => fail(err, '삭제하지 못했어요. 다시 시도해 주세요.'));
  };

  const setDueDate = (dueDate: string | null) =>
    patch(dueDate ? { dueDate } : { dueDate: null, dueTime: null, reminderMinutes: [] });

  const pickDate = () =>
    DateTimePickerAndroid.open({
      value: form.dueDate ? parseLocalDate(form.dueDate) : new Date(),
      mode: 'date',
      onChange: (event, date) => {
        if (event.type === 'set' && date) setDueDate(localISODate(date));
      },
    });

  const pickTime = () => {
    if (!form.dueDate) return;
    DateTimePickerAndroid.open({
      value: form.dueTime ? dueMoment(form.dueDate, form.dueTime) : new Date(),
      mode: 'time',
      is24Hour: true,
      onChange: (event, date) => {
        if (event.type === 'set' && date) patch({ dueTime: timeString(date) });
      },
    });
  };

  const presets = [
    { label: '오늘', date: today },
    { label: '내일', date: addDays(today, 1) },
    { label: '다음 주', date: addDays(today, 7) },
  ];
  const customDate = form.dueDate !== null && !presets.some((p) => p.date === form.dueDate);
  const toggleCompleted = () => patch({ completed: !form.completed, completedDate: form.completed ? null : today });

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              onPress={save}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="저장"
              accessibilityState={{ disabled: busy, busy: saving }}
              hitSlop={8}
              style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.xs, opacity: busy ? 0.5 : pressed ? 0.6 : 1 })}
            >
              <Text variant="body" weight="semibold" tone="accent">
                저장
              </Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField
          label="제목"
          value={form.title}
          onChangeText={(title) => {
            patch({ title });
            if (titleError && title.trim()) setTitleError(null);
          }}
          placeholder="무엇을 할까요?"
          autoFocus={!task}
          maxLength={200}
          error={titleError}
        />
        <TextField
          label="메모"
          value={form.memo ?? ''}
          onChangeText={(memo) => patch({ memo: memo.length ? memo : null })}
          placeholder="자세한 내용을 적어 두세요"
          multiline
        />

        <Field label="마감일">
          <ValueRow
            value={form.dueDate ? `${longDate(form.dueDate)}, ${relativeDayLabel(form.dueDate, today)}` : '마감일 없음'}
            muted={!form.dueDate}
            onClear={form.dueDate ? () => setDueDate(null) : undefined}
            clearLabel="마감일 지우기"
          />
          <View style={styles.chips}>
            {presets.map((p) => (
              <Chip key={p.label} label={p.label} selected={form.dueDate === p.date} onPress={() => setDueDate(p.date)} />
            ))}
            <Chip label="날짜 선택" selected={customDate} onPress={pickDate} />
          </View>
        </Field>

        {form.dueDate && (
          <Field label="마감 시간">
            <ValueRow
              value={form.dueTime ?? '시간 없음'}
              muted={!form.dueTime}
              onClear={form.dueTime ? () => patch({ dueTime: null }) : undefined}
              clearLabel="마감 시간 지우기"
            />
            <View style={styles.chips}>
              <Chip label={form.dueTime ? '시간 바꾸기' : '시간 선택'} onPress={pickTime} />
            </View>
          </Field>
        )}

        <Field label="중요도">
          <Segmented options={PRIORITY_OPTIONS} value={form.priority} onChange={(priority) => patch({ priority })} accessibilityLabel="중요도" />
        </Field>

        <Field label="프로젝트">
          <View style={styles.chips}>
            <Chip label="없음" selected={form.projectId === null} onPress={() => patch({ projectId: null })} />
            {(projects.data ?? []).map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                selected={form.projectId === p.id}
                onPress={() => patch({ projectId: p.id })}
                leading={<View style={[styles.dot, { backgroundColor: p.color || colors.textMute }]} />}
              />
            ))}
          </View>
        </Field>

        <Field label="알림">
          <View
            style={[styles.chips, !form.dueDate && { opacity: 0.4 }]}
            accessibilityState={{ disabled: !form.dueDate }}
          >
            {REMINDER_OPTIONS.map((o) => (
              <Chip
                key={o.minutes}
                label={o.label}
                selected={form.dueDate !== null && form.reminderMinutes.includes(o.minutes)}
                onPress={form.dueDate ? () => patch({ reminderMinutes: toggleReminder(form.reminderMinutes, o.minutes) }) : undefined}
              />
            ))}
          </View>
          <Text variant="small" tone="mute">
            {!form.dueDate
              ? '마감일을 정하면 알림을 고를 수 있어요.'
              : form.dueTime
                ? '마감 시간을 기준으로 이 기기에서 알려 줘요.'
                : '시간을 정하지 않으면 마감일 오전 9시를 기준으로 알려 줘요.'}
          </Text>
        </Field>

        {task && (
          <Pressable
            onPress={toggleCompleted}
            accessibilityRole="checkbox"
            accessibilityLabel="완료한 작업"
            accessibilityState={{ checked: form.completed }}
            style={({ pressed }) => [styles.completedRow, { borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : 'transparent' }]}
          >
            <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
              <Checkbox checked={form.completed} onToggle={toggleCompleted} label="완료한 작업" />
            </View>
            <Text variant="body">완료한 작업</Text>
          </Pressable>
        )}

        {task && (
          <View style={{ gap: space.sm, marginTop: space.sm }}>
            <Button kind="secondary" label={task.archived ? '보관 풀기' : '보관'} onPress={toggleArchive} loading={archive.isPending} disabled={busy} />
            <Button kind="danger" label="삭제" onPress={askDelete} loading={remove.isPending} disabled={busy} />
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="small" tone="md" weight="medium">
        {label}
      </Text>
      {children}
    </View>
  );
}

function ValueRow({ value, muted, onClear, clearLabel }: { value: string; muted: boolean; onClear?: () => void; clearLabel: string }) {
  return (
    <View style={styles.valueRow}>
      <Text variant="body" tone={muted ? 'mute' : 'hi'} style={{ flex: 1 }}>
        {value}
      </Text>
      {onClear && <IconButton icon={X} label={clearLabel} onPress={onClear} />}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, paddingBottom: space.xxxl * 2, gap: space.xxl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  valueRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: space.sm },
  completedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
