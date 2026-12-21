import type { Bookmark } from '../../../lib/types';
import { filterByTag, hostOf, letterTile, parseTags, tagCounts } from '../bookmarks';

const bm = (id: string, title: string, tags: string[]): Bookmark => ({ id, url: `https://${id}.com`, title, tags, createdAt: '' });

describe('parseTags', () => {
  it('trims, drops empties and duplicates, accepts # and full-width commas', () => {
    expect(parseTags(' react, 과제,, #React ，디자인 ')).toEqual(['react', '과제', '디자인']);
    expect(parseTags('   ')).toEqual([]);
  });
});

describe('tagCounts', () => {
  it('counts tags and orders by use', () => {
    const list = [bm('a', 'A', ['db', 'sql']), bm('b', 'B', ['sql']), bm('c', 'C', [])];
    expect(tagCounts(list)).toEqual([{ tag: 'sql', count: 2 }, { tag: 'db', count: 1 }]);
    expect(filterByTag(list, 'sql').map((b) => b.id)).toEqual(['a', 'b']);
    expect(filterByTag(list, null)).toHaveLength(3);
  });
});

describe('hostOf', () => {
  it('reads the host without www', () => {
    expect(hostOf('https://www.Example.com/path?q=1')).toBe('example.com');
    expect(hostOf('http://user@docs.expo.dev:8080/x')).toBe('docs.expo.dev');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('letterTile', () => {
  it('uses the first letter and a stable color', () => {
    expect(letterTile('github')).toEqual(letterTile('github'));
    expect(letterTile('github').letter).toBe('G');
    expect(letterTile('  노션').letter).toBe('노');
    expect(letterTile('').letter).toBe('?');
  });
});
