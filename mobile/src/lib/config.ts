import * as Application from 'expo-application';
import { Platform } from 'react-native';

// EXPO_PUBLIC_API_URL is inlined at build time. Production builds talk to the live site; for a local server use
// http://10.0.2.2:3000 (the host machine as seen from the Android emulator).
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'https://planary.ybkim.pe.kr').replace(/\/+$/, '');
export const WEB_URL = 'https://planary.ybkim.pe.kr';
export const PRIVACY_URL = `${WEB_URL}/privacy`;
export const TERMS_URL = `${WEB_URL}/terms`;
export const SUPPORT_EMAIL = 'yoobinkim2006@gmail.com';

export const APP_VERSION = Application.nativeApplicationVersion ?? '0.0.0';
export const BUILD_NUMBER = Number(Application.nativeBuildVersion ?? 0);
export const PLATFORM_LABEL = `${Platform.OS} ${Platform.Version}`;
