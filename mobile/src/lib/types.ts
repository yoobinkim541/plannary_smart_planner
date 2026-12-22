// Shapes returned by the Planary REST API (server/src/api/). Keep in step with the serialized structs there.

export type Priority = 'low' | 'medium' | 'high';

export type Me = {
  uid: number;
  email: string;
  displayName: string;
  photoURL: string | null;
  school: string | null;
  studentId: string | null;
  bio: string | null;
  onboardingCompleted: boolean;
  preferences: Record<string, unknown>;
  notifPrefs: Record<string, unknown>;
  createdAt: string;
  isGuest: boolean;
};

export type Task = {
  id: string;
  title: string;
  memo: string | null;
  priority: Priority;
  /** YYYY-MM-DD, local calendar date. */
  dueDate: string | null;
  /** HH:MM, local time. */
  dueTime: string | null;
  projectId: string | null;
  imageUrl: string | null;
  completed: boolean;
  completedAt: string | null;
  completedDate: string | null;
  archived: boolean;
  orderIndex: number;
  /** Minutes before the due time, largest first. */
  reminderMinutes: number[];
  createdAt: string;
  updatedAt: string;
};

/** Body of POST /tasks and PUT /tasks/:id. PUT replaces every field. */
export type TaskInput = {
  title: string;
  memo: string | null;
  priority: Priority;
  dueDate: string | null;
  dueTime: string | null;
  projectId: string | null;
  imageUrl: string | null;
  completed: boolean;
  completedDate: string | null;
  archived: boolean;
  orderIndex: number;
  reminderMinutes: number[];
};

export type Project = {
  id: string;
  name: string;
  color: string;
  icon: string;
  totalTasks: number;
  doneTasks: number;
  /** 0–100. */
  progress: number;
  createdAt: string;
};

export type Note = {
  id: string;
  text: string;
  color: string;
  x: number;
  y: number;
  archived: boolean;
  createdAt: string;
};

export type Bookmark = {
  id: string;
  url: string;
  title: string;
  tags: string[];
  createdAt: string;
};

/** Editor.js block as stored on the server. */
export type StoredBlock = { id?: string; type: string; data?: Record<string, unknown> };

export type WikiPage = {
  id: string;
  title: string;
  parentId: string | null;
  projectId: string | null;
  icon: string | null;
  coverUrl: string | null;
  orderIndex: number;
  content: { time?: number; blocks: StoredBlock[]; version?: string };
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type WikiRevision = { id: string; authorName: string; blocks: StoredBlock[]; savedAt: string };

export type Bootstrap = {
  me: Me;
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  bookmarks: Bookmark[];
  wiki: WikiPage[];
};

export type MobileConfig = {
  minVersionCode: number | null;
  latestVersionCode: number | null;
  storeUrl: string | null;
};
