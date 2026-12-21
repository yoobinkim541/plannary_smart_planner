// Local copy of a wiki page being read or edited, saved 1.5s after the last change, when edit mode ends, when the app
// goes to the background and when the screen closes. Server updates replace the copy only while nothing is unsaved.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useWikiMutations } from '@/lib/data';
import type { WikiPage } from '@/lib/types';
import { decodeBlocks, type Block } from '@/lib/wiki-blocks';

const SAVE_DELAY_MS = 1500;

export type SaveStatus =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'saving' }
  | { state: 'saved' }
  | { state: 'error'; message: string };

type Dirty = { blocks: boolean; title: boolean; icon: boolean };
const CLEAN: Dirty = { blocks: false, title: false, icon: false };

export function usePageDraft(page: WikiPage | undefined, editing: boolean) {
  const { rename, saveContent } = useWikiMutations();
  const saveBlocks = saveContent.mutateAsync;
  const saveMeta = rename.mutateAsync;
  const pageId = page?.id;

  const [blocks, setBlocks] = useState<Block[]>(() => decodeBlocks(page?.content.blocks));
  const [title, setTitleState] = useState(page?.title ?? '');
  const [icon, setIconState] = useState(page?.icon ?? '');
  const [status, setStatus] = useState<SaveStatus>({ state: 'idle' });

  // Refs hold the latest values so a save started by a timer or an unmount sends what the user last typed.
  const blocksRef = useRef(blocks);
  const titleRef = useRef(title);
  const iconRef = useRef(icon);
  const dirty = useRef<Dirty>({ ...CLEAN });
  const inFlight = useRef(false);
  const again = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editingRef = useRef(editing);
  const loadedId = useRef<string | null>(null);

  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  // Take the server's version on first load, and later when it changes while there is nothing unsaved here.
  useEffect(() => {
    if (!page) return;
    if (loadedId.current === page.id) {
      const d = dirty.current;
      if (editingRef.current || inFlight.current || d.blocks || d.title || d.icon) return;
    }
    loadedId.current = page.id;
    const next = decodeBlocks(page.content.blocks);
    blocksRef.current = next;
    titleRef.current = page.title;
    iconRef.current = page.icon ?? '';
    setBlocks(next);
    setTitleState(page.title);
    setIconState(page.icon ?? '');
  }, [page]);

  /** Saves whatever is unsaved. A call made while a save is running makes that save go round once more. */
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!pageId) return;
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        again.current = false;
        const todo = dirty.current;
        if (!todo.blocks && !todo.title && !todo.icon) break;
        dirty.current = { ...CLEAN };
        setStatus({ state: 'saving' });
        try {
          // Content first: the rename refetches the page list, which then already carries the new blocks.
          if (todo.blocks) await saveBlocks({ id: pageId, blocks: blocksRef.current });
          if (todo.title || todo.icon) {
            await saveMeta({
              id: pageId,
              title: todo.title ? titleRef.current.trim() : undefined,
              icon: todo.icon ? iconRef.current.trim() : undefined,
            });
          }
          setStatus({ state: 'saved' });
        } catch (err) {
          const d = dirty.current;
          dirty.current = { blocks: d.blocks || todo.blocks, title: d.title || todo.title, icon: d.icon || todo.icon };
          setStatus({ state: 'error', message: err instanceof Error ? err.message : '잠시 뒤 다시 시도해 주세요.' });
          break;
        }
      } while (again.current);
    } finally {
      inFlight.current = false;
    }
  }, [pageId, saveBlocks, saveMeta]);

  const schedule = useCallback(
    (immediate: boolean) => {
      clearTimeout(timer.current);
      setStatus({ state: 'pending' });
      if (immediate) flush();
      else timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  /** Applies a change to the block list; `immediate` saves right away (a todo ticked while reading). */
  const updateBlocks = useCallback(
    (change: (list: Block[]) => Block[], immediate = false) => {
      const next = change(blocksRef.current);
      if (next === blocksRef.current) return;
      blocksRef.current = next;
      setBlocks(next);
      dirty.current.blocks = true;
      schedule(immediate);
    },
    [schedule],
  );

  const setTitle = useCallback(
    (next: string) => {
      titleRef.current = next;
      setTitleState(next);
      dirty.current.title = true;
      schedule(false);
    },
    [schedule],
  );

  const setIcon = useCallback(
    (next: string) => {
      iconRef.current = next;
      setIconState(next);
      dirty.current.icon = true;
      schedule(false);
    },
    [schedule],
  );

  /** Drops unsaved changes (the page is being deleted). */
  const discard = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = { ...CLEAN };
    again.current = false;
  }, []);

  // Save when the app goes to the background and when the screen closes.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flush();
    });
    return () => {
      sub.remove();
      flush();
    };
  }, [flush]);

  return { blocks, title, icon, status, updateBlocks, setTitle, setIcon, flush, discard };
}
