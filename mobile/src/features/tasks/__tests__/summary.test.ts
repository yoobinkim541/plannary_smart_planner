import { overdueSummary, todaySummary, toggleReminder } from '../summary';

describe('todaySummary', () => {
  it('describes each state of the day', () => {
    expect(todaySummary({ todayTotal: 0, todayDone: 0 })).toBe('오늘 마감인 작업이 없어요');
    expect(todaySummary({ todayTotal: 3, todayDone: 0 })).toBe('오늘 할 일이 3개 있어요');
    expect(todaySummary({ todayTotal: 3, todayDone: 1 })).toBe('오늘 할 일 3개 중 1개를 끝냈어요');
    expect(todaySummary({ todayTotal: 3, todayDone: 3 })).toBe('오늘 할 일 3개를 모두 끝냈어요');
  });
});

describe('overdueSummary', () => {
  it('is empty when nothing is overdue', () => {
    expect(overdueSummary(0)).toBeNull();
    expect(overdueSummary(2)).toBe('지난 작업 2개가 남아 있어요');
  });
});

describe('toggleReminder', () => {
  it('adds and removes while keeping the list unique and largest first', () => {
    expect(toggleReminder([], 10)).toEqual([10]);
    expect(toggleReminder([10], 1440)).toEqual([1440, 10]);
    expect(toggleReminder([1440, 60, 0], 60)).toEqual([1440, 0]);
    expect(toggleReminder([10, 10], 0)).toEqual([10, 0]);
  });
});
