// Entry: install the crash reporter before any route code runs, then hand over to Expo Router.
import { installGlobalErrorHandler } from './src/lib/crash';

installGlobalErrorHandler();

// eslint-disable-next-line import/first
import 'expo-router/entry';
