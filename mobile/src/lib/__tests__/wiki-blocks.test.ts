import type { StoredBlock } from '../types';
import { decodeBlocks, encodeBlock, escapeInlineHtml, stripInlineHtml } from '../wiki-blocks';

const stored: StoredBlock[] = [
  { id: 'p1', type: 'paragraph', data: { text: '<b>정규화</b>는 중복을 줄인다' } },
  { id: 't1', type: 'table', data: { content: [['격리 수준', '더티 리드'], ['READ COMMITTED', '막음']], withHeadings: true } },
  { id: 'l1', type: 'list', data: { style: 'unordered', items: [{ content: '1NF', items: [{ content: 'nested', items: [] }] }] } },
  { id: 'q1', type: 'quote', data: { text: '인용', caption: '출처', alignment: 'center' } },
  { id: 'x1', type: 'task', data: { taskId: 'abc', text: '웹 전용 블록' } },
  { id: 'p2', type: 'paragraph', data: { text: '고칠 문단' } },
];

describe('wiki block codec', () => {
  it('saves untouched blocks exactly as they came, even fields the app does not model', () => {
    const blocks = decodeBlocks(stored);
    expect(blocks.map(encodeBlock)).toEqual(stored);
  });

  it('re-encodes only the block that was edited', () => {
    const blocks = decodeBlocks(stored);
    const edited = blocks.map((b) => (b.id === 'p2' && b.type === 'p' ? { ...b, content: escapeInlineHtml('a < b & c') } : b));
    const out = edited.map(encodeBlock);
    expect(out.slice(0, 5)).toEqual(stored.slice(0, 5));
    expect(out[5]).toEqual({ id: 'p2', type: 'paragraph', data: { text: 'a &lt; b &amp; c' } });
  });

  it('keeps unknown web blocks as read-only passthroughs', () => {
    const [, , , , unknown] = decodeBlocks(stored);
    expect(unknown.type).toBe('unknown');
    expect(encodeBlock(unknown)).toBe(stored[4]);
  });

  it('shows web inline HTML as plain text', () => {
    expect(stripInlineHtml('<b>굵게</b> &amp; <a href="x">링크</a><br>다음 줄')).toBe('굵게 & 링크\n다음 줄');
  });

  it('starts an empty page with one empty paragraph', () => {
    const [only] = decodeBlocks([]);
    expect(only.type).toBe('p');
  });
});

describe('editing a block keeps what the app does not model', () => {
  it('keeps table headings and quote caption when their text changes', () => {
    const blocks = decodeBlocks(stored);
    const edited = blocks.map((b) => {
      if (b.type === 'table') return { ...b, rows: [['수준', '더티 리드'], ['READ COMMITTED', '막음']] };
      if (b.type === 'quote') return { ...b, content: '바뀐 인용' };
      return b;
    });
    const out = edited.map(encodeBlock);
    expect(out[1]).toEqual({ id: 't1', type: 'table', data: { content: [['수준', '더티 리드'], ['READ COMMITTED', '막음']], withHeadings: true } });
    expect(out[3]).toEqual({ id: 'q1', type: 'quote', data: { text: '바뀐 인용', caption: '출처', alignment: 'center' } });
  });
});
