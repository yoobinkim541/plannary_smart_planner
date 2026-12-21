/** Home subtitle: one plain sentence about today's tasks. */
export function todaySummary({ todayTotal, todayDone }: { todayTotal: number; todayDone: number }): string {
  if (todayTotal === 0) return '오늘 마감인 작업이 없어요';
  if (todayDone === todayTotal) return `오늘 할 일 ${todayTotal}개를 모두 끝냈어요`;
  if (todayDone === 0) return `오늘 할 일이 ${todayTotal}개 있어요`;
  return `오늘 할 일 ${todayTotal}개 중 ${todayDone}개를 끝냈어요`;
}

/** Second subtitle line, shown in the error tone; null when nothing is overdue. */
export function overdueSummary(overdue: number): string | null {
  return overdue > 0 ? `지난 작업 ${overdue}개가 남아 있어요` : null;
}

/** Reminder choices in the task editor, in minutes before the due moment. */
export const REMINDER_OPTIONS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: '정시' },
  { minutes: 10, label: '10분 전' },
  { minutes: 60, label: '1시간 전' },
  { minutes: 1440, label: '하루 전' },
];

/** Adds or removes `minutes`, keeping the list unique and largest first (the order the server returns). */
export function toggleReminder(list: readonly number[], minutes: number): number[] {
  const next = list.includes(minutes) ? list.filter((m) => m !== minutes) : [...list, minutes];
  return [...new Set(next)].sort((a, b) => b - a);
}
