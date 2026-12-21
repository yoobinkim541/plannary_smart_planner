import type { StoredBlock } from '../../../lib/types';
import { decodeBlocks, encodeBlock, stripInlineHtml, type Block } from '../../../lib/wiki-blocks';
import { moveBlock, newBlock, setListItem, setText, setTextType, toggleTodoItem } from '../edit';

// A page as the web editor saves it: inline HTML, fields the app does not model, a block type the app does not know.
const stored: StoredBlock[] = [
  { id: 'h', type: 'header', data: { text: '트랜잭션 <i>정리</i>', level: 2 } },
  { id: 'p1', type: 'paragraph', data: { text: '<b>ACID</b>는 &amp; 네 가지 성질<br>다음 줄' } },
  { id: 't', type: 'table', data: { content: [['격리 수준', '더티 리드'], ['READ COMMITTED', '막음']], withHeadings: true, stretched: false } },
  { id: 'img', type: 'image', data: { file: { url: '/uploads/a.png', width: 640 }, caption: '<i>그림 1</i>', withBorder: false } },
  { id: 'l', type: 'list', data: { style: 'unordered', items: [{ content: '<b>원자성</b>', items: [{ content: '하위', items: [] }] }, { content: '일관성', items: [] }] } },
  { id: 'q', type: 'quote', data: { text: '인용문', caption: '출처', alignment: 'center' } },
  { id: 'c', type: 'checklist', data: { items: [{ text: '복습', checked: false }, { text: '<b>과제</b>', checked: true }] } },
  { id: 'x', type: 'task', data: { taskId: 'abc', text: '웹 전용 블록' } },
  { id: 'p2', type: 'paragraph', data: { text: '고칠 <a href="https://x.y">문단</a>' } },
];

const edit = (blocks: Block[], id: string, fn: (b: Block) => Block) => blocks.map((b) => (b.id === id ? fn(b) : b));

describe('editing wiki blocks in the app', () => {
  it('saves every untouched block exactly as stored when one paragraph is edited', () => {
    const blocks = edit(decodeBlocks(stored), 'p2', (b) => setText(b, '고친 문단 a < b & c'));
    const out = blocks.map(encodeBlock);
    expect(out.slice(0, 8)).toEqual(stored.slice(0, 8));
    out.slice(0, 8).forEach((b, i) => expect(b).toBe(stored[i]));
    expect(out[8]).toEqual({ id: 'p2', type: 'paragraph', data: { text: '고친 문단 a &lt; b &amp; c' } });
  });

  it('stores line breaks typed in the app as <br>', () => {
    const [block] = edit(decodeBlocks([stored[1]]), 'p1', (b) => setText(b, '첫 줄\n둘째 줄'));
    expect(encodeBlock(block)).toEqual({ id: 'p1', type: 'paragraph', data: { text: '첫 줄<br>둘째 줄' } });
  });

  it('keeps the web formatting when the text is typed back to what it showed', () => {
    const [original] = decodeBlocks([stored[1]]);
    const shown = original.type === 'p' ? stripInlineHtml(original.content) : '';
    const changed = setText(original, `${shown}!`);
    const restored = setText(changed, shown);
    expect(encodeBlock(restored)).toBe(stored[1]);
  });

  it('re-encodes a list item edit and leaves the other items as their stored HTML', () => {
    const [list] = decodeBlocks([stored[4]]);
    const out = encodeBlock(setListItem(list, 1, '일관성 & 격리'));
    expect(out).toEqual({ id: 'l', type: 'list', data: { style: 'unordered', items: ['<b>원자성</b>', '일관성 &amp; 격리'] } });
  });

  it('ticks a todo without touching the item text', () => {
    const [todo] = decodeBlocks([stored[6]]);
    const out = encodeBlock(toggleTodoItem(todo, 0));
    expect(out).toEqual({ id: 'c', type: 'checklist', data: { items: [{ text: '복습', checked: true }, { text: '<b>과제</b>', checked: true }] } });
    expect(encodeBlock(toggleTodoItem(toggleTodoItem(todo, 0), 0))).toBe(stored[6]);
  });

  it('changes a text block type and keeps its stored HTML', () => {
    const [p] = decodeBlocks([stored[1]]);
    expect(encodeBlock(setTextType(p, 'h3'))).toEqual({ id: 'p1', type: 'header', data: { text: stored[1].data!.text, level: 3 } });
  });

  it('moves blocks without re-encoding them', () => {
    const moved = moveBlock(decodeBlocks(stored), 0, 1).map(encodeBlock);
    expect(moved[0]).toBe(stored[1]);
    expect(moved[1]).toBe(stored[0]);
    expect(moveBlock(decodeBlocks(stored), 0, -1).map(encodeBlock)).toEqual(stored);
  });

  it('creates new blocks without a stored form', () => {
    const block = setText(newBlock('quote'), '새 인용');
    expect(block.raw).toBeUndefined();
    expect(encodeBlock(block)).toMatchObject({ type: 'quote', data: { text: '새 인용' } });
  });
});
