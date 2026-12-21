import { API_URL } from './config';
import { currentToken } from './session';
import type {
  Bookmark, Bootstrap, Me, MobileConfig, Note, Project, StoredBlock, Task, TaskInput, WikiPage, WikiRevision,
} from './types';

/** An answer from the server that was not 2xx, or no answer at all (status 0). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public offline = false) {
    super(message);
    this.name = 'ApiError';
  }
}

const TIMEOUT_MS = 15000;
let onUnauthorized: (() => void) | null = null;

/** The auth layer signs out locally when any signed-in request comes back 401 (session expired or revoked). */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Planary-Client': 'android' };
  const token = currentToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const timedOut = (err as Error).name === 'AbortError';
    throw new ApiError(
      0,
      timedOut ? '서버 응답이 늦어요. 잠시 뒤 다시 시도해 주세요.' : '인터넷에 연결되어 있지 않아요. 연결되면 다시 시도해 주세요.',
      true,
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    // A 401 from a sign-in call means wrong credentials, not a dead session: a guest trying to sign in must keep
    // the guest token, which is the only key to their workspace.
    if (res.status === 401 && token && onUnauthorized && !path.startsWith('/auth/')) onUnauthorized();
    const serverMessage = json && typeof json === 'object' && 'error' in json && typeof json.error === 'string' ? json.error : null;
    const message = serverMessage ?? `요청을 처리하지 못했어요 (${res.status}).`;
    throw new ApiError(res.status, message);
  }
  return json as T;
}

export type SignedIn = Me & { sessionToken?: string };

const enc = encodeURIComponent;

export const api = {
  // Auth (public)
  config: () => request<{ googleClientId: string | null }>('GET', '/auth/config'),
  mobileConfig: () => request<MobileConfig>('GET', '/mobile/config'),
  login: (email: string, password: string) => request<SignedIn>('POST', '/auth/login', { email, password }),
  signup: (email: string, password: string, displayName?: string) =>
    request<SignedIn>('POST', '/auth/signup', { email, password, displayName }),
  guest: () => request<SignedIn>('POST', '/auth/guest', {}),
  google: (credential: string) => request<SignedIn>('POST', '/auth/google', { credential }),
  logout: () => request<void>('POST', '/auth/logout'),
  reportError: (report: Record<string, unknown>) => request<void>('POST', '/client-errors', report),

  // Account
  bootstrap: () => request<Bootstrap>('GET', '/bootstrap'),
  me: () => request<Me>('GET', '/me'),
  updateProfile: (body: { name: string; photoURL?: string | null; school?: string | null; studentId?: string | null; bio?: string | null }) =>
    request<Me>('PUT', '/me/profile', body),
  changePassword: (current: string, next: string) => request<void>('POST', '/me/password', { current, next }),
  deleteAccount: () => request<void>('DELETE', '/me'),

  // Tasks
  tasks: () => request<Task[]>('GET', '/tasks'),
  createTask: (input: TaskInput) => request<Task>('POST', '/tasks', input),
  updateTask: (id: string, input: TaskInput) => request<Task>('PUT', `/tasks/${enc(id)}`, input),
  toggleTask: (id: string, localDate: string) => request<Task>('POST', `/tasks/${enc(id)}/toggle`, { localDate }),
  patchTask: (id: string, body: { archived?: boolean; dueDate?: string | null }) =>
    request<Task>('PATCH', `/tasks/${enc(id)}`, body),
  deleteTask: (id: string) => request<void>('DELETE', `/tasks/${enc(id)}`),

  // Projects
  projects: () => request<Project[]>('GET', '/projects'),
  createProject: (body: { name: string; color: string; icon: string }) => request<{ id: string }>('POST', '/projects', body),
  updateProject: (id: string, body: { name?: string; color?: string; icon?: string }) =>
    request<void>('PATCH', `/projects/${enc(id)}`, body),
  deleteProject: (id: string) => request<void>('DELETE', `/projects/${enc(id)}`),

  // Sticky notes
  notes: () => request<Note[]>('GET', '/notes'),
  createNote: (body: { id: string; text: string; color: string; x?: number; y?: number }) =>
    request<{ id: string }>('POST', '/notes', body),
  updateNote: (id: string, body: { text?: string; color?: string; archived?: boolean }) =>
    request<void>('PATCH', `/notes/${enc(id)}`, body),
  deleteNote: (id: string) => request<void>('DELETE', `/notes/${enc(id)}`),

  // Bookmarks
  bookmarks: () => request<Bookmark[]>('GET', '/bookmarks'),
  createBookmark: (body: { url: string; title?: string; tags?: string[] }) => request<{ id: string }>('POST', '/bookmarks', body),
  updateBookmark: (id: string, body: { title?: string; tags?: string[] }) => request<void>('PATCH', `/bookmarks/${enc(id)}`, body),
  deleteBookmark: (id: string) => request<void>('DELETE', `/bookmarks/${enc(id)}`),

  // Wiki
  wiki: () => request<WikiPage[]>('GET', '/wiki'),
  createWikiPage: (body: { id: string; title: string; parentId: string | null }) => request<{ id: string }>('POST', '/wiki', body),
  updateWikiPage: (id: string, body: { title?: string; icon?: string; parentId?: string | null; tags?: string[] }) =>
    request<void>('PATCH', `/wiki/${enc(id)}`, body),
  saveWikiContent: (id: string, blocks: StoredBlock[]) => request<void>('PUT', `/wiki/${enc(id)}/content`, { blocks }),
  wikiRevisions: (id: string) => request<WikiRevision[]>('GET', `/wiki/${enc(id)}/revisions`),
  deleteWikiPage: (id: string) => request<void>('DELETE', `/wiki/${enc(id)}`),
};

/** Client-side ids for notes and wiki pages (the server accepts them for optimistic UI). Same alphabet as server newId. */
export function newClientId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 20; i += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}
