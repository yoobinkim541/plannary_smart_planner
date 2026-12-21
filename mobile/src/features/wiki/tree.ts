// Wiki page tree: `parentId` links pages, siblings sort by orderIndex then createdAt (the server's list order).
import type { WikiPage } from '@/lib/types';

export type WikiTree = {
  roots: WikiPage[];
  /** Children of each page id, sorted. Pages without children have no entry. */
  children: Map<string, WikiPage[]>;
  byId: Map<string, WikiPage>;
};

export type TreeRow = {
  page: WikiPage;
  depth: number;
  childCount: number;
  expanded: boolean;
  /** Title of the parent page; set only in search results, where rows lose their indentation. */
  parentTitle?: string;
};

const bySiblingOrder = (a: WikiPage, b: WikiPage) =>
  a.orderIndex - b.orderIndex || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

/** Pages whose parent is missing (deleted, or not yet synced) show at the root so they stay reachable. */
export function buildTree(pages: WikiPage[]): WikiTree {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const roots: WikiPage[] = [];
  const children = new Map<string, WikiPage[]>();
  for (const page of pages) {
    const parentId = page.parentId && page.parentId !== page.id && byId.has(page.parentId) ? page.parentId : null;
    if (!parentId) {
      roots.push(page);
      continue;
    }
    const siblings = children.get(parentId);
    if (siblings) siblings.push(page);
    else children.set(parentId, [page]);
  }
  roots.sort(bySiblingOrder);
  for (const siblings of children.values()) siblings.sort(bySiblingOrder);
  return { roots, children, byId };
}

/**
 * Visible rows of the tree in display order. `expanded` holds the user's choices; a page without a choice is
 * expanded when it sits at the root level.
 */
export function flattenTree(tree: WikiTree, expanded: Record<string, boolean>): TreeRow[] {
  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  const walk = (pages: WikiPage[], depth: number) => {
    for (const page of pages) {
      if (seen.has(page.id)) continue; // a parent loop would otherwise recurse forever
      seen.add(page.id);
      const kids = tree.children.get(page.id) ?? [];
      const open = kids.length > 0 && (expanded[page.id] ?? depth === 0);
      rows.push({ page, depth, childCount: kids.length, expanded: open });
      if (open) walk(kids, depth + 1);
    }
  };
  walk(tree.roots, 0);
  return rows;
}

/** Pages whose title contains the query (case-insensitive), as a flat list in tree order. */
export function searchTree(tree: WikiTree, query: string): TreeRow[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  const walk = (pages: WikiPage[]) => {
    for (const page of pages) {
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      const kids = tree.children.get(page.id) ?? [];
      if (page.title.toLocaleLowerCase().includes(needle)) {
        const parent = page.parentId ? tree.byId.get(page.parentId) : undefined;
        rows.push({ page, depth: 0, childCount: kids.length, expanded: false, parentTitle: parent?.title });
      }
      walk(kids);
    }
  };
  walk(tree.roots);
  return rows;
}

/** Number of pages below `id` (children, grandchildren, ...); deleting a page removes all of them too. */
export function countDescendants(tree: WikiTree, id: string): number {
  let count = 0;
  const seen = new Set<string>([id]);
  const stack = [...(tree.children.get(id) ?? [])];
  while (stack.length) {
    const page = stack.pop()!;
    if (seen.has(page.id)) continue;
    seen.add(page.id);
    count += 1;
    stack.push(...(tree.children.get(page.id) ?? []));
  }
  return count;
}
