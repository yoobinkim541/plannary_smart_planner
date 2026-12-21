// Calendar-date helpers. Due dates are local calendar days ("YYYY-MM-DD"), never instants, so they are compared as
// strings after converting "now" to the device's local day.

const pad = (n: number) => String(n).padStart(2, '0');

export function localISODate(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso: string, days: number): string {
  const d = parseLocalDate(iso);
  d.setDate(d.getDate() + days);
  return localISODate(d);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseLocalDate(to).getTime() - parseLocalDate(from).getTime()) / 86400000);
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function weekdayName(iso: string): string {
  return `${WEEKDAYS[parseLocalDate(iso).getDay()]}요일`;
}

/** "12월 20일 토요일" */
export function longDate(iso: string): string {
  const d = parseLocalDate(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${weekdayName(iso)}`;
}

/** Short label for a due date relative to today: 오늘, 내일, 어제, 수요일 (within a week), 12월 31일, 2027년 1월 3일. */
export function relativeDayLabel(iso: string, today: string = localISODate()): string {
  const diff = daysBetween(today, iso);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === 2) return '모레';
  if (diff === -1) return '어제';
  if (diff > 2 && diff < 7) return weekdayName(iso);
  const d = parseLocalDate(iso);
  const sameYear = d.getFullYear() === parseLocalDate(today).getFullYear();
  return sameYear ? `${d.getMonth() + 1}월 ${d.getDate()}일` : `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

/** "오늘 18:00", "내일", "3일 지남" style label for a task's due date and time. */
export function dueLabel(dueDate: string | null, dueTime: string | null, today: string = localISODate()): string | null {
  if (!dueDate) return null;
  const diff = daysBetween(today, dueDate);
  if (diff < -1) return `${-diff}일 지남`;
  const day = relativeDayLabel(dueDate, today);
  return dueTime ? `${day} ${dueTime}` : day;
}

/** Local Date for a task's due moment; tasks without a time are due at 09:00. */
export function dueMoment(dueDate: string, dueTime: string | null): Date {
  const d = parseLocalDate(dueDate);
  const [h, m] = (dueTime ?? '09:00').split(':').map(Number);
  d.setHours(Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0, 0, 0);
  return d;
}

export function timeString(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
