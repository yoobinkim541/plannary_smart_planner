// Wiki page content is stored as Editor.js blocks ({ type, data }). The web editor (redesign/src/lib/sql-bridge.jsx,
// decodeEditorJSBlock / encodeEditorJSBlock) works on a flatter shape; the app uses the same shape so a page edited
// on either side round-trips without losing blocks the other side does not edit.
import type { StoredBlock } from './types';

export type CheckItem = { text: string; checked: boolean };

/**
 * `raw` is the block exactly as the server stored it. encodeBlock returns it untouched while the decoded fields are
 * unchanged, so saving from the app never rewrites blocks it did not edit (table headings, nested list items, quote
 * captions, block types the app does not know).
 */
type Base = { id: string; raw?: StoredBlock };

export type Block = Base &
  (
    | { type: 'p' | 'h1' | 'h2' | 'h3' | 'quote'; content: string }
    | { type: 'divider' }
    | { type: 'ul' | 'ol'; items: string[] }
    | { type: 'todo'; items: CheckItem[] }
    | { type: 'code'; content: string; language: string }
    | { type: 'math'; content: string }
    | { type: 'table'; rows: string[][] }
    | { type: 'image'; url: string; caption: string }
    | { type: 'attach'; url: string; name: string }
    | { type: 'link'; url: string; title: string; description: string }
    | { type: 'callout'; variant: string; title: string; body: string }
    /** A block type only the web editor knows. Read-only in the app; saved back as it came. */
    | { type: 'unknown'; storedType: string; text: string }
  );

export type BlockType = Block['type'];
export type TextBlockType = 'p' | 'h1' | 'h2' | 'h3' | 'quote';

type Rec = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const rec = (value: unknown): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function blockId(): string {
  return `b${Math.random().toString(36).slice(2, 10)}`;
}

export function decodeBlock(b: StoredBlock): Block {
  return { ...decodeFields(b), raw: b };
}

function decodeFields(b: StoredBlock): Block {
  const d = rec(b.data);
  const file = rec(d.file);
  const meta = rec(d.meta);
  const id = b.id || blockId();
  switch (b.type) {
    case 'paragraph':
      return { id, type: 'p', content: str(d.text) };
    case 'header': {
      const level = Math.min(3, Math.max(1, Number(d.level) || 2));
      return { id, type: `h${level}` as 'h1' | 'h2' | 'h3', content: str(d.text) };
    }
    case 'quote':
      return { id, type: 'quote', content: str(d.text) };
    case 'delimiter':
      return { id, type: 'divider' };
    case 'list':
      return {
        id,
        type: d.style === 'ordered' ? 'ol' : 'ul',
        items: list(d.items).map((it) => (typeof it === 'string' ? it : str(rec(it).content))),
      };
    case 'checklist':
      return {
        id,
        type: 'todo',
        items: list(d.items).map((it) => ({ text: str(rec(it).text), checked: !!rec(it).checked })),
      };
    case 'code':
      return { id, type: 'code', content: str(d.code), language: str(d.language) || 'plain' };
    case 'math':
    case 'latex':
      return { id, type: 'math', content: str(d.formula) || str(d.text) };
    case 'table':
      return {
        id,
        type: 'table',
        rows: list(d.content).map((row) => list(row).map(str)),
      };
    case 'image':
      return { id, type: 'image', url: str(file.url) || str(d.url), caption: str(d.caption) };
    case 'attaches':
    case 'attach':
      return { id, type: 'attach', url: str(file.url), name: str(file.name) || str(d.title) };
    case 'linkTool':
    case 'link':
    case 'bookmark':
      return {
        id,
        type: 'link',
        url: str(d.link) || str(d.url),
        title: str(meta.title) || str(d.title),
        description: str(meta.description) || str(d.description),
      };
    case 'callout':
      return { id, type: 'callout', variant: str(d.type) || str(d.variant) || 'ok', title: str(d.title) || '포인트', body: str(d.text) || str(d.body) };
    default:
      return { id, type: 'unknown', storedType: b.type, text: str(d.text) };
  }
}

/** Decoded fields without id/raw, for "did the user change this block" comparisons. */
function fieldsOf(b: Block): string {
  const { id: _id, raw: _raw, ...fields } = b;
  return JSON.stringify(fields);
}

export function encodeBlock(b: Block): StoredBlock {
  if (b.raw && (b.type === 'unknown' || fieldsOf(decodeFields(b.raw)) === fieldsOf(b))) return b.raw;
  const fresh = encodeFields(b);
  // An edited block keeps stored fields the app does not model (table withHeadings, quote caption, image size...).
  if (b.raw && b.raw.type === fresh.type) return { ...b.raw, id: fresh.id, data: { ...rec(b.raw.data), ...fresh.data } };
  return fresh;
}

function encodeFields(b: Block): StoredBlock {
  const id = b.id;
  switch (b.type) {
    case 'unknown':
      return { id, type: b.storedType, data: { text: b.text } };
    case 'p':
      return { id, type: 'paragraph', data: { text: b.content } };
    case 'h1':
    case 'h2':
    case 'h3':
      return { id, type: 'header', data: { text: b.content, level: Number(b.type[1]) } };
    case 'quote':
      return { id, type: 'quote', data: { text: b.content } };
    case 'divider':
      return { id, type: 'delimiter', data: {} };
    case 'ul':
    case 'ol':
      return { id, type: 'list', data: { style: b.type === 'ol' ? 'ordered' : 'unordered', items: b.items } };
    case 'todo':
      return { id, type: 'checklist', data: { items: b.items.map((it) => ({ text: it.text, checked: it.checked })) } };
    case 'code':
      return { id, type: 'code', data: { code: b.content, language: b.language || 'plain' } };
    case 'math':
      return { id, type: 'math', data: { formula: b.content } };
    case 'table':
      return { id, type: 'table', data: { content: b.rows } };
    case 'image':
      return { id, type: 'image', data: { file: { url: b.url }, caption: b.caption } };
    case 'attach':
      return { id, type: 'attaches', data: { file: { url: b.url, name: b.name } } };
    case 'link':
      return { id, type: 'linkTool', data: { link: b.url, meta: { title: b.title, description: b.description } } };
    case 'callout':
      return { id, type: 'callout', data: { type: b.variant, title: b.title, text: b.body } };
  }
}

export function decodeBlocks(stored: StoredBlock[] | undefined): Block[] {
  const blocks = (stored ?? []).map(decodeBlock);
  return blocks.length ? blocks : [{ id: blockId(), type: 'p', content: '' }];
}

/** Text in web blocks may carry inline HTML from the web editor (<b>, <a>, <br>). The app shows and edits plain text. */
export function stripInlineHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Escapes plain text typed in the app so the web editor (which renders inline HTML) shows it literally. */
export function escapeInlineHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}
