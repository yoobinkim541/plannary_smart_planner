import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newClientId } from './api';
import { localISODate } from './dates';
import { queryKeys } from './query';
import type { Bookmark, Note, Project, Task, TaskInput, WikiPage } from './types';
import { encodeBlock, type Block } from './wiki-blocks';

// Queries per resource and the mutations screens use. Mutations that a user expects to see instantly (toggle,
// sticky-note edits) update the cache optimistically and roll back on error; the rest refetch after success.

export const useTasks = () => useQuery({ queryKey: queryKeys.tasks, queryFn: api.tasks });
export const useProjects = () => useQuery({ queryKey: queryKeys.projects, queryFn: api.projects });
export const useNotes = () => useQuery({ queryKey: queryKeys.notes, queryFn: api.notes });
export const useBookmarks = () => useQuery({ queryKey: queryKeys.bookmarks, queryFn: api.bookmarks });
export const useWiki = () => useQuery({ queryKey: queryKeys.wiki, queryFn: api.wiki });

/** Fields of a task as PUT /tasks/:id expects them (the endpoint replaces every field). */
export function taskToInput(task: Task): TaskInput {
  return {
    title: task.title,
    memo: task.memo,
    priority: task.priority,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    projectId: task.projectId,
    imageUrl: task.imageUrl,
    completed: task.completed,
    completedDate: task.completedDate,
    archived: task.archived,
    orderIndex: task.orderIndex,
    reminderMinutes: task.reminderMinutes,
  };
}

export function emptyTaskInput(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
    title: '',
    memo: null,
    priority: 'medium',
    dueDate: null,
    dueTime: null,
    projectId: null,
    imageUrl: null,
    completed: false,
    completedDate: null,
    archived: false,
    orderIndex: Date.now(),
    reminderMinutes: [],
    ...overrides,
  };
}

function replaceIn<T extends { id: string }>(list: T[] | undefined, item: T): T[] | undefined {
  return list?.map((x) => (x.id === item.id ? item : x));
}

export function useTaskMutations() {
  const qc = useQueryClient();
  const refreshTaskViews = () => {
    qc.invalidateQueries({ queryKey: queryKeys.tasks });
    qc.invalidateQueries({ queryKey: queryKeys.projects }); // project progress counts tasks
  };

  const toggle = useMutation({
    mutationFn: (task: Task) => api.toggleTask(task.id, localISODate()),
    onMutate: async (task) => {
      await qc.cancelQueries({ queryKey: queryKeys.tasks });
      const previous = qc.getQueryData<Task[]>(queryKeys.tasks);
      const done = !task.completed;
      qc.setQueryData<Task[]>(queryKeys.tasks, (list) =>
        replaceIn(list, {
          ...task,
          completed: done,
          completedAt: done ? new Date().toISOString() : null,
          completedDate: done ? localISODate() : null,
        }),
      );
      return { previous };
    },
    onError: (_err, _task, ctx) => qc.setQueryData(queryKeys.tasks, ctx?.previous),
    onSuccess: (saved) => qc.setQueryData<Task[]>(queryKeys.tasks, (list) => replaceIn(list, saved)),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.projects }),
  });

  const create = useMutation({
    mutationFn: (input: TaskInput) => api.createTask(input),
    onSuccess: (saved) => {
      qc.setQueryData<Task[]>(queryKeys.tasks, (list) => (list ? [...list, saved] : list));
      refreshTaskViews();
    },
  });

  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: TaskInput }) => api.updateTask(id, input),
    onSuccess: (saved) => {
      qc.setQueryData<Task[]>(queryKeys.tasks, (list) => replaceIn(list, saved));
      refreshTaskViews();
    },
  });

  const postpone = useMutation({
    mutationFn: ({ id, dueDate }: { id: string; dueDate: string | null }) => api.patchTask(id, { dueDate }),
    onSuccess: (saved) => qc.setQueryData<Task[]>(queryKeys.tasks, (list) => replaceIn(list, saved)),
  });

  const archive = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => api.patchTask(id, { archived }),
    onSuccess: (saved) => {
      qc.setQueryData<Task[]>(queryKeys.tasks, (list) => replaceIn(list, saved));
      refreshTaskViews();
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: (_void, id) => {
      qc.setQueryData<Task[]>(queryKeys.tasks, (list) => list?.filter((t) => t.id !== id));
      refreshTaskViews();
    },
  });

  return { toggle, create, update, postpone, archive, remove };
}

