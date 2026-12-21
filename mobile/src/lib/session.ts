import * as SecureStore from 'expo-secure-store';

// The session token is the only secret the app holds. It lives in the Android Keystore-backed SecureStore and in
// memory for the request path; nothing else is written outside the query cache.
const KEY = 'planary.session';
let cached: string | null | undefined;

export async function loadToken(): Promise<string | null> {
  if (cached === undefined) cached = await SecureStore.getItemAsync(KEY);
  return cached;
}

export function currentToken(): string | null {
  return cached ?? null;
}

export async function saveToken(token: string): Promise<void> {
  cached = token;
  await SecureStore.setItemAsync(KEY, token);
}

export async function clearToken(): Promise<void> {
  cached = null;
  await SecureStore.deleteItemAsync(KEY);
}
