// Project colors, icons and progress math shared by the project list and detail screens.
import { compareTasks } from '../../lib/task-groups';
import type { Task } from '../../lib/types';

export const PROJECT_COLORS: { value: string; name: string }[] = [
  { value: '#0f7a6a', name: '청록' },
  { value: '#2563eb', name: '파랑' },
  { value: '#10b981', name: '초록' },
  { value: '#f59e0b', name: '노랑' },
  { value: '#e11d48', name: '빨강' },
  { value: '#0ea5e9', name: '하늘' },
  { value: '#7c3aed', name: '보라' },
  { value: '#64748b', name: '회색' },
];

export const PROJECT_ICONS: { value: string; name: string }[] = [
  { value: '📁', name: '폴더' },
  { value: '📚', name: '책' },
  { value: '🗄️', name: '서류함' },
  { value: '🧮', name: '주판' },
  { value: '🏠', name: '집' },
  { value: '💼', name: '서류 가방' },
  { value: '🎯', name: '과녁' },
  { value: '✏️', name: '연필' },
];

/** `#rgb` or `#rrggbb` with an alpha channel as rgba(); other strings are returned unchanged. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** "작업 6개 중 3개", or a plain line when the project has no tasks yet. */
export function taskCountLabel(total: number, done: number): string {
  return total === 0 ? '아직 작업이 없어요' : `작업 ${total}개 중 ${done}개`;
}

export type ProjectTaskSummary = { open: Task[]; done: Task[]; total: number; ratio: number; percent: number };

/** Live (not archived) tasks of a project: open ones in list order, finished ones newest first. */
export function projectTaskSummary(tasks: Task[], projectId: string): ProjectTaskSummary {
  const open: Task[] = [];
  const done: Task[] = [];
  for (const t of tasks) {
    if (t.projectId !== projectId || t.archived) continue;
    (t.completed ? done : open).push(t);
  }
  open.sort(compareTasks);
  done.sort((a, b) => ((a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : (a.completedAt ?? '') > (b.completedAt ?? '') ? -1 : 0));
  const total = open.length + done.length;
  const ratio = total === 0 ? 0 : done.length / total;
  return { open, done, total, ratio, percent: Math.round(ratio * 100) };
}
