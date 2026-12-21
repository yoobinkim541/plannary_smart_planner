// Block edits made in the app. Every edit derives the next block from the current one with a spread, so key order and
// `raw` stay attached and encodeBlock can hand untouched blocks back exactly as the server stored them.
import {
  blockId, decodeBlock, escapeInlineHtml, stripInlineHtml, type Block, type CheckItem, type TextBlockType,
} from '@/lib/wiki-blocks';

export const TEXT_TYPES: { type: TextBlockType; label: string }[] = [
  { type: 'p', label: '본문' },
  { type: 'h1', label: '제목 1' },
  { type: 'h2', label: '제목 2' },
  { type: 'h3', label: '제목 3' },
  { type: 'quote', label: '인용' },
];

export type NewBlockKind = TextBlockType | 'ul' | 'ol' | 'todo' | 'code' | 'divider';

export const NEW_BLOCK_KINDS: { kind: NewBlockKind; label: string }[] = [
  { kind: 'p', label: '본문' },
  { kind: 'h1', label: '제목 1' },
  { kind: 'h2', label: '제목 2' },
  { kind: 'h3', label: '제목 3' },
  { kind: 'ul', label: '글머리 목록' },
  { kind: 'ol', label: '번호 목록' },
  { kind: 'todo', label: '체크리스트' },
  { kind: 'quote', label: '인용' },
  { kind: 'code', label: '코드' },
  { kind: 'divider', label: '구분선' },
];

export function newBlock(kind: NewBlockKind): Block {
  const id = blockId();
  switch (kind) {
    case 'ul':
    case 'ol':
      return { id, type: kind, items: [''] };
    case 'todo':
      return { id, type: 'todo', items: [{ text: '', checked: false }] };
    case 'code':
      return { id, type: 'code', content: '', language: 'plain' };
    case 'divider':
      return { id, type: 'divider' };
    default:
      return { id, type: kind, content: '' };
  }
}

export const isTextBlock = (b: Block): b is Extract<Block, { type: TextBlockType }> =>
  b.type === 'p' || b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'quote';

/** Blocks the app edits; the rest (tables, images, links, callouts, math, web-only types) are edited on the web. */
export const isEditableInApp = (b: Block) =>
  isTextBlock(b) || b.type === 'ul' || b.type === 'ol' || b.type === 'todo' || b.type === 'code' || b.type === 'divider';

/**
 * Inline-HTML field value for plain text typed in the app. When the text matches what the stored field shows, the
 * stored HTML comes back unchanged, so typing and undoing a change keeps the web formatting.
 */
export function htmlForPlain(plain: string, stored: string | undefined): string {
  return stored !== undefined && stripInlineHtml(stored) === plain ? stored : escapeInlineHtml(plain);
}

export function setText(block: Block, plain: string): Block {
  if (isTextBlock(block)) {
    const stored = block.raw ? decodeBlock(block.raw) : null;
    return { ...block, content: htmlForPlain(plain, stored && 'content' in stored ? stored.content : undefined) };
  }
  if (block.type === 'code') return { ...block, content: plain };
  return block;
}

export function setTextType(block: Block, type: TextBlockType): Block {
  return isTextBlock(block) && block.type !== type ? { ...block, type } : block;
}

export function setListItem(block: Block, index: number, plain: string): Block {
  // The block as the server stored it, so an item typed back to its stored text keeps its web formatting.
  const stored = block.raw ? decodeBlock(block.raw) : null;
  if (block.type === 'ul' || block.type === 'ol') {
    const original = stored && (stored.type === 'ul' || stored.type === 'ol') ? stored.items[index] : undefined;
    return { ...block, items: block.items.map((it, i) => (i === index ? htmlForPlain(plain, original) : it)) };
  }
  if (block.type === 'todo') {
    const original = stored?.type === 'todo' ? stored.items[index]?.text : undefined;
    return { ...block, items: block.items.map((it, i) => (i === index ? { ...it, text: htmlForPlain(plain, original) } : it)) };
  }
  return block;
}

export function toggleTodoItem(block: Block, index: number): Block {
  if (block.type !== 'todo') return block;
  return { ...block, items: block.items.map((it, i) => (i === index ? { ...it, checked: !it.checked } : it)) };
}

export function insertListItem(block: Block, after: number): Block {
  if (block.type === 'ul' || block.type === 'ol') return { ...block, items: [...block.items.slice(0, after + 1), '', ...block.items.slice(after + 1)] };
  if (block.type === 'todo') {
    const item: CheckItem = { text: '', checked: false };
    return { ...block, items: [...block.items.slice(0, after + 1), item, ...block.items.slice(after + 1)] };
  }
  return block;
}

export function removeListItem(block: Block, index: number): Block {
  if (block.type === 'ul' || block.type === 'ol') return { ...block, items: block.items.filter((_, i) => i !== index) };
  if (block.type === 'todo') return { ...block, items: block.items.filter((_, i) => i !== index) };
  return block;
}

export function moveBlock(blocks: Block[], index: number, delta: -1 | 1): Block[] {
  const target = index + delta;
  if (target < 0 || target >= blocks.length) return blocks;
  const next = blocks.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
