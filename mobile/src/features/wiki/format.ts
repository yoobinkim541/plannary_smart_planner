import { localISODate, relativeDayLabel, timeString } from '@/lib/dates';

/** "오늘 14:05", "어제 09:30", "12월 3일 18:00" for a server timestamp, in local time. */
export function savedAtLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${relativeDayLabel(localISODate(d), localISODate(now))} ${timeString(d)}`;
}
