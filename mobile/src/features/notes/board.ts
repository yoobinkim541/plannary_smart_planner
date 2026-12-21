// Pure layout logic for the sticky-note board: paper color, a stable tilt per note, and a two-column masonry split.
import type { Note } from '../../lib/types';
import { NOTE_COLORS, type NoteColor } from '../../ui/theme';

export const NOTE_COLOR_ORDER: NoteColor[] = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange', 'mint'];

export const NOTE_COLOR_NAMES: Record<NoteColor, string> = {
  yellow: '노랑',
  pink: '분홍',
  blue: '파랑',
  green: '초록',
  purple: '보라',
  orange: '주황',
  mint: '민트',
};

export function isNoteColor(color: string): color is NoteColor {
  return Object.prototype.hasOwnProperty.call(NOTE_COLORS, color);
}

/** Paper fill for a stored note color; unknown values fall back to yellow, as on the web board. */
export function notePaper(color: string): string {
  return isNoteColor(color) ? NOTE_COLORS[color] : NOTE_COLORS.yellow;
}

/** 32-bit FNV-1a. Deterministic across runs, so anything derived from an id never jumps between renders. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const MAX_TILT = 1.5;

/** Tilt in degrees within ±1.5, derived from the note id (client-chosen, so it survives the optimistic → saved swap). */
export function noteTilt(id: string): number {
  const step = hashString(id) % 301; // 0…300 → -1.50…+1.50 in 0.01° steps
  return (step - 150) / 100;
}

/** Newest first, so a new note appears at the top of the board. */
export function sortNotesNewestFirst(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => (a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? 1 : -1));
}

export const NOTE_MAX_LINES = 8;
export const NOTE_PADDING = 14;
export const NOTE_GAP = 12;
const BODY_FONT = 15;
const BODY_LINE = 22;
const DATE_BLOCK = 8 + 16; // gap + caption line

/** Rough rendered height of a note card whose text area is `innerWidth` wide. Wide (Hangul/CJK) glyphs count as 1em. */
export function estimateNoteHeight(text: string, innerWidth: number): number {
  const perLine = Math.max(1, innerWidth / BODY_FONT);
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let units = 0;
    for (let i = 0; i < paragraph.length; i += 1) units += paragraph.charCodeAt(i) >= 0x1100 ? 1 : 0.55;
    lines += Math.max(1, Math.ceil(units / perLine));
    if (lines >= NOTE_MAX_LINES) break;
  }
  return NOTE_PADDING * 2 + Math.min(lines, NOTE_MAX_LINES) * BODY_LINE + DATE_BLOCK;
}

export type MasonryRow = { key: string; left: Note[]; right: Note[] };

/**
 * Splits notes into list rows of up to `perRow` notes; inside a row each note goes to the shorter column by estimated
 * height. Rows keep the board virtualizable (a FlatList of rows) while still reading as a masonry wall.
 */
export function masonryRows(notes: Note[], innerWidth: number, perRow = 10): MasonryRow[] {
  const rows: MasonryRow[] = [];
  for (let start = 0; start < notes.length; start += perRow) {
    const row: MasonryRow = { key: `row-${start / perRow}`, left: [], right: [] };
    let leftHeight = 0;
    let rightHeight = 0;
    for (const note of notes.slice(start, start + perRow)) {
      const h = estimateNoteHeight(note.text, innerWidth) + NOTE_GAP;
      if (leftHeight <= rightHeight) {
        row.left.push(note);
        leftHeight += h;
      } else {
        row.right.push(note);
        rightHeight += h;
      }
    }
    rows.push(row);
  }
  return rows;
}

/** "12월 3일" for this year, "2025년 12월 3일" otherwise; empty for an unreadable timestamp. */
export function noteDateLabel(createdAt: string, now: Date = new Date()): string {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  const day = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return d.getFullYear() === now.getFullYear() ? day : `${d.getFullYear()}년 ${day}`;
}
