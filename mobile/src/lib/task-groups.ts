import { addDays, localISODate, relativeDayLabel } from './dates';
import type { Priority, Task } from './types';

export type TaskFilter = 'today' | 'upcoming' | 'all' | 'done';

export const FILTER_LABELS: Record<TaskFilter, string> = {
  today: '오늘',
  upcoming: '예정',
  all: '전체',
  done: '완료',
};

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/** Open tasks first by due date (undated last), then priority, then the user's manual order. */
export function compareTasks(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  if ((a.dueTime ?? '99') !== (b.dueTime ?? '99')) return (a.dueTime ?? '99') < (b.dueTime ?? '99') ? -1 : 1;
  if (a.priority !== b.priority) return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  return a.orderIndex - b.orderIndex;
}

const isLive = (t: Task) => !t.archived;

/** Today's list: open tasks due today or earlier, plus tasks finished today (so ticking one off does not hide it). */
export function todayTasks(tasks: Task[], today: string = localISODate()): Task[] {
  return tasks
    .filter((t) => isLive(t) && t.dueDate !== null && t.dueDate <= today && (!t.completed || t.completedDate === today))
    .sort((a, b) => Number(a.completed) - Number(b.completed) || compareTasks(a, b));
}

export type TaskSection = { key: string; title: string; tone: 'default' | 'overdue'; data: Task[] };

/** Groups for the task list. Section keys are stable so the list keeps its scroll position across refetches. */
export function sectionTasks(tasks: Task[], filter: TaskFilter, today: string = localISODate()): TaskSection[] {
  const live = tasks.filter(isLive);
  if (filter === 'done') {
    const done = live
      .filter((t) => t.completed)
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
    return done.length ? [{ key: 'done', title: '완료한 작업', tone: 'default', data: done }] : [];
  }
  const open = live.filter((t) => !t.completed).sort(compareTasks);
  const sections: TaskSection[] = [];
  const push = (key: string, title: string, data: Task[], tone: TaskSection['tone'] = 'default') => {
    if (data.length) sections.push({ key, title, tone, data });
  };

  if (filter === 'today') {
    push('overdue', '지난 작업', open.filter((t) => t.dueDate !== null && t.dueDate < today), 'overdue');
    push('today', '오늘', todayTasks(tasks, today).filter((t) => t.dueDate === today || t.completed));
    return sections;
  }

  const upcomingLimit = filter === 'upcoming' ? addDays(today, 30) : null;
  push('overdue', '지난 작업', filter === 'all' ? open.filter((t) => t.dueDate !== null && t.dueDate < today) : [], 'overdue');
  if (filter === 'all') push('today', '오늘', open.filter((t) => t.dueDate === today));

  const future = open.filter((t) => t.dueDate !== null && t.dueDate > today && (!upcomingLimit || t.dueDate <= upcomingLimit));
  const byDay = new Map<string, Task[]>();
  for (const t of future) {
    const list = byDay.get(t.dueDate as string) ?? [];
    list.push(t);
    byDay.set(t.dueDate as string, list);
  }
  for (const [day, list] of byDay) push(`day-${day}`, relativeDayLabel(day, today), list);
  if (filter === 'all') push('undated', '날짜 없음', open.filter((t) => t.dueDate === null));
  return sections;
}

export function taskCounts(tasks: Task[], today: string = localISODate()) {
  const list = todayTasks(tasks, today);
  const done = list.filter((t) => t.completed).length;
  const overdue = tasks.filter((t) => isLive(t) && !t.completed && t.dueDate !== null && t.dueDate < today).length;
  return { todayTotal: list.length, todayDone: done, todayLeft: list.length - done, overdue };
}

/** Open tasks due after today within `days`, soonest first (home "다가오는 일"). */
export function upcomingTasks(tasks: Task[], days = 7, today: string = localISODate()): Task[] {
  const limit = addDays(today, days);
  return tasks
    .filter((t) => isLive(t) && !t.completed && t.dueDate !== null && t.dueDate > today && t.dueDate <= limit)
    .sort(compareTasks);
}
