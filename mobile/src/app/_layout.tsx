import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useQuery } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { Stack, useRouter, usePathname, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth';
import { BUILD_NUMBER } from '@/lib/config';
import { flushPendingCrash, reportError, setCurrentRoute } from '@/lib/crash';
import { useTasks } from '@/lib/data';
import { PERSIST_BUSTER, PERSIST_MAX_AGE, persister, queryClient, wireQueryToDevice } from '@/lib/query';
import { syncReminders } from '@/lib/reminders';
import { Button } from '@/ui/controls';
import { ToastProvider } from '@/ui/feedback';
import { FONT_FAMILY, Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';
import { UpdateRequired } from '@/features/update-required';

SplashScreen.preventAutoHideAsync().catch(() => undefined);
wireQueryToDevice();
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Shown by Expo Router when a screen throws while rendering. The error is reported, then the user can retry. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { colors } = useTheme();
  useEffect(() => {
    reportError(error);
  }, [error]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center', padding: space.xxl, gap: space.md }}>
      <Text variant="title" weight="semibold">
        화면을 그리다 문제가 생겼어요
      </Text>
      <Text tone="lo">오류 내용을 운영자에게 보냈어요. 다시 시도해도 같으면 앱을 껐다 켜 주세요.</Text>
      <Button label="다시 시도" onPress={retry} style={{ marginTop: space.sm }} />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: PERSIST_MAX_AGE,
          buster: PERSIST_BUSTER,
          // Mutations are inline closures that cannot be replayed after a restart; keep only query data on disk.
          dehydrateOptions: { shouldDehydrateMutation: () => false },
        }}
      >
        <ToastProvider>
          <AuthProvider>
            <RootNavigator />
          </AuthProvider>
        </ToastProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

function RootNavigator() {
  const { status } = useAuth();
  const { colors, isDark } = useTheme();
  const pathname = usePathname();
  const config = useQuery({ queryKey: ['mobile-config'], queryFn: api.mobileConfig, staleTime: 6 * 60 * 60 * 1000 });

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => undefined);
  }, [colors.bg]);

  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  useEffect(() => setCurrentRoute(pathname), [pathname]);

  useEffect(() => {
    flushPendingCrash().catch(() => undefined);
  }, []);

  if (status === 'loading') return null;

  const minVersion = config.data?.minVersionCode;
  if (minVersion && BUILD_NUMBER > 0 && BUILD_NUMBER < minVersion) {
    return <UpdateRequired storeUrl={config.data?.storeUrl ?? null} />;
  }

  const header = {
    headerShown: true,
    headerStyle: { backgroundColor: colors.bg },
    headerShadowVisible: false,
    headerTintColor: colors.textHi,
    headerTitleStyle: { fontFamily: FONT_FAMILY, fontWeight: '600' as const, fontSize: 17 },
    contentStyle: { backgroundColor: colors.bg },
  };

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {status === 'signedIn' && <SignedInEffects />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade_from_bottom' }}>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="task/[id]" options={{ ...header, title: '작업', presentation: 'modal' }} />
          <Stack.Screen name="note/[id]" options={{ ...header, title: '포스트잇', presentation: 'modal' }} />
          <Stack.Screen name="wiki/[id]" options={{ ...header, title: '' }} />
          <Stack.Screen name="projects/index" options={{ ...header, title: '프로젝트' }} />
          <Stack.Screen name="projects/[id]" options={{ ...header, title: '' }} />
          <Stack.Screen name="bookmarks" options={{ ...header, title: '북마크' }} />
          <Stack.Screen name="settings/profile" options={{ ...header, title: '프로필' }} />
          <Stack.Screen name="settings/password" options={{ ...header, title: '비밀번호 변경' }} />
          <Stack.Screen name="settings/about" options={{ ...header, title: '앱 정보' }} />
          <Stack.Screen name="settings/upgrade" options={{ ...header, title: '계정 만들기', presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/** Work that only makes sense with a session: keep reminders in step with tasks, open a task from its reminder. */
function SignedInEffects() {
  const router = useRouter();
  const tasks = useTasks();

  useEffect(() => {
    if (!tasks.data) return;
    const timer = setTimeout(() => {
      syncReminders(tasks.data).catch((err) => reportError(err));
    }, 800);
    return () => clearTimeout(timer);
  }, [tasks.data]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      const taskId = response?.notification.request.content.data?.taskId;
      if (typeof taskId === 'string') router.push({ pathname: '/task/[id]', params: { id: taskId } });
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [router]);

  return null;
}