export function useProjectMutations() {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: queryKeys.projects });
    qc.invalidateQueries({ queryKey: queryKeys.tasks });
    qc.invalidateQueries({ queryKey: queryKeys.wiki });
  };
  const create = useMutation({
    mutationFn: (body: { name: string; color: string; icon: string }) => api.createProject(body),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; color?: string; icon?: string }) => api.updateProject(id, body),
    onMutate: async ({ id, ...body }) => {
      qc.setQueryData<Project[]>(queryKeys.projects, (list) => list?.map((p) => (p.id === id ? { ...p, ...body } : p)));
    },
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteProject(id), onSuccess: refresh });
  return { create, update, remove };
}

export function useNoteMutations() {
  const qc = useQueryClient();
  const optimistic = async (change: (list: Note[]) => Note[]) => {
    await qc.cancelQueries({ queryKey: queryKeys.notes });
    const previous = qc.getQueryData<Note[]>(queryKeys.notes);
    qc.setQueryData<Note[]>(queryKeys.notes, (list) => change(list ?? []));
    return { previous };
  };
  const rollback = (_e: unknown, _v: unknown, ctx?: { previous?: Note[] }) => qc.setQueryData(queryKeys.notes, ctx?.previous);
  const settle = () => qc.invalidateQueries({ queryKey: queryKeys.notes });

  const create = useMutation({
    mutationFn: (note: { id: string; text: string; color: string }) => api.createNote(note),
    onMutate: (note) =>
      optimistic((list) => [
        ...list,
        { ...note, x: 80, y: 80, archived: false, createdAt: new Date().toISOString() },
      ]),
    onError: rollback,
    onSettled: settle,
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; text?: string; color?: string }) => api.updateNote(id, body),
    onMutate: ({ id, ...body }) => optimistic((list) => list.map((n) => (n.id === id ? { ...n, ...body } : n))),
    onError: rollback,
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteNote(id),
    onMutate: (id) => optimistic((list) => list.filter((n) => n.id !== id)),
    onError: rollback,
    onSettled: settle,
  });
  return { create, update, remove, newId: newClientId };
}

export function useBookmarkMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.bookmarks });
  const create = useMutation({
    mutationFn: (body: { url: string; title?: string; tags?: string[] }) => api.createBookmark(body),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; tags?: string[] }) => api.updateBookmark(id, body),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteBookmark(id),
    onMutate: async (id) => {
      qc.setQueryData<Bookmark[]>(queryKeys.bookmarks, (list) => list?.filter((b) => b.id !== id));
    },
    onSettled: refresh,
  });
  return { create, update, remove };
}

export function useWikiMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.wiki });
  const create = useMutation({
    mutationFn: (body: { title: string; parentId: string | null }) => {
      const id = newClientId();
      return api.createWikiPage({ id, ...body });
    },
    onSuccess: refresh,
  });
  const rename = useMutation({
    mutationFn: ({ id, title, icon }: { id: string; title?: string; icon?: string }) => api.updateWikiPage(id, { title, icon }),
    onMutate: async ({ id, title, icon }) => {
      qc.setQueryData<WikiPage[]>(queryKeys.wiki, (list) =>
        list?.map((p) => (p.id === id ? { ...p, ...(title !== undefined ? { title } : {}), ...(icon !== undefined ? { icon } : {}) } : p)),
      );
    },
    onSettled: refresh,
  });
  const saveContent = useMutation({
    mutationFn: ({ id, blocks }: { id: string; blocks: Block[] }) => api.saveWikiContent(id, blocks.map(encodeBlock)),
    onSuccess: (_void, { id, blocks }) => {
      qc.setQueryData<WikiPage[]>(queryKeys.wiki, (list) =>
        list?.map((p) =>
          p.id === id ? { ...p, content: { ...p.content, blocks: blocks.map(encodeBlock) }, updatedAt: new Date().toISOString() } : p,
        ),
      );
      qc.invalidateQueries({ queryKey: queryKeys.revisions(id) });
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteWikiPage(id), onSuccess: refresh });
  return { create, rename, saveContent, remove };
}
