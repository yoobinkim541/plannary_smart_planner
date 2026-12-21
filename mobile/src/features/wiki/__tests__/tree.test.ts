import type { WikiPage } from '../../../lib/types';
import { buildTree, countDescendants, flattenTree, searchTree } from '../tree';

const page = (id: string, parentId: string | null, orderIndex: number, title = id, createdAt = '2026-01-01T00:00:00.000Z'): WikiPage => ({
  id,
  title,
  parentId,
  projectId: null,
  icon: null,
  coverUrl: null,
  orderIndex,
  content: { blocks: [] },
  tags: [],
  createdAt,
  updatedAt: createdAt,
});

const pages = [
  page('db', null, 2, '데이터베이스'),
  page('os', null, 1, '운영체제'),
  page('norm', 'db', 1, '정규화'),
  page('tx', 'db', 0, '트랜잭션'),
  page('iso', 'tx', 0, '격리 수준'),
  page('lost', 'missing-parent', 0, '부모 없는 페이지'),
  page('late', null, 1, '같은 순서, 늦게 만듦', '2026-02-01T00:00:00.000Z'),
];

const ids = (rows: { page: WikiPage }[]) => rows.map((r) => r.page.id);

describe('wiki tree', () => {
  it('orders siblings by orderIndex, then creation time, and keeps orphans at the root', () => {
    const tree = buildTree(pages);
    expect(tree.roots.map((p) => p.id)).toEqual(['lost', 'os', 'late', 'db']);
    expect(tree.children.get('db')?.map((p) => p.id)).toEqual(['tx', 'norm']);
  });

  it('expands root pages by default and nothing deeper', () => {
    const rows = flattenTree(buildTree(pages), {});
    expect(ids(rows)).toEqual(['lost', 'os', 'late', 'db', 'tx', 'norm']);
    const tx = rows.find((r) => r.page.id === 'tx')!;
    expect(tx).toMatchObject({ depth: 1, childCount: 1, expanded: false });
    expect(rows.find((r) => r.page.id === 'db')).toMatchObject({ depth: 0, childCount: 2, expanded: true });
  });

  it('follows the expanded choices the user made', () => {
    const rows = flattenTree(buildTree(pages), { db: true, tx: true });
    expect(ids(rows)).toEqual(['lost', 'os', 'late', 'db', 'tx', 'iso', 'norm']);
    expect(rows.find((r) => r.page.id === 'iso')?.depth).toBe(2);
    expect(ids(flattenTree(buildTree(pages), { db: false }))).toEqual(['lost', 'os', 'late', 'db']);
  });

  it('survives a parent loop instead of recursing forever', () => {
    const tree = buildTree([page('a', 'b', 0), page('b', 'a', 0), page('root', null, 0)]);
    expect(ids(flattenTree(tree, {}))).toEqual(['root']);
    expect(countDescendants(tree, 'a')).toBe(1);
  });

  it('searches titles across every depth as a flat list with the parent named', () => {
    const rows = searchTree(buildTree(pages), '  격리 ');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ depth: 0, parentTitle: '트랜잭션' });
    expect(searchTree(buildTree(pages), '')).toEqual([]);
  });

  it('counts every page a delete would take with it', () => {
    const tree = buildTree(pages);
    expect(countDescendants(tree, 'db')).toBe(3);
    expect(countDescendants(tree, 'iso')).toBe(0);
  });
});
