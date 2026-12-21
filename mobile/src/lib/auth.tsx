import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, setUnauthorizedHandler, type SignedIn } from './api';
import { clearLocalData, queryClient, queryKeys } from './query';
import { cancelAllReminders } from './reminders';
import { clearToken, loadToken, saveToken } from './session';
import type { Bootstrap, Me } from './types';

type Status = 'loading' | 'signedOut' | 'signedIn';

type AuthValue = {
  status: Status;
  /** Latest profile; null until the first /me answer arrives (or offline before any was cached). */
  me: Me | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName?: string) => Promise<void>;
  continueAsGuest: () => Promise<void>;
  /** Returns false when the user closed the Google sheet. */
  signInWithGoogle: () => Promise<boolean>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

/** Seeds every list cache from one /bootstrap call so the first screen renders without a request waterfall. */
export function seedFromBootstrap(data: Bootstrap) {
  queryClient.setQueryData(queryKeys.me, data.me);
  queryClient.setQueryData(queryKeys.tasks, data.tasks);
  queryClient.setQueryData(queryKeys.projects, data.projects);
  queryClient.setQueryData(queryKeys.notes, data.notes);
  queryClient.setQueryData(queryKeys.bookmarks, data.bookmarks);
  queryClient.setQueryData(queryKeys.wiki, data.wiki);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const signingOut = useRef(false);

  const meQuery = useQuery({ queryKey: queryKeys.me, queryFn: api.me, enabled: status === 'signedIn' });

  const resetLocal = useCallback(async () => {
    await clearToken();
    await clearLocalData();
    // Reminders carry the previous account's task titles; none may fire after sign-out or account deletion.
    await cancelAllReminders().catch(() => undefined);
    setStatus('signedOut');
  }, []);

  // A token that the server no longer accepts (expired, password changed elsewhere, account deleted on the web).
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (signingOut.current) return;
      signingOut.current = true;
      resetLocal().finally(() => {
        signingOut.current = false;
      });
    });
    return () => setUnauthorizedHandler(null);
  }, [resetLocal]);

  // Cold start: a stored token means signed in, even offline; the cached lists render while /me revalidates.
  useEffect(() => {
    loadToken()
      .then((token) => setStatus(token ? 'signedIn' : 'signedOut'))
      .catch(() => setStatus('signedOut'));
  }, []);

  const finishSignIn = useCallback(async (result: SignedIn) => {
    const { sessionToken, ...me } = result;
    if (sessionToken) await saveToken(sessionToken);
    queryClient.setQueryData(queryKeys.me, me);
    try {
      seedFromBootstrap(await api.bootstrap());
    } catch {
      // Lists load on their own screens if the bootstrap call fails.
    }
    setStatus('signedIn');
  }, []);

  const value = useMemo<AuthValue>(() => ({
    status,
    me: meQuery.data ?? null,
    signIn: async (email, password) => finishSignIn(await api.login(email.trim(), password)),
    // From a guest session the server turns the guest account into the member account and keeps the token.
    signUp: async (email, password, displayName) => finishSignIn(await api.signup(email.trim(), password, displayName)),
    continueAsGuest: async () => finishSignIn(await api.guest()),
    signInWithGoogle: async () => {
      const { googleClientId } = await api.config();
      if (!googleClientId) throw new ApiError(404, 'Google 로그인이 아직 설정되지 않았어요.');
      GoogleSignin.configure({ webClientId: googleClientId });
      try {
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
        const response = await GoogleSignin.signIn();
        if (!isSuccessResponse(response)) return false;
        const idToken = response.data.idToken;
        if (!idToken) throw new ApiError(0, 'Google에서 로그인 정보를 받지 못했어요. 다시 시도해 주세요.');
        await finishSignIn(await api.google(idToken));
        return true;
      } catch (err) {
        if (isErrorWithCode(err)) {
          if (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS) return false;
          if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
            throw new ApiError(0, 'Google Play 서비스를 쓸 수 없는 기기예요. 이메일로 로그인해 주세요.');
          }
          throw new ApiError(0, 'Google 로그인을 마치지 못했어요. 이메일로 로그인하거나 잠시 뒤 다시 시도해 주세요.');
        }
        throw err;
      } finally {
        // The app keeps its own session; do not leave the Google account signed in to the app.
        GoogleSignin.signOut().catch(() => undefined);
      }
    },
    signOut: async () => {
      signingOut.current = true;
      try {
        await api.logout();
      } catch {
        // Offline or already expired: the local sign-out below still removes the token from this device.
      } finally {
        await resetLocal();
        signingOut.current = false;
      }
    },
    deleteAccount: async () => {
      signingOut.current = true;
      try {
        await api.deleteAccount();
        await resetLocal();
      } finally {
        signingOut.current = false;
      }
    },
  }), [status, meQuery.data, finishSignIn, resetLocal]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
