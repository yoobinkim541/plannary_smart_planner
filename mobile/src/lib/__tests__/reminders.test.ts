import { planReminders } from '../reminders';
import type { Task } from '../types';

const base: Task = {
  id: 'a',
  title: '보고서 6쪽 작성',
  memo: null,
  priority: 'high',
  dueDate: '2026-12-21',
  dueTime: '18:00',
  projectId: null,
  imageUrl: null,
  completed: false,
  completedAt: null,
  completedDate: null,
  archived: false,
  orderIndex: 0,
  reminderMinutes: [1440, 60],
  createdAt: '',
  updatedAt: '',
};

describe('planReminders', () => {
  const now = new Date(2026, 11, 20, 12, 0); // local 2026-12-20 12:00

  it('schedules one notification per lead time and skips the ones already past', () => {
    const plan = planReminders([base], now);
    // 1440 min before 21st 18:00 is the 20th 18:00 (future); 60 min before is the 21st 17:00.
    expect(plan.map((r) => r.id)).toEqual(['reminder:a:1440', 'reminder:a:60']);
    expect(plan[0].fireAt).toEqual(new Date(2026, 11, 20, 18, 0));
    // Fires on the 21st, the due day itself, so the day reads "오늘" from the reader's point of view.
    expect(plan[1].body).toBe('1시간 뒤 마감이에요 (오늘 18:00)');
    expect(plan[0].body).toBe('1일 뒤 마감이에요 (내일 18:00)');

    const later = new Date(2026, 11, 20, 19, 0);
    expect(planReminders([base], later).map((r) => r.id)).toEqual(['reminder:a:60']);
  });

  it('uses 09:00 for tasks without a time and ignores done, archived and undated tasks', () => {
    const noTime = { ...base, id: 'b', dueTime: null, reminderMinutes: [0] };
    expect(planReminders([noTime], now)[0].fireAt).toEqual(new Date(2026, 11, 21, 9, 0));
    expect(planReminders([{ ...base, completed: true }, { ...base, archived: true }, { ...base, dueDate: null }], now)).toEqual([]);
  });

  it('keeps only the soonest 48 so Android alarm limits are never hit', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...base, id: `t${i}`, dueDate: '2026-12-25', reminderMinutes: [i] }));
    const plan = planReminders(many, now);
    expect(plan).toHaveLength(48);
    expect(plan[0].id).toBe('reminder:t59:59');
  });
});
