import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { dueLabel, dueMoment, localISODate } from './dates';
import type { Task } from './types';

// Task reminders are local notifications scheduled on the device from the task list (no push server). Each open task
// with a due date gets one notification per "minutes before" value. Android caps pending alarms per app, so only the
// soonest MAX_SCHEDULED are kept; the set is rebuilt whenever the task list changes.

export const REMINDER_CHANNEL = 'reminders';
const ID_PREFIX = 'reminder:';
const MAX_SCHEDULED = 48;
const ENABLED_KEY = 'planary.reminders-enabled';

export type PlannedReminder = { id: string; taskId: string; fireAt: Date; title: string; body: string };

function beforeLabel(minutes: number): string {
  if (minutes === 0) return '지금 마감이에요';
  if (minutes % 1440 === 0) return `${minutes / 1440}일 뒤 마감이에요`;
  if (minutes % 60 === 0) return `${minutes / 60}시간 뒤 마감이에요`;
  return `${minutes}분 뒤 마감이에요`;
}

/** Pure: which notifications should exist right now for these tasks. */
export function planReminders(tasks: Task[], now: Date = new Date()): PlannedReminder[] {
  const planned: PlannedReminder[] = [];
  for (const task of tasks) {
    if (task.completed || task.archived || !task.dueDate || task.reminderMinutes.length === 0) continue;
    const due = dueMoment(task.dueDate, task.dueTime);
    for (const minutes of task.reminderMinutes) {
      const fireAt = new Date(due.getTime() - minutes * 60_000);
      if (fireAt.getTime() <= now.getTime()) continue;
      planned.push({
        id: `${ID_PREFIX}${task.id}:${minutes}`,
        taskId: task.id,
        fireAt,
        title: task.title,
        // "오늘/내일" are relative to the moment the notification shows, not to when it was scheduled.
        body: `${beforeLabel(minutes)} (${dueLabel(task.dueDate, task.dueTime, localISODate(fireAt))})`,
      });
    }
  }
  return planned.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime()).slice(0, MAX_SCHEDULED);
}

export async function remindersEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(ENABLED_KEY)) !== 'off';
}

export async function setRemindersEnabled(enabled: boolean): Promise<boolean> {
  await AsyncStorage.setItem(ENABLED_KEY, enabled ? 'on' : 'off');
  if (!enabled) {
    await cancelAllReminders();
    return false;
  }
  return ensurePermission(true);
}

export async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
    name: '작업 리마인더',
    description: '마감이 다가온 작업을 알려 줘요',
    importance: AndroidImportance.HIGH,
  });
}

/** Asks for POST_NOTIFICATIONS once (Android 13+). `force` asks again after the user turns reminders on. */
async function ensurePermission(force = false): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain && !force) return false;
  const asked = await AsyncStorage.getItem('planary.reminders-asked');
  if (asked && !force) return false;
  await AsyncStorage.setItem('planary.reminders-asked', '1');
  return (await Notifications.requestPermissionsAsync()).granted;
}

export async function cancelAllReminders() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.startsWith(ID_PREFIX))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
}

/** Rebuilds the scheduled set from the task list. Safe to call often; it only touches Planary reminders. */
export async function syncReminders(tasks: Task[]) {
  if (!(await remindersEnabled())) return;
  const planned = planReminders(tasks);
  if (planned.length && !(await ensurePermission())) return;
  await ensureChannel();
  await cancelAllReminders();
  for (const r of planned) {
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, body: r.body, data: { taskId: r.taskId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.fireAt, channelId: REMINDER_CHANNEL },
    });
  }
}
