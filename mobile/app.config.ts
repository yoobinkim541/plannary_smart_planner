import type { ConfigContext, ExpoConfig } from 'expo/config';

// Build-time settings. EAS profiles (eas.json) set APP_VARIANT and the EXPO_PUBLIC_* values; local builds read .env.
//   APP_VARIANT            production (default) | preview | development — changes the package so all three install side by side
//   ANDROID_VERSION_CODE   Play versionCode; EAS production builds increment it remotely (eas.json appVersionSource)
//   EAS_PROJECT_ID         set after `eas init`; enables EAS Build/Update for this project
const variant = process.env.APP_VARIANT ?? 'production';
const BASE_PACKAGE = 'kr.pe.ybkim.planary';
const suffix = variant === 'production' ? '' : `.${variant}`;
const nameSuffix = variant === 'production' ? '' : variant === 'preview' ? ' (미리보기)' : ' (개발)';
const easProjectId = process.env.EAS_PROJECT_ID;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: `Planary${nameSuffix}`,
  slug: 'planary',
  owner: process.env.EXPO_OWNER,
  version: '1.0.0',
  orientation: 'portrait',
  scheme: 'planary',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#121415',
  runtimeVersion: { policy: 'appVersion' },
  ...(easProjectId
    ? { updates: { url: `https://u.expo.dev/${easProjectId}` }, extra: { eas: { projectId: easProjectId } } }
    : {}),
  android: {
    package: `${BASE_PACKAGE}${suffix}`,
    versionCode: Number(process.env.ANDROID_VERSION_CODE ?? 1),
    adaptiveIcon: {
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
      backgroundColor: '#14222a',
    },
    // Notifications are the only runtime permission. Libraries sometimes merge others in; keep them out.
    permissions: ['android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED'],
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
    ],
    // Session tokens live in the Keystore and cannot be restored on another device; keep app data out of backups.
    allowBackup: false,
    predictiveBackGestureEnabled: true,
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host: 'planary.ybkim.pe.kr', pathPrefix: '/app' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-web-browser',
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        imageWidth: 160,
        resizeMode: 'contain',
        backgroundColor: '#121415',
      },
    ],
    [
      'expo-notifications',
      { icon: './assets/notification-icon.png', color: '#0f7a6a', defaultChannel: 'reminders' },
    ],
    [
      'expo-font',
      {
        android: {
          fonts: [
            {
              fontFamily: 'Pretendard',
              fontDefinitions: [
                { path: './assets/fonts/Pretendard-Regular.otf', weight: 400 },
                { path: './assets/fonts/Pretendard-Medium.otf', weight: 500 },
                { path: './assets/fonts/Pretendard-SemiBold.otf', weight: 600 },
              ],
            },
          ],
        },
      },
    ],
    '@react-native-community/datetimepicker',
    '@react-native-google-signin/google-signin',
    'expo-system-ui',
  ],
  experiments: { typedRoutes: true },
});
