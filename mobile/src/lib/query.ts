import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { ApiError } from './api';
import { APP_VERSION } from './config';

// Server state lives in React Query. The cache is persisted so the last lists show up offline and on cold start;
// signing out clears both the memory cache and the persisted copy (privacy policy, "Android 앱").

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 7 * 24 * 60 * 60 * 1000,
      retry: (failureCount, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
        return failureCount < 2;
      },
    },
    // 'always': an offline change fails at once with the "인터넷에 연결되어 있지 않아요" error, so the screen rolls back
    // and says so. The default ('online') would park it silently in memory and lose it if the app is closed.
    mutations: { retry: false, networkMode: 'always' },
  },
});

export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'planary.query-cache', throttleTime: 1000 });
export const PERSIST_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
/** A new app version starts from an empty cache, so a changed response shape never meets stale data. */
export const PERSIST_BUSTER = APP_VERSION;

export const queryKeys = {
  tasks: ['tasks'] as const,
  projects: ['projects'] as const,
  notes: ['notes'] as const,
  bookmarks: ['bookmarks'] as const,
  wiki: ['wiki'] as const,
  me: ['me'] as const,
  revisions: (pageId: string) => ['wiki', pageId, 'revisions'] as const,
};

let wired = false;
/** Ties React Query to Android connectivity and app foreground state. Call once at startup. */
export function wireQueryToDevice() {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => setOnline(state.isConnected !== false && state.isInternetReachable !== false)),
  );
  AppState.addEventListener('change', (status: AppStateStatus) => focusManager.setFocused(status === 'active'));
}

export async function clearLocalData() {
  queryClient.clear();
  await persister.removeClient();
}
