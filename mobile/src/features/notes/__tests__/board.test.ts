import type { Note } from '../../../lib/types';
import { NOTE_COLORS } from '../../../ui/theme';
import { estimateNoteHeight, masonryRows, noteDateLabel, notePaper, noteTilt, sortNotesNewestFirst } from '../board';

const note = (id: string, text: string, createdAt = '2026-12-01T00:00:00.000Z'): Note => ({
  id, text, color: 'yellow', x: 80, y: 80, archived: false, createdAt,
});

describe('noteTilt', () => {
  it('is the same for the same id and stays within ±1.5°', () => {
    const ids = Array.from({ length: 500 }, (_, i) => `n${i}x${i * 7}`);
    for (const id of ids) {
      const tilt = noteTilt(id);
      expect(tilt).toBe(noteTilt(id));
      expect(Math.abs(tilt)).toBeLessThanOrEqual(1.5);
    }
  });

  it('spreads notes over both directions', () => {
    const tilts = Array.from({ length: 50 }, (_, i) => noteTilt(`note-${i}`));
    expect(tilts.some((t) => t < 0)).toBe(true);
    expect(tilts.some((t) => t > 0)).toBe(true);
  });
});

describe('notePaper', () => {
  it('falls back to yellow for an unknown color', () => {
    expect(notePaper('blue')).toBe(NOTE_COLORS.blue);
    expect(notePaper('#123456')).toBe(NOTE_COLORS.yellow);
    expect(notePaper('constructor')).toBe(NOTE_COLORS.yellow);
  });
});

describe('estimateNoteHeight', () => {
  it('grows with text and stops at eight lines', () => {
    const short = estimateNoteHeight('장보기', 140);
    const long = estimateNoteHeight('가'.repeat(60), 140);
    const huge = estimateNoteHeight('가'.repeat(2000), 140);
    expect(long).toBeGreaterThan(short);
    expect(huge).toBe(estimateNoteHeight('a\n'.repeat(40), 140));
  });
});

describe('masonryRows', () => {
  it('keeps every note once, in order within each column, and balances columns', () => {
    const notes = [note('a', '가'.repeat(80)), note('b', 'x'), note('c', 'y'), note('d', 'z'), note('e', 'w')];
    const [row] = masonryRows(notes, 140);
    expect(row.left.map((n) => n.id)).toEqual(['a', 'e']);
    expect(row.right.map((n) => n.id)).toEqual(['b', 'c', 'd']);
  });

  it('splits long boards into rows', () => {
    const notes = Array.from({ length: 23 }, (_, i) => note(`n${i}`, 'memo'));
    const rows = masonryRows(notes, 140, 10);
    expect(rows).toHaveLength(3);
    expect(rows.flatMap((r) => [...r.left, ...r.right])).toHaveLength(23);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });
});

describe('sortNotesNewestFirst', () => {
  it('puts the latest note first without mutating the input', () => {
    const input = [note('old', '', '2026-01-01T00:00:00.000Z'), note('new', '', '2026-12-01T00:00:00.000Z')];
    expect(sortNotesNewestFirst(input).map((n) => n.id)).toEqual(['new', 'old']);
    expect(input[0].id).toBe('old');
  });
});

describe('noteDateLabel', () => {
  const now = new Date(2026, 11, 20);
  it('omits the year for this year', () => {
    expect(noteDateLabel(new Date(2026, 11, 3, 12).toISOString(), now)).toBe('12월 3일');
    expect(noteDateLabel(new Date(2025, 0, 9, 12).toISOString(), now)).toBe('2025년 1월 9일');
    expect(noteDateLabel('nope', now)).toBe('');
  });
});
