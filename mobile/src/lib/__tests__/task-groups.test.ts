import { dueLabel, relativeDayLabel } from '../dates';
import { sectionTasks, taskCounts, todayTasks, upcomingTasks } from '../task-groups';
import type { Task } from '../types';

const TODAY = '2026-12-20'; // a Sunday

let seq = 0;
function task(overrides: Partial<Task>): Task {
  seq += 1;
  return {
    id: `t${seq}`,
    title: `task ${seq}`,
    memo: null,
    priority: 'medium',
    dueDate: null,
    dueTime: null,
    projectId: null,
    imageUrl: null,
    completed: false,
    completedAt: null,
    completedDate: null,
    archived: false,
    orderIndex: seq,
    reminderMinutes: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('today list', () => {
  it('keeps tasks finished today visible and drops ones finished earlier', () => {
    const doneToday = task({ dueDate: TODAY, completed: true, completedDate: TODAY });
    const doneYesterday = task({ dueDate: '2026-12-19', completed: true, completedDate: '2026-12-19' });
    const open = task({ dueDate: TODAY });
    const overdue = task({ dueDate: '2026-12-18' });
    const list = todayTasks([doneToday, doneYesterday, open, overdue], TODAY);
    expect(list.map((t) => t.id)).toEqual([overdue.id, open.id, doneToday.id]);
    expect(taskCounts([doneToday, doneYesterday, open, overdue], TODAY)).toEqual({
      todayTotal: 3, todayDone: 1, todayLeft: 2, overdue: 1,
    });
  });

  it('never shows archived tasks', () => {
    expect(todayTasks([task({ dueDate: TODAY, archived: true })], TODAY)).toEqual([]);
  });
});

describe('sections', () => {
  it('groups the full list into overdue, today, each later day and undated', () => {
    const tasks = [
      task({ dueDate: '2026-12-25', title: 'christmas' }),
      task({ dueDate: TODAY, dueTime: '18:00', title: 'evening' }),
      task({ dueDate: TODAY, dueTime: '07:30', title: 'morning' }),
      task({ dueDate: '2026-12-21' }),
      task({ dueDate: '2026-12-10' }),
      task({ dueDate: null }),
      task({ dueDate: TODAY, completed: true, completedDate: TODAY }),
    ];
    const sections = sectionTasks(tasks, 'all', TODAY);
    expect(sections.map((s) => s.title)).toEqual(['지난 작업', '오늘', '내일', '금요일', '날짜 없음']);
    expect(sections[0].tone).toBe('overdue');
    expect(sections[1].data.map((t) => t.title)).toEqual(['morning', 'evening']);
  });

  it('upcoming stops after 30 days and done lists newest first', () => {
    const near = task({ dueDate: '2026-12-31' });
    const far = task({ dueDate: '2027-03-01' });
    expect(sectionTasks([near, far], 'upcoming', TODAY).flatMap((s) => s.data)).toEqual([near]);
    const older = task({ completed: true, completedAt: '2026-12-01T00:00:00Z' });
    const newer = task({ completed: true, completedAt: '2026-12-19T00:00:00Z' });
    expect(sectionTasks([older, newer], 'done', TODAY)[0].data).toEqual([newer, older]);
  });

  it('upcoming home list covers the next 7 days only', () => {
    const inWeek = task({ dueDate: '2026-12-27' });
    const later = task({ dueDate: '2026-12-28' });
    expect(upcomingTasks([inWeek, later], 7, TODAY)).toEqual([inWeek]);
  });
});

describe('date labels', () => {
  it('names nearby days and counts overdue ones', () => {
    expect(relativeDayLabel(TODAY, TODAY)).toBe('오늘');
    expect(relativeDayLabel('2026-12-21', TODAY)).toBe('내일');
    expect(relativeDayLabel('2026-12-24', TODAY)).toBe('목요일');
    expect(relativeDayLabel('2027-01-03', TODAY)).toBe('2027년 1월 3일');
    expect(dueLabel(TODAY, '18:00', TODAY)).toBe('오늘 18:00');
    expect(dueLabel('2026-12-17', null, TODAY)).toBe('3일 지남');
    expect(dueLabel(null, null, TODAY)).toBeNull();
  });
});
