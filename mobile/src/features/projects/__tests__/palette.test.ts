import type { Task } from '../../../lib/types';
import { projectTaskSummary, taskCountLabel, withAlpha } from '../palette';

let seq = 0;
function task(overrides: Partial<Task>): Task {
  seq += 1;
  return {
    id: `t${seq}`, title: `task ${seq}`, memo: null, priority: 'medium', dueDate: null, dueTime: null, projectId: 'p1',
    imageUrl: null, completed: false, completedAt: null, completedDate: null, archived: false, orderIndex: seq,
    reminderMinutes: [], createdAt: '', updatedAt: '', ...overrides,
  };
}

describe('withAlpha', () => {
  it('converts short and long hex', () => {
    expect(withAlpha('#0f7a6a', 0.15)).toBe('rgba(15,122,106,0.15)');
    expect(withAlpha('#fff', 0.5)).toBe('rgba(255,255,255,0.5)');
    expect(withAlpha('teal', 0.5)).toBe('teal');
  });
});

describe('taskCountLabel', () => {
  it('reads as a count or an empty line', () => {
    expect(taskCountLabel(6, 3)).toBe('작업 6개 중 3개');
    expect(taskCountLabel(0, 0)).toBe('아직 작업이 없어요');
  });
});

describe('projectTaskSummary', () => {
  it('splits live project tasks and computes progress', () => {
    const tasks = [
      task({ dueDate: '2026-12-25' }),
      task({ dueDate: '2026-12-21' }),
      task({ completed: true, completedAt: '2026-12-01T00:00:00Z' }),
      task({ completed: true, completedAt: '2026-12-10T00:00:00Z' }),
      task({ archived: true }),
      task({ projectId: 'other' }),
    ];
    const s = projectTaskSummary(tasks, 'p1');
    expect(s.open.map((t) => t.dueDate)).toEqual(['2026-12-21', '2026-12-25']);
    expect(s.done.map((t) => t.completedAt)).toEqual(['2026-12-10T00:00:00Z', '2026-12-01T00:00:00Z']);
    expect(s.total).toBe(4);
    expect(s.percent).toBe(50);
  });

  it('is zero for a project without tasks', () => {
    expect(projectTaskSummary([], 'p1')).toMatchObject({ total: 0, ratio: 0, percent: 0 });
  });
});
