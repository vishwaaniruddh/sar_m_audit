import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

const DAILY_REMINDER_ID_KEY = 'sarmaudit-daily-reminder-id'
const VISIT_REMINDER_PREFIX = 'sarmaudit-visit-reminder-'
const CHANNEL_ID = 'site-audits'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
})

export async function ensureNotificationChannel() {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Site Audits & Assignments',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#3979cf',
    sound: 'default',
  })
}

export async function getNotificationPermissionState(): Promise<'granted' | 'denied' | 'undetermined'> {
  if (Platform.OS === 'web') return 'denied'
  const current = await Notifications.getPermissionsAsync()
  if (current.granted) return 'granted'
  return current.canAskAgain ? 'undetermined' : 'denied'
}

export async function requestNotificationPermissions(): Promise<boolean> {
  if (Platform.OS === 'web') return false
  await ensureNotificationChannel()
  const existing = await Notifications.getPermissionsAsync()
  if (existing.granted) return true
  const requested = await Notifications.requestPermissionsAsync()
  return requested.granted
}

export async function sendLocalMobileNotification(params: {
  title: string
  body: string
  data?: Record<string, string | number | undefined>
}) {
  if (Platform.OS === 'web') return null
  const granted = await requestNotificationPermissions()
  if (!granted) return null
  return Notifications.scheduleNotificationAsync({
    content: {
      title: params.title,
      body: params.body,
      sound: 'default',
      data: params.data || {},
    },
    trigger: null,
  })
}

export async function scheduleInProgressVisitReminder(localId: string, siteCodeLabel: string) {
  if (Platform.OS === 'web') return
  const granted = await requestNotificationPermissions()
  if (!granted) return
  await cancelInProgressVisitReminder(localId)
  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Audit draft still open',
      body: `Resume and submit your site audit for ${siteCodeLabel}.`,
      sound: 'default',
      data: { type: 'reminder', visitLocalId: localId },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 7200,
      repeats: false,
      channelId: Platform.OS === 'android' ? CHANNEL_ID : undefined,
    },
  })
  await SecureStore.setItemAsync(`${VISIT_REMINDER_PREFIX}${localId}`, notificationId)
}

export async function cancelInProgressVisitReminder(localId: string) {
  if (Platform.OS === 'web') return
  try {
    const existingId = await SecureStore.getItemAsync(`${VISIT_REMINDER_PREFIX}${localId}`)
    if (existingId) {
      await Notifications.cancelScheduledNotificationAsync(existingId)
      await SecureStore.deleteItemAsync(`${VISIT_REMINDER_PREFIX}${localId}`)
    }
  } catch {
    // Ignore cancellation failures for already-fired reminders.
  }
}

export async function isDailyShiftReminderEnabled(): Promise<boolean> {
  const existing = await SecureStore.getItemAsync(DAILY_REMINDER_ID_KEY)
  return Boolean(existing)
}

export async function setDailyShiftReminder(enabled: boolean): Promise<boolean> {
  if (Platform.OS === 'web') return false
  const existingId = await SecureStore.getItemAsync(DAILY_REMINDER_ID_KEY)
  if (existingId) {
    try { await Notifications.cancelScheduledNotificationAsync(existingId) } catch { /* ignore */ }
    await SecureStore.deleteItemAsync(DAILY_REMINDER_ID_KEY)
  }
  if (!enabled) return false
  const granted = await requestNotificationPermissions()
  if (!granted) return false
  const nextId = await Notifications.scheduleNotificationAsync({
    content: {
      title: 'Daily site audit shift',
      body: 'Open SarMAudit to check your assigned sites for today.',
      sound: 'default',
      data: { type: 'reminder' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: 9,
      minute: 0,
      channelId: Platform.OS === 'android' ? CHANNEL_ID : undefined,
    },
  })
  await SecureStore.setItemAsync(DAILY_REMINDER_ID_KEY, nextId)
  return true
}
