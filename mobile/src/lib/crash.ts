import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';
import { APP_VERSION, BUILD_NUMBER, PLATFORM_LABEL } from './config';

// Crash and render-error reports go to the Planary server (POST /api/client-errors), which keeps them for 90 days.
// No third-party SDK: the privacy policy promises the data stays with the operator. Native (Java/NDK) crashes are
// not seen here; Play Console's Android vitals covers those.

const PENDING_KEY = 'planary.pending-crash';
let currentRoute: string | null = null;
const recent = new Map<string, number>();

export function setCurrentRoute(route: string) {
  currentRoute = route;
}

type Report = Record<string, unknown>;

function buildReport(err: Error, extra: { fatal?: boolean; componentStack?: string }): Report {
  return {
    message: err.message || err.name,
    stack: err.stack,
    componentStack: extra.componentStack,
    fatal: extra.fatal === true,
    route: currentRoute,
    appVersion: APP_VERSION,
    buildNumber: String(BUILD_NUMBER),
    platform: PLATFORM_LABEL,
  };
}

/** Sends a report; resolves (never rejects) when the request finishes or fails. */
const send = (report: Report) => api.reportError(report).catch(() => undefined);

export function reportError(error: unknown, extra: { fatal?: boolean; componentStack?: string } = {}): Promise<void> {
  const err = error instanceof Error ? error : new Error(String(error));
  // The same error firing in a render loop should not become hundreds of reports.
  const key = `${err.message}|${err.stack?.split('\n')[1] ?? ''}`;
  const now = Date.now();
  if ((recent.get(key) ?? 0) > now - 60_000) return Promise.resolve();
  recent.set(key, now);
  if (__DEV__) console.warn('[planary] reportError', err);
  return send(buildReport(err, extra));
}

/** Sends the report a fatal crash left behind on the previous run. Call once at startup. */
export async function flushPendingCrash() {
  const saved = await AsyncStorage.getItem(PENDING_KEY).catch(() => null);
  if (!saved) return;
  await AsyncStorage.removeItem(PENDING_KEY).catch(() => undefined);
  try {
    await send(JSON.parse(saved) as Report);
  } catch {
    // A corrupt saved report is dropped.
  }
}

type GlobalErrorUtils = {
  getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
  setGlobalHandler: (handler: (error: Error, isFatal?: boolean) => void) => void;
};

/** Reports uncaught JS errors, then hands them to React Native's default handler (red box in dev, crash in release). */
export function installGlobalErrorHandler() {
  // React Native installs ErrorUtils on the global object; it has no exported type.
  const rnGlobal = globalThis as unknown as { ErrorUtils?: GlobalErrorUtils };
  const utils = rnGlobal.ErrorUtils;
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    if (!isFatal) {
      reportError(error);
      previous(error, isFatal);
      return;
    }
    // The default handler ends the process on a fatal error, so the report is saved first (sent on the next launch)
    // and the live send gets a short head start.
    const report = buildReport(error, { fatal: true });
    const saved = AsyncStorage.setItem(PENDING_KEY, JSON.stringify(report)).catch(() => undefined);
    const sent = saved
      .then(() => send(report))
      .then(() => AsyncStorage.removeItem(PENDING_KEY))
      .catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 1500);
    });
    Promise.race([sent, deadline]).finally(() => {
      clearTimeout(timer);
      previous(error, isFatal);
    });
  });
}
