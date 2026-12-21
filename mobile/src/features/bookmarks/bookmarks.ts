// Pure helpers for the bookmark screen: tag input parsing, tag filter counts, host and letter tile.
import type { Bookmark } from '../../lib/types';
import { hashString } from '../notes/board';

/** "react, 과제,  react" → ["react", "과제"]: trimmed, empty parts dropped, first spelling kept. */
export function parseTags(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of input.split(/[,，]/)) {
    const tag = part.trim().replace(/^#/, '').trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export type TagCount = { tag: string; count: number };

/** Every tag with the number of bookmarks carrying it, most used first, then by name. */
export function tagCounts(bookmarks: Bookmark[]): TagCount[] {
  const counts = new Map<string, number>();
  for (const b of bookmarks) for (const tag of b.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));
}

export function filterByTag(bookmarks: Bookmark[], tag: string | null): Bookmark[] {
  return tag === null ? bookmarks : bookmarks.filter((b) => b.tags.includes(tag));
}

/** Host without "www.", read with a regex (React Native's URL polyfill does not implement hostname). */
export function hostOf(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/?#:]+)/i.exec(url.trim());
  return m ? m[1].replace(/^www\./i, '').toLowerCase() : url;
}

/** Tile fills, all dark enough for a white letter (≥ 4.5:1). */
const TILE_COLORS = ['#0f7a6a', '#1d4ed8', '#6d28d9', '#be185d', '#c2410c', '#a16207', '#15803d', '#0e7490', '#475569'];

/** First letter of the title (upper-cased) and a fill picked by hashing the title, so a site keeps its color. */
export function letterTile(title: string): { letter: string; color: string } {
  const first = Array.from(title.trim())[0] ?? '?';
  return { letter: first.toUpperCase(), color: TILE_COLORS[hashString(title.trim().toLowerCase()) % TILE_COLORS.length] };
}
