import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  ActivityIndicator, Alert, Animated, AppState, Dimensions, Easing, Image, Keyboard, Modal, Platform, Pressable,
  RefreshControl, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View,
  type ImageSourcePropType,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions, type CameraView as CameraViewType } from 'expo-camera'
import ViewShot from 'react-native-view-shot'
import * as Location from 'expo-location'
import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import { LanguageSwitcher } from './src/components/LanguageSwitcher'
import { VoiceTextInput } from './src/components/VoiceTextInput'
import { SpeechProvider } from './src/context/SpeechContext'
import { I18nProvider, useI18n } from './src/i18n/I18nContext'
import {
  API_BASE, loadAssignedData, loadCalendar, loadVisitDetail, login, logout,
  request, sendLocationPing, syncDraft, syncDraftProgress, TOKEN_KEY, USER_KEY,
} from './src/api'
import {
  Answer, AppNotification, AuditQuestion, CalendarData, FieldUser, Proof,
  ServerVisitEvidence, ServerVisitSummary, Site, SiteAssignment, VisitDraft,
} from './src/data'
import {
  cancelInProgressVisitReminder, ensureNotificationChannel, getNotificationPermissionState,
  isDailyShiftReminderEnabled, requestNotificationPermissions, scheduleInProgressVisitReminder,
  sendLocalMobileNotification, setDailyShiftReminder,
} from './src/notifications'
import {
  clearNotifications, deleteDraft, getDatabase, keepProof, loadCache, loadDrafts,
  loadNotifications, markAllNotificationsRead, saveCache, saveDraft, saveNotification,
} from './src/storage'

type TabName = 'Sites' | 'Calendar' | 'History' | 'Alerts' | 'Profile'
type SiteFilter = 'all' | 'pending' | 'in_progress' | 'done'
type Gps = { latitude: number; longitude: number; accuracy: number }

const C = {
  navy: '#183654', blue: '#2e6ec8', blueSoft: '#eaf2ff', green: '#1d7a5c', greenSoft: '#e6f5ee',
  ink: '#1e2e42', muted: '#5d6c7e', border: '#dde3ea', bg: '#f3f6f9', amber: '#a6681e',
  amberSoft: '#fff3df', red: '#b84337', redSoft: '#ffece9', white: '#ffffff', dark: '#132843',
}

function shortTime(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function shortDate(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}

function localDateKey(value?: string | Date) {
  const d = value ? new Date(value) : new Date()
  if (Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatWatermarkTimestamp(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`
}

function shiftMonthKey(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function localId() {
  return `local-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
}

function getInitials(name?: string) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return parts.map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}

function useKeyboardHeight() {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const s1 = Keyboard.addListener(showEvt, (e) => setHeight(e.endCoordinates?.height || 0))
    const s2 = Keyboard.addListener(hideEvt, () => setHeight(0))
    return () => { s1.remove(); s2.remove() }
  }, [])
  return height
}

/** Computes extra bottom padding needed above the soft keyboard without double-padding adjustResize. */
function useKeyboardOverlap(bottomInset = 0) {
  const kbHeight = useKeyboardHeight()
  const baseHeightRef = useRef(0)
  const [alreadyShrunk, setAlreadyShrunk] = useState(0)

  useEffect(() => {
    if (kbHeight === 0 && alreadyShrunk !== 0) {
      setAlreadyShrunk(0)
    }
  }, [kbHeight, alreadyShrunk])

  const onContainerLayout = useCallback((h: number) => {
    if (kbHeight <= 0) {
      baseHeightRef.current = h
      return
    }
    if (baseHeightRef.current > 0) {
      setAlreadyShrunk(Math.max(0, baseHeightRef.current - h))
    }
  }, [kbHeight])

  const extraPadding = kbHeight > 0 ? Math.max(0, kbHeight - bottomInset - alreadyShrunk) : 0
  return { kbHeight, extraPadding, onContainerLayout }
}

function isDraftPendingSync(draft: VisitDraft) {
  if (draft.status === 'queued') return true
  if (draft.status === 'in_progress') {
    if (draft.pendingProgressSync || !draft.serverVisitId) return true
    if (Object.values(draft.answers).some((a) => Boolean(a.proof && !a.proof.synced))) return true
  }
  return false
}

function isQuestionComplete(question: AuditQuestion, answer?: Answer) {
  if (!answer?.result) return false
  if ((question.response_type === 'text' || question.response_type === 'number') && !answer.value?.trim() && answer.result !== 'not_applicable') {
    return false
  }
  const isIncident = question.response_type === 'yes_no'
  const needsPhoto = question.photo_required || (isIncident && answer.result === 'fail')
  if (needsPhoto && !answer.proof) return false
  return true
}

function Button({
  title, onPress, mode = 'primary', disabled = false, icon, compact = false, flex = false,
}: {
  title: string
  onPress: () => void
  mode?: 'primary' | 'secondary' | 'text' | 'danger'
  disabled?: boolean
  icon?: string
  compact?: boolean
  flex?: boolean
}) {
  const { t } = useI18n()
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        compact && s.buttonCompact,
        flex && { flex: 1 },
        mode === 'primary' && s.buttonPrimary,
        mode === 'secondary' && s.buttonSecondary,
        mode === 'text' && s.buttonText,
        mode === 'danger' && s.buttonDanger,
        disabled && s.buttonDisabled,
        pressed && !disabled && s.pressed,
      ]}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
        style={[
          s.buttonLabel,
          mode === 'primary' && s.buttonLabelPrimary,
          mode === 'danger' && s.buttonLabelDanger,
          mode === 'text' && s.buttonLabelText,
        ]}
      >
        {icon ? `${icon} ` : ''}{t(title)}
      </Text>
    </Pressable>
  )
}

function Pill({ label, tone = 'blue' }: { label: string; tone?: 'blue' | 'green' | 'amber' | 'red' | 'gray' }) {
  const { t } = useI18n()
  return (
    <View
      style={[
        s.pill,
        tone === 'blue' && s.pillBlue,
        tone === 'green' && s.pillGreen,
        tone === 'amber' && s.pillAmber,
        tone === 'red' && s.pillRed,
        tone === 'gray' && s.pillGray,
      ]}
    >
      <Text
        style={[
          s.pillText,
          tone === 'green' && { color: C.green },
          tone === 'amber' && { color: C.amber },
          tone === 'red' && { color: C.red },
          tone === 'gray' && { color: '#4d5c6f' },
        ]}
      >
        {t(label)}
      </Text>
    </View>
  )
}

function ScreenHeader({ title, subtitle, right }: { title: string; subtitle: string; right?: ReactNode }) {
  const { t } = useI18n()
  return (
    <View style={s.screenHeader}>
      <View style={{ flex: 1 }}>
        <Text style={s.screenTitle}>{t(title)}</Text>
        <Text style={s.screenSubtitle}>{t(subtitle)}</Text>
      </View>
      {right}
    </View>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <SpeechProvider>
          <MainApp />
        </SpeechProvider>
      </I18nProvider>
    </SafeAreaProvider>
  )
}

const BRAND_LOGO_IMG = require('./assets/sarmaudit-logo.png')
const BRAND_LOGO_S_IMG = require('./assets/sarmaudit-logo-s.png')
const BRAND_LOGO_M_IMG = require('./assets/sarmaudit-logo-m.png')

function MainApp() {
  const { t } = useI18n()
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<FieldUser | null>(null)
  const [showReveal, setShowReveal] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [sites, setSites] = useState<Site[]>([])
  const [assignments, setAssignments] = useState<SiteAssignment[]>([])
  const [questions, setQuestions] = useState<AuditQuestion[]>([])
  const [drafts, setDrafts] = useState<VisitDraft[]>([])
  const [serverVisits, setServerVisits] = useState<ServerVisitSummary[]>([])
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [notifPermission, setNotifPermission] = useState<'granted' | 'denied' | 'undetermined'>('undetermined')
  const [dailyReminder, setDailyReminder] = useState(false)
  const [tab, setTab] = useState<TabName>('Sites')
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)
  const [viewingServerVisit, setViewingServerVisit] = useState<(VisitDraft & { extraEvidence?: ServerVisitEvidence[] }) | null>(null)
  const [cameraQuestion, setCameraQuestion] = useState<AuditQuestion | null>(null)
  const [busy, setBusy] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [banner, setBanner] = useState('')

  const knownSiteIdsRef = useRef<Set<number>>(new Set())
  const hasLoadedSiteSnapshotRef = useRef(false)
  const syncLockRef = useRef(false)
  const currentDraft = drafts.find((draft) => draft.localId === activeDraftId) || null
  const unreadCount = notifications.filter((item) => !item.read).length
  const [stepSyncStatus, setStepSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'offline'>('idle')

  const pushNotification = useCallback(async (params: {
    title: string
    body: string
    type: AppNotification['type']
    siteId?: number
    visitLocalId?: string
    sendOsAlert?: boolean
  }) => {
    const entry: AppNotification = {
      id: `notif-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
      title: params.title,
      body: params.body,
      type: params.type,
      siteId: params.siteId,
      visitLocalId: params.visitLocalId,
      read: false,
      createdAt: new Date().toISOString(),
    }
    await saveNotification(entry)
    setNotifications((current) => [entry, ...current].slice(0, 100))
    if (params.sendOsAlert !== false) {
      await sendLocalMobileNotification({
        title: params.title,
        body: params.body,
        data: { type: params.type, siteId: params.siteId, visitLocalId: params.visitLocalId },
      })
    }
  }, [])

  const applyServerVisitStatuses = useCallback(async (serverVisits: ServerVisitSummary[]) => {
    if (!serverVisits.length) return
    const currentDrafts = await loadDrafts()
    let changed = false
    const updatedDrafts: VisitDraft[] = []
    for (const draft of currentDrafts) {
      const match = serverVisits.find(
        (sv) => (draft.serverVisitId && sv.id === draft.serverVisitId) || (draft.visitCode && sv.visit_code === draft.visitCode),
      )
      if (match && (match.visit_status === 'approved' || match.visit_status === 'escalated' || match.visit_status === 'submitted')) {
        const nextReview = match.visit_status
        if (draft.reviewStatus !== nextReview || draft.reviewNotes !== (match.review_notes ?? null)) {
          const prevReview = draft.reviewStatus
          const nextDraft: VisitDraft = {
            ...draft,
            serverVisitId: match.id,
            visitCode: match.visit_code,
            status: 'synced',
            reviewStatus: nextReview,
            reviewNotes: match.review_notes ?? null,
          }
          await saveDraft(nextDraft)
          updatedDrafts.push(nextDraft)
          changed = true
          if ((nextReview === 'approved' || nextReview === 'escalated') && prevReview !== nextReview) {
            await pushNotification({
              title: nextReview === 'approved' ? `Audit Approved · ${draft.site.site_id}` : `Audit Escalated · ${draft.site.site_id}`,
              body: match.review_notes
                ? `${match.visit_code}: ${match.review_notes}`
                : `Your audit ${match.visit_code} has been ${nextReview} by a manager.`,
              type: 'audit',
              siteId: draft.site.id,
              visitLocalId: draft.localId,
            })
          }
          continue
        }
      }
      updatedDrafts.push(draft)
    }
    if (changed) setDrafts(updatedDrafts)
  }, [pushNotification])

  const syncPending = useCallback(async (accessToken = token, options: { manual?: boolean } = {}) => {
    if (!accessToken || syncLockRef.current) return
    const allLocal = await loadDrafts()
    const pendingProgress = allLocal.filter((draft) => {
      if (draft.status !== 'in_progress' || !isDraftPendingSync(draft)) return false
      if (!options.manual && draft.syncError?.toLowerCase().includes('not currently assigned')) return false
      return true
    })
    const pendingQueued = allLocal.filter((draft) => {
      if (draft.status !== 'queued') return false
      if (!options.manual && draft.syncError?.toLowerCase().includes('not currently assigned')) return false
      return true
    })
    if (!pendingProgress.length && !pendingQueued.length) return

    syncLockRef.current = true
    let firstError = ''
    try {
      for (const draft of pendingProgress) {
        try {
          const syncedProgress = await syncDraftProgress(draft, accessToken, questions)
          const clean = { ...syncedProgress, syncError: undefined }
          await saveDraft(clean)
          setDrafts((current) => current.map((item) => (item.localId === clean.localId ? clean : item)))
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Network unavailable'
          if (!firstError) firstError = msg
          const flagged = { ...draft, syncError: msg }
          await saveDraft(flagged)
          setDrafts((current) => current.map((item) => (item.localId === flagged.localId ? flagged : item)))
        }
      }

      let syncedCount = 0
      for (const draft of pendingQueued) {
        try {
          const synced = await syncDraft(draft, accessToken, questions)
          const clean = { ...synced, syncError: undefined }
          await saveDraft(clean)
          setDrafts((current) => current.map((item) => (item.localId === clean.localId ? clean : item)))
          syncedCount += 1
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Sync failed'
          if (!firstError) firstError = msg
          const flagged = { ...draft, syncError: msg }
          await saveDraft(flagged)
          setDrafts((current) => current.map((item) => (item.localId === flagged.localId ? flagged : item)))
        }
      }

      if (firstError) {
        setBanner(`Sync pending: ${firstError}`)
        if (options.manual) Alert.alert('Sync issue', firstError)
      }
      if (syncedCount > 0) {
        await pushNotification({
          title: 'Audits synced',
          body: `${syncedCount} queued site audit${syncedCount === 1 ? '' : 's'} uploaded successfully.`,
          type: 'sync',
        })
      }
    } finally {
      syncLockRef.current = false
    }
  }, [token, questions, pushNotification])

  const refreshData = useCallback(async (accessToken: string, options: { notifyNewSites?: boolean } = {}) => {
    try {
      const data = await loadAssignedData(accessToken)
      setSites(data.sites)
      setQuestions(data.questions)
      setAssignments(data.assignments)
      setServerVisits(data.visits)
      await saveCache(data.sites, data.questions, data.assignments)

      // Purge stale mock or unassigned local drafts that are not in the user's live assigned sites
      const validSiteKeys = new Set(data.sites.map((s) => `${s.id}:${s.site_id}`))
      const currentLocalDrafts = await loadDrafts()
      const removedIds = new Set<string>()
      for (const draft of currentLocalDrafts) {
        if (draft.status !== 'synced' && !validSiteKeys.has(`${draft.site.id}:${draft.site.site_id}`)) {
          await cancelInProgressVisitReminder(draft.localId)
          await deleteDraft(draft.localId)
          removedIds.add(draft.localId)
        }
      }
      if (removedIds.size > 0) {
        setDrafts((current) => current.filter((d) => !removedIds.has(d.localId)))
        setActiveDraftId((currentId) => (currentId && removedIds.has(currentId) ? null : currentId))
      }

      if (hasLoadedSiteSnapshotRef.current && options.notifyNewSites !== false) {
        const newlyAssigned = data.sites.filter((site) => !knownSiteIdsRef.current.has(site.id))
        for (const site of newlyAssigned) {
          await pushNotification({
            title: `New Site Assigned · ${site.site_id}`,
            body: `${site.bank} (${site.city}, ${site.state}) is now in your assigned sites.`,
            type: 'assignment',
            siteId: site.id,
          })
        }
      }
      knownSiteIdsRef.current = new Set(data.sites.map((site) => site.id))
      hasLoadedSiteSnapshotRef.current = true

      await applyServerVisitStatuses(data.visits)
      await syncPending(accessToken)
      setBanner('')
    } catch {
      setBanner('Offline mode · saved visits stay on this device until you reconnect.')
    }
  }, [applyServerVisitStatuses, pushNotification, syncPending])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        await ensureNotificationChannel()
        await getDatabase()
        const [localDrafts, cache, savedNotifs, storedToken, storedUser, perm, dailyOn] = await Promise.all([
          loadDrafts(),
          loadCache(),
          loadNotifications(),
          SecureStore.getItemAsync(TOKEN_KEY),
          SecureStore.getItemAsync(USER_KEY),
          getNotificationPermissionState(),
          isDailyShiftReminderEnabled(),
        ])
        if (!alive) return
        setDrafts(localDrafts)
        setSites(cache.sites)
        setQuestions(cache.questions)
        setAssignments(cache.assignments)
        setNotifications(savedNotifs)
        setNotifPermission(perm)
        setDailyReminder(dailyOn)

        if (cache.sites.length) {
          knownSiteIdsRef.current = new Set(cache.sites.map((s) => s.id))
          hasLoadedSiteSnapshotRef.current = true
        }

        if (storedToken && storedUser) {
          const cachedUser = JSON.parse(storedUser) as FieldUser
          setToken(storedToken)
          setUser(cachedUser)
          try {
            const result = await request<{ user: FieldUser | null }>('auth/me', { token: storedToken })
            if (result.user) {
              setUser(result.user)
              await SecureStore.setItemAsync(USER_KEY, JSON.stringify(result.user))
            }
          } catch {
            setBanner('Offline mode · saved visits stay on this device until you reconnect.')
          }
          await refreshData(storedToken, { notifyNewSites: true })
        }
      } catch {
        setBanner('Local visit storage is unavailable. Please restart the app.')
      } finally {
        if (alive) setReady(true)
      }
    })()
    return () => { alive = false }
  }, [])

  const reportLiveLocation = useCallback(async (accessToken: string, siteIdLabel?: string) => {
    try {
      let perm = await Location.getForegroundPermissionsAsync()
      if (!perm.granted) {
        perm = await Location.requestForegroundPermissionsAsync()
      }
      if (!perm.granted) return
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .catch(() => Location.getLastKnownPositionAsync())
      if (!pos?.coords) return
      await sendLocationPing(accessToken, {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? undefined,
        site_id: siteIdLabel,
      })
    } catch {
      // Silently ignore live ping errors when offline
    }
  }, [])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && token) {
        refreshData(token, { notifyNewSites: true })
        void reportLiveLocation(token, currentDraft?.site.site_id)
        getNotificationPermissionState().then(setNotifPermission).catch(() => {})
      }
    })
    return () => sub.remove()
  }, [token, refreshData, reportLiveLocation, currentDraft?.site.site_id])

  // Periodic polling while active so new assignments or manager review updates trigger notifications promptly
  useEffect(() => {
    if (!token) return
    void reportLiveLocation(token, currentDraft?.site.site_id)
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        refreshData(token, { notifyNewSites: true })
        void reportLiveLocation(token, currentDraft?.site.site_id)
      }
    }, 60000)
    return () => clearInterval(timer)
  }, [token, refreshData, reportLiveLocation, currentDraft?.site.site_id])

  // Fast auto-retry loop when offline progress or queued audits are waiting to sync
  const hasPendingSync = drafts.some(isDraftPendingSync)
  useEffect(() => {
    if (!token || !hasPendingSync) return
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        syncPending(token)
      }
    }, 15000)
    return () => clearInterval(timer)
  }, [token, hasPendingSync, syncPending])

  // Handle tapping an OS notification
  useEffect(() => {
    if (Platform.OS === 'web') return
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined
      if (data?.visitLocalId && typeof data.visitLocalId === 'string') {
        setActiveDraftId(data.visitLocalId)
        return
      }
      if (data?.type === 'assignment') {
        setActiveDraftId(null)
        setTab('Sites')
        return
      }
      setActiveDraftId(null)
      setTab('Alerts')
    })
    return () => sub.remove()
  }, [])

  async function handleLogin(email: string, password: string) {
    setBusy('Signing in…')
    try {
      const result = await login(email.trim(), password)
      setUser(result.user)
      setToken(result.access_token)
      setShowReveal(true)
      setBanner('')
      const granted = await requestNotificationPermissions()
      setNotifPermission(granted ? 'granted' : 'denied')
      try {
        const me = await request<{ user: FieldUser | null }>('auth/me', { token: result.access_token })
        if (me.user) {
          setUser(me.user)
          await SecureStore.setItemAsync(USER_KEY, JSON.stringify(me.user))
        }
      } catch { /* ignore */ }
      hasLoadedSiteSnapshotRef.current = false
      await refreshData(result.access_token, { notifyNewSites: false })
      void reportLiveLocation(result.access_token)
      const freshSites = (await loadCache()).sites
      if (freshSites.length > 0) {
        await pushNotification({
          title: 'Assigned sites loaded',
          body: `You have ${freshSites.length} assigned site${freshSites.length === 1 ? '' : 's'} ready for audit.`,
          type: 'assignment',
          sendOsAlert: false,
        })
      }
    } catch (error) {
      Alert.alert('Could not sign in', error instanceof Error ? error.message : 'Check your connection and try again.')
    } finally {
      setBusy('')
    }
  }

  async function signOut() {
    if (token) await logout(token)
    setToken(null)
    setUser(null)
    setSites([])
    setAssignments([])
    setQuestions([])
    setServerVisits([])
    setActiveDraftId(null)
    setViewingServerVisit(null)
    setBanner('')
    await saveCache([], [], []).catch(() => {})
    knownSiteIdsRef.current = new Set()
    hasLoadedSiteSnapshotRef.current = false
  }

  async function handleManualRefresh() {
    if (!token) return
    setRefreshing(true)
    try {
      await refreshData(token, { notifyNewSites: true })
    } finally {
      setRefreshing(false)
    }
  }

  async function getGps(): Promise<Gps> {
    const permission = await Location.requestForegroundPermissionsAsync()
    if (!permission.granted) throw new Error('Allow location access to record the site visit GPS check-in.')
    const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
    return { latitude: location.coords.latitude, longitude: location.coords.longitude, accuracy: location.coords.accuracy ?? 0 }
  }

  async function startVisit(site: Site) {
    if (!questions.length) {
      Alert.alert('Checklist unavailable', 'Pull down to refresh your checklist from the server before starting a visit.')
      return
    }
    setBusy('Getting GPS…')
    try {
      const gps = await getGps()
      if (token) {
        void sendLocationPing(token, { latitude: gps.latitude, longitude: gps.longitude, accuracy: gps.accuracy, site_id: site.site_id }).catch(() => {})
      }
      const local = localId()
      const newDraft: VisitDraft = {
        localId: local,
        site,
        startedAt: new Date().toISOString(),
        checkIn: gps,
        answers: {},
        incidentNotes: '',
        currentStep: 0,
        totalQuestions: questions.length,
        lastSavedAt: new Date().toISOString(),
        pendingProgressSync: true,
        status: 'in_progress',
      }
      if (token) {
        try {
          const started = await request<{ id: number; visit_code: string }>('visits', {
            method: 'POST',
            token,
            body: {
              site_id: site.id,
              latitude: gps.latitude,
              longitude: gps.longitude,
              accuracy: gps.accuracy,
              check_in_at: newDraft.startedAt,
              client_visit_id: local,
            },
          })
          newDraft.serverVisitId = started.id
          newDraft.visitCode = started.visit_code
          newDraft.pendingProgressSync = false
          newDraft.lastSyncedAt = new Date().toISOString()
        } catch {
          setBanner('Visit saved offline · it will sync when the connection returns.')
        }
      }
      await saveDraft(newDraft)
      setDrafts((current) => [newDraft, ...current])
      setActiveDraftId(local)
      setTab('Sites')
      await scheduleInProgressVisitReminder(local, site.site_id)
    } catch (error) {
      Alert.alert('Location required', error instanceof Error ? error.message : 'Turn on location services and try again.')
    } finally {
      setBusy('')
    }
  }

  async function updateDraft(next: VisitDraft, options: { markDirty?: boolean } = {}): Promise<VisitDraft> {
    const stamped: VisitDraft = {
      ...next,
      lastSavedAt: new Date().toISOString(),
      totalQuestions: next.totalQuestions || questions.length,
      pendingProgressSync: options.markDirty === false ? next.pendingProgressSync : true,
    }
    setDrafts((current) => current.map((draft) => (draft.localId === stamped.localId ? stamped : draft)))
    await saveDraft(stamped)
    return stamped
  }

  async function pushProgressToServer(draftToPush: VisitDraft) {
    if (!token) {
      setStepSyncStatus('offline')
      return
    }
    if (syncLockRef.current) return
    syncLockRef.current = true
    setStepSyncStatus('syncing')
    try {
      const synced = await syncDraftProgress(draftToPush, token, questions)
      await saveDraft(synced)
      setDrafts((current) => current.map((item) => (item.localId === synced.localId ? synced : item)))
      setStepSyncStatus('synced')
      setBanner('')
    } catch {
      setStepSyncStatus('offline')
    } finally {
      syncLockRef.current = false
    }
  }

  async function answerQuestion(question: AuditQuestion, result: Answer['result'], value?: string) {
    if (!currentDraft) return
    const existing = currentDraft.answers[question.id]
    const answer: Answer = {
      ...existing,
      result,
      value: value !== undefined ? value : existing?.value,
    }
    await updateDraft({ ...currentDraft, answers: { ...currentDraft.answers, [question.id]: answer } })
  }

  async function updateQuestionNotes(question: AuditQuestion, notes: string) {
    if (!currentDraft) return
    const existing = currentDraft.answers[question.id] || {}
    await updateDraft({
      ...currentDraft,
      answers: { ...currentDraft.answers, [question.id]: { ...existing, notes } },
    })
  }

  async function captureProof(
    question: AuditQuestion,
    uri: string,
    meta?: { watermarked?: boolean; stampedAt?: string },
  ) {
    if (!currentDraft) return
    setBusy('Saving photo…')
    try {
      const durableUri = await keepProof(uri, currentDraft.localId, question.id)
      const proof: Proof = {
        uri: durableUri,
        uploadId: `${currentDraft.localId}-${question.id}-${Date.now()}`,
        capturedAt: new Date().toISOString(),
        latitude: currentDraft.checkIn.latitude,
        longitude: currentDraft.checkIn.longitude,
        synced: false,
        watermarked: meta?.watermarked,
        stampedAt: meta?.stampedAt || formatWatermarkTimestamp(new Date()),
      }
      const answer: Answer = { ...currentDraft.answers[question.id], proof }
      await updateDraft({ ...currentDraft, answers: { ...currentDraft.answers, [question.id]: answer } })
      setCameraQuestion(null)
    } catch (error) {
      Alert.alert('Photo not saved', error instanceof Error ? error.message : 'Please try again.')
    } finally {
      setBusy('')
    }
  }

  async function submitVisit() {
    if (!currentDraft) return
    const incomplete = questions.filter((question) => !isQuestionComplete(question, currentDraft.answers[question.id]))
    if (incomplete.length) {
      Alert.alert(
        'Audit incomplete',
        `${incomplete.length} checklist item${incomplete.length === 1 ? '' : 's'} still need an answer or required photo.`,
      )
      return
    }
    const incidentQuestion = questions.find((question) => question.response_type === 'yes_no')
    const incident = incidentQuestion ? currentDraft.answers[incidentQuestion.id]?.result === 'fail' : false
    if (incident && currentDraft.incidentNotes.trim().length < 5) {
      Alert.alert('Add incident notes', 'Describe the incident (at least 5 characters) before submitting this audit.')
      return
    }
    setBusy('Recording check-out…')
    try {
      const checkOut = { ...(await getGps()), capturedAt: new Date().toISOString() }
      let next: VisitDraft = { ...currentDraft, checkOut, status: 'queued', currentStep: questions.length }
      await updateDraft(next)
      await cancelInProgressVisitReminder(next.localId)
      if (token) {
        try {
          next = await syncDraft(next, token, questions)
          await updateDraft({ ...next, syncError: undefined }, { markDirty: false })
          setBanner('Audit submitted · photos and checklist synced.')
          await pushNotification({
            title: `Audit Submitted · ${next.site.site_id}`,
            body: `Visit ${next.visitCode || 'draft'} was synced to the server.`,
            type: 'sync',
            siteId: next.site.id,
            visitLocalId: next.localId,
          })
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Check your connection.'
          await updateDraft({ ...next, syncError: msg }, { markDirty: false })
          setBanner(`Audit saved locally · ${msg}`)
          await pushNotification({
            title: `Audit Saved Offline · ${next.site.site_id}`,
            body: 'Your audit is queued locally and will upload automatically when connected.',
            type: 'sync',
            siteId: next.site.id,
            visitLocalId: next.localId,
            sendOsAlert: false,
          })
        }
      }
      setActiveDraftId(null)
      setTab('History')
    } catch (error) {
      Alert.alert('Location required', error instanceof Error ? error.message : 'Turn on location services to record check-out.')
    } finally {
      setBusy('')
    }
  }

  async function retrySyncSingle(draft: VisitDraft) {
    if (!token) return
    setBusy('Syncing audit…')
    try {
      const synced = await syncDraft(draft, token, questions)
      await updateDraft({ ...synced, syncError: undefined }, { markDirty: false })
      setBanner('Audit synced successfully.')
      await pushNotification({
        title: `Audit Synced · ${synced.site.site_id}`,
        body: `Visit ${synced.visitCode || ''} uploaded successfully.`,
        type: 'sync',
        siteId: synced.site.id,
        visitLocalId: synced.localId,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Check your connection and try again.'
      await updateDraft({ ...draft, syncError: msg }, { markDirty: false })
      Alert.alert('Sync failed', msg)
    } finally {
      setBusy('')
    }
  }

  async function discardLocalDraft(localDraftId: string) {
    await cancelInProgressVisitReminder(localDraftId)
    await deleteDraft(localDraftId)
    setDrafts((current) => current.filter((d) => d.localId !== localDraftId))
    if (activeDraftId === localDraftId) setActiveDraftId(null)
    setBanner('Draft removed from this device.')
  }

  async function handleEnableNotifications() {
    const granted = await requestNotificationPermissions()
    setNotifPermission(granted ? 'granted' : 'denied')
    if (granted) {
      await pushNotification({
        title: 'Mobile notifications enabled',
        body: 'You will receive alerts for newly assigned sites, audit reviews, and reminders.',
        type: 'reminder',
      })
    } else {
      Alert.alert('Permission blocked', 'Enable notifications for Expo / SarMAudit in your device settings.')
    }
  }

  async function handleToggleDailyReminder(value: boolean) {
    const enabled = await setDailyShiftReminder(value)
    setDailyReminder(enabled)
    const perm = await getNotificationPermissionState()
    setNotifPermission(perm)
    if (value && !enabled) {
      Alert.alert('Permission needed', 'Allow notification permissions to enable daily 9:00 AM shift reminders.')
    }
  }

  async function handleSendTestNotification() {
    const granted = await requestNotificationPermissions()
    setNotifPermission(granted ? 'granted' : 'denied')
    if (!granted) {
      Alert.alert('Notifications disabled', 'Allow notification permission first.')
      return
    }
    await pushNotification({
      title: 'SarMAudit Alert Test',
      body: 'Mobile notifications are active on this device.',
      type: 'reminder',
    })
  }

  if (!ready) {
    return (
      <View style={s.loading}>
        <ActivityIndicator color={C.blue} size="large" />
        <Text style={s.mutedLarge}>Loading field workspace…</Text>
      </View>
    )
  }

  if (!user) return <LoginScreen busy={busy} onLogin={handleLogin} />

  if (showReveal) return <LogoRevealScreen onDone={() => setShowReveal(false)} />

  if (cameraQuestion && currentDraft) {
    return (
      <CameraScreen
        siteId={currentDraft.site.site_id}
        question={cameraQuestion}
        onCancel={() => setCameraQuestion(null)}
        onCapture={(uri, meta) => captureProof(cameraQuestion, uri, meta)}
        busy={busy}
      />
    )
  }

  async function openServerVisit(visitId: number) {
    const existing = drafts.find((d) => d.serverVisitId === visitId)
    if (existing) {
      setViewingServerVisit(null)
      setActiveDraftId(existing.localId)
      return
    }
    if (!token) {
      setBanner('Sign in online to load this audited site report.')
      return
    }
    setBusy('Loading audit…')
    try {
      const detail = await loadVisitDetail(visitId, token)
      setViewingServerVisit(detail)
    } catch (error) {
      Alert.alert('Could not open audit', error instanceof Error ? error.message : 'Unable to load this audit.')
    } finally {
      setBusy('')
    }
  }

  const completedVisitToView = (currentDraft && currentDraft.status !== 'in_progress' ? currentDraft : null) || viewingServerVisit
  if (completedVisitToView) {
    return (
      <CompletedVisitScreen
        draft={completedVisitToView}
        token={token}
        questions={questions}
        busy={busy}
        onBack={() => {
          setActiveDraftId(null)
          setViewingServerVisit(null)
        }}
        onRetrySync={() => retrySyncSingle(completedVisitToView)}
        onDiscard={() => {
          Alert.alert('Discard local draft?', 'This removes the unsynced visit from this phone.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Discard', style: 'destructive', onPress: () => discardLocalDraft(completedVisitToView.localId) },
          ])
        }}
      />
    )
  }

  if (currentDraft) {
    return (
      <VisitWizardScreen
        draft={currentDraft}
        questions={questions}
        busy={busy}
        syncStatus={stepSyncStatus}
        onSaveAndExit={async (stepIndex) => {
          const saved = await updateDraft({ ...currentDraft, currentStep: stepIndex })
          setActiveDraftId(null)
          pushProgressToServer(saved)
        }}
        onSetStep={async (stepIndex) => {
          await updateDraft({ ...currentDraft, currentStep: stepIndex }, { markDirty: false })
        }}
        onSaveProgress={async (stepIndex) => {
          const saved = await updateDraft({ ...currentDraft, currentStep: stepIndex })
          void pushProgressToServer(saved)
        }}
        onAnswer={answerQuestion}
        onQuestionNotes={updateQuestionNotes}
        onPhoto={(q) => {
          Keyboard.dismiss()
          setCameraQuestion(q)
        }}
        onNotes={(notes) => updateDraft({ ...currentDraft, incidentNotes: notes })}
        onSubmit={submitVisit}
      />
    )
  }

  const queued = drafts.filter(isDraftPendingSync).length
  const todayKey = localDateKey()
  const doneTodayIds = new Set(
    drafts
      .filter((draft) => (draft.status === 'synced' || draft.status === 'queued') && localDateKey(draft.startedAt) === todayKey)
      .map((draft) => draft.site.site_id),
  )
  for (const sv of serverVisits) {
    if (sv.visit_status !== 'in_progress' && sv.check_in_at && localDateKey(sv.check_in_at) === todayKey) {
      doneTodayIds.add(sv.site_id)
    }
  }
  const doneToday = doneTodayIds.size

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <View style={s.topbar}>
        <View style={s.brandLine}>
          <Image source={BRAND_LOGO_IMG} style={s.brandMarkImg} resizeMode="cover" />
          <View>
            <Text style={s.brandName}>SARMAUDIT</Text>
            <Text style={s.brandSub}>{t('FIELD OPERATIONS')}</Text>
          </View>
        </View>
        <View style={s.topbarRight}>
          <LanguageSwitcher variant="header" />
          <Pressable
            accessibilityLabel={t('Notifications')}
            style={s.bellButton}
            onPress={() => setTab('Alerts')}
          >
            <Text style={s.bellIcon}>🔔</Text>
            {unreadCount > 0 ? (
              <View style={s.bellBadge}>
                <Text style={s.bellBadgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable style={s.avatar} onPress={() => setTab('Profile')}>
            <Text style={s.avatarText}>{getInitials(user.full_name)}</Text>
          </Pressable>
        </View>
      </View>

      {banner ? (
        <Pressable style={s.banner} onPress={() => setBanner('')}>
          <Text style={s.bannerDot}>●</Text>
          <Text style={s.bannerText}>{banner}</Text>
          <Text style={s.bannerClose}>×</Text>
        </Pressable>
      ) : null}

      {tab === 'Sites' && (
        <AssignedSitesScreen
          user={user}
          sites={sites}
          assignments={assignments}
          drafts={drafts}
          serverVisits={serverVisits}
          questionsCount={questions.length}
          doneToday={doneToday}
          busy={busy}
          refreshing={refreshing}
          queued={queued}
          onRefresh={handleManualRefresh}
          onStart={startVisit}
          onOpenDraft={setActiveDraftId}
          onOpenServerVisit={openServerVisit}
          onSync={() => syncPending(token, { manual: true })}
        />
      )}

      {tab === 'Calendar' && (
        <CalendarScreen
          token={token}
          sites={sites}
          assignments={assignments}
          drafts={drafts}
          questionsCount={questions.length}
          busy={busy}
          onStart={startVisit}
          onOpenDraft={setActiveDraftId}
          onOpenServerVisit={openServerVisit}
        />
      )}

      {tab === 'History' && (
        <HistoryScreen
          drafts={drafts}
          serverVisits={serverVisits}
          sites={sites}
          fallbackQuestionCount={questions.length}
          onOpen={setActiveDraftId}
          onOpenServerVisit={openServerVisit}
        />
      )}

      {tab === 'Alerts' && (
        <AlertsScreen
          notifications={notifications}
          permissionState={notifPermission}
          onEnablePermission={handleEnableNotifications}
          onMarkAllRead={async () => {
            await markAllNotificationsRead()
            setNotifications((current) => current.map((n) => ({ ...n, read: true })))
          }}
          onClear={async () => {
            await clearNotifications()
            setNotifications([])
          }}
          onSelectNotification={async (item) => {
            if (!item.read) {
              const updated = { ...item, read: true }
              await saveNotification(updated)
              setNotifications((current) => current.map((n) => (n.id === item.id ? updated : n)))
            }
            if (item.visitLocalId && drafts.some((d) => d.localId === item.visitLocalId)) {
              setActiveDraftId(item.visitLocalId)
            } else if (item.type === 'assignment') {
              setTab('Sites')
            }
          }}
        />
      )}

      {tab === 'Profile' && (
        <ProfileScreen
          user={user}
          apiBase={API_BASE}
          notifPermission={notifPermission}
          dailyReminder={dailyReminder}
          onEnableNotifications={handleEnableNotifications}
          onToggleDailyReminder={handleToggleDailyReminder}
          onTestNotification={handleSendTestNotification}
          onSignOut={signOut}
          onSync={() => syncPending(token, { manual: true })}
        />
      )}

      <View style={s.bottomNav}>
        {(['Sites', 'Calendar', 'History', 'Alerts', 'Profile'] as TabName[]).map((name) => {
          const badge = name === 'History' ? queued : name === 'Alerts' ? unreadCount : 0
          const icon = name === 'Sites' ? '⌖' : name === 'Calendar' ? '▦' : name === 'History' ? '◷' : name === 'Alerts' ? '🔔' : '◉'
          return (
            <Pressable key={name} onPress={() => setTab(name)} style={s.navButton}>
              <Text style={[s.navIcon, tab === name && s.navActive]}>{icon}</Text>
              <Text style={[s.navLabel, tab === name && s.navLabelActive]}>{t(name)}</Text>
              {badge > 0 ? (
                <View style={[s.navBadge, name === 'Alerts' && { backgroundColor: C.red }]}>
                  <Text style={s.navBadgeText}>{badge > 9 ? '9+' : badge}</Text>
                </View>
              ) : null}
            </Pressable>
          )
        })}
      </View>
    </SafeAreaView>
  )
}

function LogoRevealScreen({ onDone }: { onDone: () => void }) {
  const timeline = useRef(new Animated.Value(0)).current
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    const anim = Animated.timing(timeline, {
      toValue: 5,
      duration: 5000,
      easing: Easing.linear,
      useNativeDriver: false,
    })
    anim.start(({ finished }) => {
      if (finished) doneRef.current()
    })
    return () => anim.stop()
  }, [timeline])

  const cardOpacity = timeline.interpolate({ inputRange: [0, 0.72, 5], outputRange: [0, 1, 1] })
  const cardScale = timeline.interpolate({
    inputRange: [0, 0.72, 2.35, 3.15, 5],
    outputRange: [0.72, 1.0, 1.0, 0.92, 0.92],
  })
  const cardLift = timeline.interpolate({
    inputRange: [0, 2.35, 3.15, 5],
    outputRange: [0, 0, -24, -24],
  })
  const sRevealW = timeline.interpolate({ inputRange: [0, 0.38, 1.62, 5], outputRange: [0, 0, 172, 172] })
  const mRevealW = timeline.interpolate({ inputRange: [0, 1.35, 2.47, 5], outputRange: [0, 0, 172, 172] })
  const sheenX = timeline.interpolate({ inputRange: [0, 2.48, 3.3, 5], outputRange: [-180, -180, 260, 260] })
  const wordOpacity = timeline.interpolate({ inputRange: [0, 2.67, 3.59, 5], outputRange: [0, 0, 1, 1] })
  const wordY = timeline.interpolate({ inputRange: [0, 2.67, 3.59, 5], outputRange: [18, 18, 0, 0] })
  const lineW = timeline.interpolate({ inputRange: [0, 3.13, 3.85, 5], outputRange: [0, 0, 150, 150] })
  const lineOpacity = timeline.interpolate({ inputRange: [0, 3.13, 3.6, 5], outputRange: [0, 0, 1, 1] })
  const progressW = timeline.interpolate({ inputRange: [0, 5], outputRange: ['0%', '100%'] })

  return (
    <SafeAreaView style={s.revealSafe} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="light-content" />
      <View style={s.revealBgGlow} />
      <View style={s.revealTopRow}>
        <Text style={s.revealTag}>SAR M AUDIT · WELCOME</Text>
        <Pressable onPress={onDone} style={s.revealSkipBtn}>
          <Text style={s.revealSkipText}>Skip →</Text>
        </Pressable>
      </View>

      <View style={s.revealCenter}>
        <Animated.View
          style={[
            s.revealCard,
            {
              opacity: cardOpacity,
              transform: [{ translateY: cardLift }, { scale: cardScale }],
            },
          ]}
        >
          <Animated.View style={[s.revealLayerClip, { width: sRevealW }]}>
            <Image source={BRAND_LOGO_S_IMG} style={s.revealLayerImg} resizeMode="contain" />
          </Animated.View>
          <Animated.View style={[s.revealLayerClip, { width: mRevealW }]}>
            <Image source={BRAND_LOGO_M_IMG} style={s.revealLayerImg} resizeMode="contain" />
          </Animated.View>
          <Animated.View style={[s.revealSheen, { transform: [{ translateX: sheenX }, { rotate: '-20deg' }] }]} />
        </Animated.View>

        <Animated.View style={{ alignItems: 'center', opacity: wordOpacity, transform: [{ translateY: wordY }] }}>
          <Text style={s.revealTitle}>Sar M Audit</Text>
          <Animated.View style={[s.revealLine, { width: lineW, opacity: lineOpacity }]} />
        </Animated.View>
      </View>

      <View style={s.revealFooter}>
        <View style={s.revealTrack}>
          <Animated.View style={[s.revealProgress, { width: progressW }]} />
        </View>
      </View>
    </SafeAreaView>
  )
}

function LoginScreen({ busy, onLogin }: { busy: string; onLogin: (email: string, password: string) => void }) {
  const { t } = useI18n()
  const insets = useSafeAreaInsets()
  const { kbHeight, extraPadding, onContainerLayout } = useKeyboardOverlap(insets.bottom)
  const loginScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [focusedField, setFocusedField] = useState<'email' | 'password' | null>(null)

  useEffect(() => {
    if (kbHeight <= 0) {
      setFocusedField(null)
      return
    }
    if (!focusedField) return
    const tmr = setTimeout(() => {
      loginScrollRef.current?.scrollToEnd({ animated: true })
    }, 110)
    return () => clearTimeout(tmr)
  }, [kbHeight, extraPadding, focusedField])

  return (
    <SafeAreaView style={s.loginSafe} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="light-content" />
      <View
        style={[s.loginWrap, extraPadding > 0 && { paddingBottom: extraPadding }]}
        onLayout={(e) => onContainerLayout(e.nativeEvent.layout.height)}
      >
        <ScrollView
          ref={loginScrollRef}
          contentContainerStyle={s.loginScroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ alignItems: 'flex-end', marginBottom: 8 }}>
            <LanguageSwitcher variant="header" />
          </View>
          <View style={s.loginBrand}>
            <Image source={BRAND_LOGO_IMG} style={s.loginMarkImg} resizeMode="cover" />
            <Text style={s.loginBrandName}>SARMAUDIT</Text>
            <Text style={s.loginTag}>SITE VISIT · FIELD PROOF · COMPLIANCE</Text>
          </View>
          <View style={s.loginCard}>
            <Text style={s.loginEyebrow}>{t('FIELD OPERATIONS')}</Text>
            <Text style={s.loginTitle}>{t('Sign in to audit assigned sites.')}</Text>
            <Text style={s.loginCopy}>Use your assigned technician or housekeeper credentials to view your live sites.</Text>

            <Text style={s.formLabel}>{t('Work email').toUpperCase()}</Text>
            <VoiceTextInput
              containerStyle={{ marginBottom: 14 }}
              placeholder="you@company.com"
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
              speechFieldId="login-email"
              onFocus={() => {
                setFocusedField('email')
                if (kbHeight > 0) setTimeout(() => loginScrollRef.current?.scrollToEnd({ animated: true }), 80)
              }}
            />

            <Text style={s.formLabel}>{t('Password').toUpperCase()}</Text>
            <TextInput
              style={s.input}
              placeholder={t('Password')}
              placeholderTextColor="#7f8fa3"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
              onFocus={() => {
                setFocusedField('password')
                if (kbHeight > 0) setTimeout(() => loginScrollRef.current?.scrollToEnd({ animated: true }), 80)
              }}
            />

            <Pressable
              style={[s.loginButton, (!!busy || !email.trim() || !password) && s.buttonDisabled]}
              disabled={!!busy || !email.trim() || !password}
              onPress={() => onLogin(email, password)}
            >
              <Text style={s.loginButtonText}>{busy || `${t('Sign in to field app')}  →`}</Text>
            </Pressable>

            <View style={s.secureLine}>
              <Text style={s.secureIcon}>◇</Text>
              <Text style={s.secureText}>{t('Live data syncs directly with your SarMAudit server.')}</Text>
            </View>
          </View>
          <Text style={s.loginFooter}>GLOBAL SERVICES  ·  POWERED BY SAR</Text>
          {kbHeight > 0 ? <View style={{ height: 72 }} /> : null}
        </ScrollView>
      </View>
    </SafeAreaView>
  )
}

function AssignedSitesScreen({
  user, sites, assignments, drafts, serverVisits, questionsCount, doneToday, busy, refreshing, queued,
  onRefresh, onStart, onOpenDraft, onOpenServerVisit, onSync,
}: {
  user: FieldUser
  sites: Site[]
  assignments: SiteAssignment[]
  drafts: VisitDraft[]
  serverVisits: ServerVisitSummary[]
  questionsCount: number
  doneToday: number
  busy: string
  refreshing: boolean
  queued: number
  onRefresh: () => void
  onStart: (site: Site) => void
  onOpenDraft: (id: string) => void
  onOpenServerVisit: (visitId: number) => void
  onSync: () => void
}) {
  const { t } = useI18n()
  const [filter, setFilter] = useState<SiteFilter>('all')
  const assignedSiteIds = useMemo(() => new Set(sites.map((site) => site.id)), [sites])
  const pendingDrafts = drafts.filter(
    (draft) => draft.status === 'in_progress' && assignedSiteIds.has(draft.site.id),
  )

  const routeBadge = useMemo(() => {
    if (user.region?.trim()) return user.region.trim().toUpperCase()
    const cities = [...new Set(sites.map((site) => site.city).filter(Boolean))]
    if (!cities.length) return 'ASSIGNED SITES'
    return cities.slice(0, 2).join(', ').toUpperCase()
  }, [user.region, sites])

  const todayKey = localDateKey()
  const filteredSites = useMemo(() => {
    return sites.filter((site) => {
      const completedLocal = drafts.some(
        (d) => d.site.id === site.id && (d.status === 'queued' || d.status === 'synced') && localDateKey(d.startedAt) === todayKey,
      )
      const completedServer = serverVisits.some(
        (sv) => sv.site_id === site.site_id && sv.visit_status !== 'in_progress' && sv.check_in_at && localDateKey(sv.check_in_at) === todayKey,
      )
      const completed = completedLocal || completedServer
      const active = drafts.some((d) => d.site.id === site.id && d.status === 'in_progress')
      if (filter === 'done') return completed
      if (filter === 'in_progress') return active
      if (filter === 'pending') return !completed && !active
      return true
    })
  }, [sites, drafts, serverVisits, filter, todayKey])

  return (
    <ScrollView
      contentContainerStyle={s.page}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.blue} />}
    >
      <View style={s.greeting}>
        <Text style={s.greetingDate}>
          {new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}  ·  FIELD SHIFT
        </Text>
        <Text style={s.greetingTitle}>
          {t('Hello')}, {user.full_name.split(' ')[0] || 'Auditor'}
        </Text>
        <Text style={s.greetingCopy}>{t('Review your assigned sites and complete step-by-step audits.')}</Text>
      </View>

      <View style={s.summaryCard}>
        <View style={s.summaryHead}>
          <View>
            <Text style={s.cardEyebrow}>{t('YOUR SHIFT')}</Text>
            <Text style={s.summaryTitle}>{t('Assigned site visits')}</Text>
          </View>
          <View style={s.shiftIcon}><Text style={s.shiftIconText}>⌖</Text></View>
        </View>
        <View style={s.summaryStats}>
          <View>
            <Text style={s.summaryValue}>{sites.length.toString().padStart(2, '0')}</Text>
            <Text style={s.summaryLabel}>{t('ASSIGNED SITES')}</Text>
          </View>
          <View style={s.statDivider} />
          <View>
            <Text style={s.summaryValue}>{doneToday.toString().padStart(2, '0')}</Text>
            <Text style={s.summaryLabel}>{t('VISITS DONE')}</Text>
          </View>
          <View style={s.statDivider} />
          <View>
            <Text style={[s.summaryValue, queued > 0 && { color: '#f4c063' }]}>{queued.toString().padStart(2, '0')}</Text>
            <Text style={s.summaryLabel}>{t('TO SYNC')}</Text>
          </View>
        </View>
        <View style={s.summaryProgress}>
          <View style={s.progressTrack}>
            <View style={[s.progressFill, { width: `${Math.min(100, sites.length ? (doneToday / sites.length) * 100 : 0)}%` }]} />
          </View>
          <Text style={s.progressCaption}>{sites.length ? `${Math.min(100, Math.round((doneToday / sites.length) * 100))}%` : '0%'} {t('complete')}</Text>
        </View>
      </View>

      {queued > 0 ? (
        <Pressable style={s.syncCard} onPress={onSync}>
          <View style={s.syncIcon}><Text style={{ fontSize: 18 }}>↻</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.syncTitle}>{queued} visit{queued === 1 ? '' : 's'} waiting to sync</Text>
            <Text style={s.syncCopy}>Saved securely on this device</Text>
          </View>
          <Text style={s.syncAction}>{t('Sync now')} →</Text>
        </Pressable>
      ) : null}

      {pendingDrafts.length > 0 ? (
        <View style={s.section}>
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle}>{t('Continue your audit')}</Text>
            <Pill label={`${pendingDrafts.length} IN PROGRESS`} tone="amber" />
          </View>
          {pendingDrafts.map((draft) => {
            const stepNum = Math.min((draft.currentStep ?? 0) + 1, (draft.totalQuestions || questionsCount || 1) + 1)
            const totalSteps = (draft.totalQuestions || questionsCount || 0) + 1
            return (
              <Pressable key={draft.localId} onPress={() => onOpenDraft(draft.localId)} style={s.resumeCard}>
                <View style={s.resumeIcon}><Text style={{ fontSize: 18, color: C.amber }}>◷</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.siteId}>{draft.site.site_id}</Text>
                  <Text style={s.siteMeta}>
                    {draft.site.bank} · Step {stepNum} of {totalSteps} · Saved {shortTime(draft.lastSavedAt || draft.startedAt)}
                  </Text>
                </View>
                <Text style={s.chevron}>→</Text>
              </Pressable>
            )
          })}
        </View>
      ) : null}

      <View style={s.section}>
        <View style={s.sectionHeader}>
          <View style={{ flex: 1 }}>
            <Text style={s.sectionTitle}>{t('Your assigned sites')}</Text>
            <Text style={s.sectionSub}>{sites.length} active location{sites.length === 1 ? '' : 's'}</Text>
          </View>
          <View style={s.sectionHeaderActions}>
            <Text style={s.routeLabel}>{routeBadge}</Text>
            <Pressable style={s.refreshChip} onPress={onRefresh} disabled={refreshing}>
              <Text style={s.refreshChipText}>{refreshing ? t('Refreshing…') : `↻ ${t('Refresh')}`}</Text>
            </Pressable>
          </View>
        </View>

        {sites.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
            {([
              ['all', t('All')],
              ['pending', t('Pending')],
              ['in_progress', t('In Progress')],
              ['done', t('Completed')],
            ] as [SiteFilter, string][]).map(([key, label]) => (
              <Pressable
                key={key}
                onPress={() => setFilter(key)}
                style={[s.filterPill, filter === key && s.filterPillActive]}
              >
                <Text style={[s.filterPillText, filter === key && s.filterPillTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {filteredSites.length === 0 ? (
          <View style={s.emptyCard}>
            <Text style={s.emptyIcon}>⌖</Text>
            <Text style={s.emptyTitle}>
              {sites.length === 0 ? 'No assigned sites found' : 'No sites in this filter'}
            </Text>
            <Text style={s.emptyCopy}>
              {sites.length === 0
                ? 'Active sites assigned to your account will appear here. Ask your manager to assign a site, then tap Refresh.'
                : 'Switch filter above to view your other assigned sites.'}
            </Text>
            <View style={{ marginTop: 14, width: '100%' }}>
              <Button
                title={sites.length === 0 ? 'Refresh assigned sites' : 'Show all assigned sites'}
                mode="secondary"
                onPress={sites.length === 0 ? onRefresh : () => setFilter('all')}
              />
            </View>
          </View>
        ) : (
          filteredSites.map((site, index) => {
            const completedDraft = drafts.find(
              (draft) =>
                draft.site.id === site.id &&
                (draft.status === 'queued' || draft.status === 'synced') &&
                localDateKey(draft.startedAt) === todayKey,
            )
            const completedServerVisit = !completedDraft
              ? serverVisits.find(
                  (sv) =>
                    sv.site_id === site.site_id &&
                    sv.visit_status !== 'in_progress' &&
                    sv.check_in_at &&
                    localDateKey(sv.check_in_at) === todayKey,
                )
              : undefined
            const isCompleted = Boolean(completedDraft || completedServerVisit)
            const active = drafts.find((draft) => draft.site.id === site.id && draft.status === 'in_progress')
            const assignment = assignments.find((a) => a.site_id === site.id && a.activity_status === 'active')
            return (
              <View key={site.id} style={[s.siteCard, isCompleted && s.siteCardComplete]}>
                <View style={s.siteCardTop}>
                  <View style={[s.siteIcon, isCompleted && s.siteIconComplete]}>
                    <Text style={[s.siteIconText, isCompleted && { color: C.green }]}>
                      {isCompleted ? '✓' : '⌖'}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={s.siteTitleRow}>
                      <Text style={s.siteId}>{site.site_id}</Text>
                      {isCompleted ? (
                        <Pill label="VISITED" tone="green" />
                      ) : active ? (
                        <Pill label="IN PROGRESS" tone="amber" />
                      ) : (
                        <Pill label={index === 0 ? 'NEXT STOP' : 'ASSIGNED'} tone={index === 0 ? 'blue' : 'gray'} />
                      )}
                    </View>
                    <Text style={s.siteMeta}>
                      {site.bank} · {site.customer}
                    </Text>
                    <Text style={s.siteLocation}>
                      {site.city}, {site.state}{site.pincode ? ` - ${site.pincode}` : ''}
                    </Text>
                  </View>
                </View>

                <View style={s.addressLine}>
                  <Text style={s.addressIcon}>⌖</Text>
                  <Text style={s.addressText}>{site.address}</Text>
                </View>

                {assignment ? (
                  <View style={s.assignmentLine}>
                    <Text style={s.assignmentText}>
                      Assigned {shortDate(assignment.starts_on)}
                      {assignment.ends_on ? ` – ${shortDate(assignment.ends_on)}` : ' (Ongoing)'}
                      {assignment.assigned_by_name ? ` · By ${assignment.assigned_by_name}` : ''}
                    </Text>
                  </View>
                ) : null}

                <View style={s.siteCardFoot}>
                  <View>
                    <Text style={s.codeLabel}>SITE CODE</Text>
                    <Text style={s.codeValue}>{site.site_code}</Text>
                  </View>
                  <Button
                    title={
                      active
                        ? `Resume Step ${Math.min((active.currentStep ?? 0) + 1, questionsCount + 1)}`
                        : isCompleted
                          ? 'View visit'
                          : 'Start visit'
                    }
                    mode={isCompleted ? 'secondary' : 'primary'}
                    compact
                    disabled={!!busy}
                    onPress={() => {
                      if (active) onOpenDraft(active.localId)
                      else if (completedDraft) onOpenDraft(completedDraft.localId)
                      else if (completedServerVisit) onOpenServerVisit(completedServerVisit.id)
                      else onStart(site)
                    }}
                    icon={active ? '↻' : isCompleted ? '✓' : '→'}
                  />
                </View>
              </View>
            )
          })
        )}
      </View>

      <View style={s.locationHint}>
        <Text style={s.locationHintIcon}>⌖</Text>
        <Text style={s.locationHintText}>Location is only recorded when you start and submit a site visit.</Text>
      </View>
      <View style={{ height: 24 }} />
    </ScrollView>
  )
}

function VisitWizardScreen({
  draft, questions, busy, syncStatus,
  onSaveAndExit, onSetStep, onSaveProgress, onAnswer, onQuestionNotes, onPhoto, onNotes, onSubmit,
}: {
  draft: VisitDraft
  questions: AuditQuestion[]
  busy: string
  syncStatus: 'idle' | 'syncing' | 'synced' | 'offline'
  onSaveAndExit: (stepIndex: number) => void
  onSetStep: (stepIndex: number) => void
  onSaveProgress: (stepIndex: number) => Promise<void>
  onAnswer: (question: AuditQuestion, answer: Answer['result'], value?: string) => void
  onQuestionNotes: (question: AuditQuestion, notes: string) => void
  onPhoto: (question: AuditQuestion) => void
  onNotes: (value: string) => void
  onSubmit: () => void
}) {
  const { t } = useI18n()
  const insets = useSafeAreaInsets()
  const { kbHeight, extraPadding, onContainerLayout } = useKeyboardOverlap(insets.bottom)
  const totalSteps = questions.length + 1
  const [stepIndex, setStepIndex] = useState(() => Math.min(draft.currentStep ?? 0, questions.length))
  const [stepNotice, setStepNotice] = useState('')
  const [savedFeedback, setSavedFeedback] = useState('')
  const [focusedField, setFocusedField] = useState<'value' | 'incident' | 'note' | null>(null)
  const [preview, setPreview] = useState<{ source: ImageSourcePropType; title: string; subtitle?: string } | null>(null)
  const stepScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const bodyScrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
  const wizardCardYRef = useRef(0)
  const fieldYRef = useRef<{ value: number; incident: number; note: number }>({ value: 0, incident: 0, note: 0 })

  const scrollToField = useCallback((key: 'value' | 'incident' | 'note') => {
    const targetY = Math.max(0, wizardCardYRef.current + fieldYRef.current[key] - 16)
    bodyScrollRef.current?.scrollTo({ y: targetY, animated: true })
  }, [])

  function focusField(key: 'value' | 'incident' | 'note') {
    setFocusedField(key)
    if (kbHeight > 0) {
      setTimeout(() => scrollToField(key), 80)
    }
  }

  useEffect(() => {
    if (kbHeight <= 0) {
      setFocusedField(null)
      return
    }
    if (!focusedField) return
    const tmr = setTimeout(() => {
      scrollToField(focusedField)
    }, 120)
    return () => clearTimeout(tmr)
  }, [kbHeight, extraPadding, focusedField, scrollToField])

  useEffect(() => {
    if (stepIndex > questions.length) setStepIndex(questions.length)
  }, [questions.length, stepIndex])

  const answeredCount = questions.filter((q) => isQuestionComplete(q, draft.answers[q.id])).length
  const isReviewStep = stepIndex >= questions.length
  const currentQuestion = !isReviewStep ? questions[stepIndex] : undefined
  const currentAnswer = currentQuestion ? draft.answers[currentQuestion.id] : undefined
  const isIncidentQuestion = currentQuestion?.response_type === 'yes_no'
  const needsPhoto = currentQuestion
    ? currentQuestion.photo_required || (isIncidentQuestion && currentAnswer?.result === 'fail')
    : false
  const incidentQuestion = questions.find((q) => q.response_type === 'yes_no')
  const incidentReported = incidentQuestion ? draft.answers[incidentQuestion.id]?.result === 'fail' : false

  function goToStep(nextIndex: number) {
    Keyboard.dismiss()
    setFocusedField(null)
    const bounded = Math.max(0, Math.min(nextIndex, questions.length))
    setStepNotice('')
    setSavedFeedback('')
    setStepIndex(bounded)
    onSetStep(bounded)
    stepScrollRef.current?.scrollTo({ x: Math.max(0, bounded * 54 - 80), animated: true })
  }

  async function handleSaveCurrentOnly() {
    Keyboard.dismiss()
    setFocusedField(null)
    await onSaveProgress(stepIndex)
    setSavedFeedback(`Progress saved at ${shortTime(new Date().toISOString())}`)
  }

  async function handleSaveAndNext() {
    Keyboard.dismiss()
    setFocusedField(null)
    if (!currentQuestion) return
    if (!currentAnswer?.result) {
      setStepNotice('Select an answer for this step before continuing, or tap Save & Exit to finish later.')
      return
    }
    if ((currentQuestion.response_type === 'text' || currentQuestion.response_type === 'number') && !currentAnswer.value?.trim() && currentAnswer.result !== 'not_applicable') {
      setStepNotice('Enter a response value or choose N/A before continuing.')
      return
    }
    if (needsPhoto && !currentAnswer.proof) {
      setStepNotice('Capture the required photo proof before moving to the next step.')
      return
    }
    if (isIncidentQuestion && currentAnswer.result === 'fail' && draft.incidentNotes.trim().length < 5) {
      setStepNotice('Describe the incident (at least 5 characters) before moving to the next step.')
      return
    }
    setStepNotice('')
    const nextIdx = Math.min(stepIndex + 1, questions.length)
    await onSaveProgress(nextIdx)
    setStepIndex(nextIdx)
    setSavedFeedback(`Step ${stepIndex + 1} saved`)
    stepScrollRef.current?.scrollTo({ x: Math.max(0, nextIdx * 54 - 80), animated: true })
  }

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />

      <View style={s.visitTop}>
        <Pressable style={s.saveExitButton} onPress={() => onSaveAndExit(stepIndex)}>
          <Text style={s.saveExitText}>‹ Save & Exit</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.visitTopTitle} numberOfLines={1}>{draft.site.site_id}</Text>
          <Text style={s.visitTopSub}>
            {isReviewStep ? 'Final Review & Submit' : `Step ${stepIndex + 1} of ${questions.length}`}
          </Text>
        </View>
        <Pill
          label={`${answeredCount}/${questions.length}`}
          tone={answeredCount === questions.length ? 'green' : 'blue'}
        />
      </View>

      {/* Wizard Step Strip */}
      <View style={s.wizardStripWrap}>
        <ScrollView
          ref={stepScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.wizardStrip}
        >
          {questions.map((q, idx) => {
            const complete = isQuestionComplete(q, draft.answers[q.id])
            const active = idx === stepIndex
            return (
              <Pressable
                key={q.id}
                onPress={() => goToStep(idx)}
                style={[
                  s.stepChip,
                  complete && !active && s.stepChipDone,
                  active && s.stepChipActive,
                ]}
              >
                <Text
                  style={[
                    s.stepChipText,
                    complete && !active && { color: C.green },
                    active && { color: C.white },
                  ]}
                >
                  {complete && !active ? `✓ ${idx + 1}` : `${idx + 1}`}
                </Text>
              </Pressable>
            )
          })}
          <Pressable
            onPress={() => goToStep(questions.length)}
            style={[s.stepChip, s.stepChipReview, isReviewStep && s.stepChipActive]}
          >
            <Text style={[s.stepChipText, isReviewStep && { color: C.white }]}>Review</Text>
          </Pressable>
        </ScrollView>
        <View style={s.wizardProgressBar}>
          <View
            style={[
              s.wizardProgressFill,
              { width: `${Math.round(((stepIndex + 1) / Math.max(1, totalSteps)) * 100)}%` },
            ]}
          />
        </View>
      </View>

      <View
        style={{ flex: 1, paddingBottom: extraPadding }}
        onLayout={(e) => onContainerLayout(e.nativeEvent.layout.height)}
      >
        <ScrollView
          ref={bodyScrollRef}
          contentContainerStyle={s.visitPage}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {!isReviewStep && currentQuestion ? (
            <>
              <View style={s.miniSiteStrip}>
                <Text style={s.miniSiteText} numberOfLines={1}>
                  {draft.site.bank} · {draft.site.city}
                </Text>
                <Text style={s.miniGpsText}>GPS Check-in ✓</Text>
              </View>

              <View
                style={s.wizardCard}
                onLayout={(e) => { wizardCardYRef.current = e.nativeEvent.layout.y }}
              >
                <View style={s.wizardCardMeta}>
                  <Pill label={currentQuestion.category.toUpperCase()} tone="blue" />
                  {needsPhoto ? <Pill label="PHOTO REQUIRED" tone="red" /> : null}
                </View>

                <Text style={s.wizardStepCounter}>
                  Question {stepIndex + 1} of {questions.length}
                </Text>
                <Text style={s.wizardQuestionText}>{currentQuestion.question_text}</Text>

                {currentQuestion.response_type === 'text' || currentQuestion.response_type === 'number' ? (
                  <View
                    style={{ marginTop: 16 }}
                    onLayout={(e) => { fieldYRef.current.value = e.nativeEvent.layout.y }}
                  >
                    <Text style={s.formLabel}>
                      {currentQuestion.response_type === 'number' ? 'ENTER VALUE' : 'ENTER RESPONSE'}
                    </Text>
                    <VoiceTextInput
                      containerStyle={s.wizardTextInput}
                      value={currentAnswer?.value || ''}
                      keyboardType={currentQuestion.response_type === 'number' ? 'numeric' : 'default'}
                      placeholder={t('Tap mic to dictate')}
                      onChangeText={(val) => onAnswer(currentQuestion, val.trim() ? 'pass' : undefined, val)}
                      speechFieldId={`wizard-q-${currentQuestion.id}-value`}
                      onFocus={() => focusField('value')}
                    />
                    <View style={{ marginTop: 10, flexDirection: 'row', gap: 10 }}>
                      <AnswerChoice
                        label="N/A"
                        selected={currentAnswer?.result === 'not_applicable'}
                        tone="gray"
                        onPress={() => onAnswer(currentQuestion, 'not_applicable', 'Not applicable')}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={s.wizardChoicesWrap}>
                    <AnswerChoice
                      label={isIncidentQuestion ? 'No issue' : 'Pass'}
                      selected={currentAnswer?.result === 'pass'}
                      tone="green"
                      onPress={() => {
                        setStepNotice('')
                        onAnswer(currentQuestion, 'pass')
                      }}
                    />
                    <AnswerChoice
                      label={isIncidentQuestion ? 'Issue found' : 'Fail'}
                      selected={currentAnswer?.result === 'fail'}
                      tone="red"
                      onPress={() => {
                        setStepNotice('')
                        onAnswer(currentQuestion, 'fail')
                      }}
                    />
                    {!isIncidentQuestion ? (
                      <AnswerChoice
                        label="N/A"
                        selected={currentAnswer?.result === 'not_applicable'}
                        tone="gray"
                        onPress={() => {
                          setStepNotice('')
                          onAnswer(currentQuestion, 'not_applicable')
                        }}
                      />
                    ) : null}
                  </View>
                )}

                {/* Photo evidence */}
                {(needsPhoto || currentAnswer?.proof) ? (
                  <View style={s.photoSection}>
                    <Text style={s.formLabel}>
                      PHOTO EVIDENCE {needsPhoto ? '*' : '(OPTIONAL)'}
                    </Text>
                    {currentAnswer?.proof ? (
                      <View style={s.proofCard}>
                        <Pressable
                          onPress={() => setPreview({
                            source: { uri: currentAnswer.proof!.uri },
                            title: currentQuestion.question_text,
                            subtitle: `Captured ${shortDate(currentAnswer.proof!.capturedAt)} · ${shortTime(currentAnswer.proof!.capturedAt)}`,
                          })}
                        >
                          <Image source={{ uri: currentAnswer.proof.uri }} style={s.proofThumb} />
                          <Text style={s.zoomTag}>🔍 Zoom</Text>
                        </Pressable>
                        <View style={{ flex: 1 }}>
                          <Text style={s.proofTitle}>Photo attached ✓</Text>
                          <Text style={s.proofSub}>
                            Captured {shortTime(currentAnswer.proof.capturedAt)} · GPS tagged
                          </Text>
                          <Pressable style={s.retakeChip} onPress={() => onPhoto(currentQuestion)}>
                            <Text style={s.retakeChipText}>↻ Retake photo</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <Pressable style={s.takePhotoBox} onPress={() => onPhoto(currentQuestion)}>
                        <Text style={s.takePhotoIcon}>▣</Text>
                        <Text style={s.takePhotoTitle}>Capture required photo</Text>
                        <Text style={s.takePhotoSub}>Opens camera · Live proof only</Text>
                      </Pressable>
                    )}
                  </View>
                ) : null}

                {/* Incident details when incident question = fail */}
                {isIncidentQuestion && currentAnswer?.result === 'fail' ? (
                  <View
                    style={s.incidentInputWrap}
                    onLayout={(e) => { fieldYRef.current.incident = e.nativeEvent.layout.y }}
                  >
                    <Text style={[s.formLabel, { color: C.red }]}>INCIDENT DETAILS * (REQUIRED)</Text>
                    <VoiceTextInput
                      value={draft.incidentNotes}
                      onChangeText={(txt) => {
                        setStepNotice('')
                        onNotes(txt)
                      }}
                      containerStyle={s.incidentInput}
                      placeholder={t('Describe the incident clearly…')}
                      multiline
                      speechFieldId={`wizard-incident-${draft.localId}`}
                      onFocus={() => focusField('incident')}
                    />
                  </View>
                ) : null}

                {/* Optional note for any step */}
                <View
                  style={s.noteWrap}
                  onLayout={(e) => { fieldYRef.current.note = e.nativeEvent.layout.y }}
                >
                  <Text style={s.formLabel}>{t('NOTES (OPTIONAL)')}</Text>
                  <VoiceTextInput
                    value={currentAnswer?.notes || ''}
                    onChangeText={(txt) => onQuestionNotes(currentQuestion, txt)}
                    containerStyle={s.noteInput}
                    placeholder={t('Optional observation notes…')}
                    multiline
                    speechFieldId={`wizard-q-${currentQuestion.id}-note`}
                    onFocus={() => focusField('note')}
                  />
                </View>

                {stepNotice ? (
                  <View style={s.inlineError}>
                    <Text style={s.inlineErrorText}>{stepNotice}</Text>
                  </View>
                ) : null}

                <View style={s.saveMetaRow}>
                  <Text style={s.saveMetaText}>
                    {savedFeedback || `✓ Saved in app DB · ${shortTime(draft.lastSavedAt || draft.startedAt)}`}
                  </Text>
                  <Text
                    style={[
                      s.syncMetaBadge,
                      syncStatus === 'offline' || draft.pendingProgressSync ? s.syncMetaOffline : s.syncMetaSynced,
                    ]}
                  >
                    {syncStatus === 'syncing'
                      ? '↻ Pushing to server…'
                      : draft.pendingProgressSync || syncStatus === 'offline'
                        ? '⚠ Offline · queued to sync'
                        : draft.lastSyncedAt
                          ? `✓ On server · ${shortTime(draft.lastSyncedAt)}`
                          : '✓ Server ready'}
                  </Text>
                </View>
              </View>

              <View style={s.wizardActions}>
                <Button
                  title="← Back"
                  mode="secondary"
                  flex
                  disabled={stepIndex === 0}
                  onPress={() => goToStep(stepIndex - 1)}
                />
                <Button
                  title="Save"
                  mode="secondary"
                  onPress={handleSaveCurrentOnly}
                />
                <Button
                  title={stepIndex === questions.length - 1 ? 'Review →' : 'Save & Next →'}
                  mode="primary"
                  flex
                  onPress={handleSaveAndNext}
                />
              </View>
            </>
          ) : (
            /* Final Review & Submit Step */
            <>
              <View style={s.visitSiteCard}>
                <View style={s.visitSiteHeader}>
                  <View style={s.visitSiteSymbol}><Text style={{ fontSize: 20, color: C.blue }}>⌖</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.visitSiteId}>{draft.site.site_id}</Text>
                    <Text style={s.siteMeta}>{draft.site.bank} · {draft.site.city}</Text>
                  </View>
                  <Pill label="REVIEW" tone="blue" />
                </View>
                <Text style={s.visitAddress}>{draft.site.address}, {draft.site.state} {draft.site.pincode || ''}</Text>
                <View style={s.gpsRow}>
                  <View style={s.gpsDot} />
                  <Text style={s.gpsLabel}>GPS CHECK-IN</Text>
                  <Text style={s.gpsValue}>{draft.checkIn.latitude.toFixed(5)}, {draft.checkIn.longitude.toFixed(5)}</Text>
                </View>
              </View>

              <View style={s.checklistIntro}>
                <View>
                  <Text style={s.sectionTitle}>Review your answers</Text>
                  <Text style={s.sectionSub}>Tap any item to go back and make changes.</Text>
                </View>
              </View>

              {questions.map((q, index) => {
                const ans = draft.answers[q.id]
                const complete = isQuestionComplete(q, ans)
                const isIncident = q.response_type === 'yes_no'
                const resultLabel = !ans?.result
                  ? 'MISSING'
                  : isIncident
                    ? ans.result === 'pass'
                      ? 'NO ISSUE'
                      : 'ISSUE FOUND'
                    : ans.result === 'pass'
                      ? 'PASS'
                      : ans.result === 'fail'
                        ? 'FAIL'
                        : 'N/A'
                const tone = !complete ? 'amber' : ans?.result === 'fail' ? 'red' : ans?.result === 'pass' ? 'green' : 'gray'
                return (
                  <Pressable key={q.id} style={s.reviewRow} onPress={() => goToStep(index)}>
                    <View style={s.reviewNum}>
                      <Text style={s.reviewNumText}>{String(index + 1).padStart(2, '0')}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.reviewQuestion}>{q.question_text}</Text>
                      <View style={s.reviewMetaLine}>
                        <Pill label={resultLabel} tone={tone} />
                        {ans?.proof ? <Text style={s.reviewPhotoOk}>📷 Photo ✓</Text> : q.photo_required ? <Text style={s.reviewPhotoMissing}>Photo needed</Text> : null}
                      </View>
                      {ans?.value ? <Text style={s.reviewNote}>Value: {ans.value}</Text> : null}
                      {ans?.notes ? <Text style={s.reviewNote}>Note: {ans.notes}</Text> : null}
                    </View>
                    <Text style={s.editLink}>Edit</Text>
                  </Pressable>
                )
              })}

              {incidentReported ? (
                <View style={s.reviewIncidentCard}>
                  <Text style={[s.formLabel, { color: C.red }]}>INCIDENT NOTES</Text>
                  <Text style={s.reviewIncidentText}>
                    {draft.incidentNotes.trim() || 'Missing incident notes — tap the incident question above to add details.'}
                  </Text>
                </View>
              ) : null}

              <View style={s.visitGpsFooter}>
                <View style={s.gpsDot} />
                <Text style={s.gpsFooterText}>Check-in {new Date(draft.startedAt).toLocaleString()}</Text>
              </View>

              <View style={s.wizardActions}>
                <Button
                  title="← Back"
                  mode="secondary"
                  onPress={() => goToStep(Math.max(0, questions.length - 1))}
                />
                <Button
                  title={busy || `Submit Audit (${answeredCount}/${questions.length})`}
                  mode="primary"
                  flex
                  disabled={!!busy || answeredCount !== questions.length}
                  onPress={onSubmit}
                  icon="✓"
                />
              </View>
              <Text style={s.submitFootnote}>
                GPS check-out is recorded on submission. Answers and photos sync with your SarMAudit server.
              </Text>
            </>
          )}
          <View style={{ height: kbHeight > 0 ? 180 : 28 }} />
        </ScrollView>
      </View>
      <ImagePreviewModal preview={preview} onClose={() => setPreview(null)} />
    </SafeAreaView>
  )
}

function buildImageSource(uri: string, token: string | null): ImageSourcePropType {
  if ((uri.startsWith('http://') || uri.startsWith('https://')) && token) {
    return { uri, headers: { Authorization: `Bearer ${token}` } }
  }
  return { uri }
}

function ImagePreviewModal({
  preview, onClose,
}: {
  preview: { source: ImageSourcePropType; title: string; subtitle?: string } | null
  onClose: () => void
}) {
  return (
    <Modal visible={!!preview} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={s.previewBackdrop} edges={['top', 'bottom', 'left', 'right']}>
        <View style={s.previewTopBar}>
          <View style={{ flex: 1 }}>
            <Text style={s.previewTitle} numberOfLines={2}>{preview?.title || 'Audit photo'}</Text>
            {preview?.subtitle ? <Text style={s.previewSub}>{preview.subtitle}</Text> : null}
          </View>
          <Pressable style={s.previewCloseBtn} onPress={onClose}>
            <Text style={s.previewCloseText}>✕ Close</Text>
          </Pressable>
        </View>
        <Pressable style={s.previewImageStage} onPress={onClose}>
          {preview ? (
            <Image source={preview.source} style={s.previewFullImage} resizeMode="contain" />
          ) : null}
        </Pressable>
        <Text style={s.previewHint}>Tap anywhere outside the image or press Close to return</Text>
      </SafeAreaView>
    </Modal>
  )
}

function CompletedVisitScreen({
  draft, token, questions, busy, onBack, onRetrySync, onDiscard,
}: {
  draft: VisitDraft & { extraEvidence?: ServerVisitEvidence[] }
  token: string | null
  questions: AuditQuestion[]
  busy: string
  onBack: () => void
  onRetrySync: () => void
  onDiscard: () => void
}) {
  const [serverDetail, setServerDetail] = useState<(VisitDraft & { extraEvidence: ServerVisitEvidence[] }) | null>(null)
  const [failedLocalPhotos, setFailedLocalPhotos] = useState<Record<number, boolean>>({})
  const [preview, setPreview] = useState<{ source: ImageSourcePropType; title: string; subtitle?: string } | null>(null)

  useEffect(() => {
    let alive = true
    if (draft.serverVisitId && token) {
      loadVisitDetail(draft.serverVisitId, token)
        .then((detail) => {
          if (alive) setServerDetail(detail)
        })
        .catch(() => {})
    }
    return () => { alive = false }
  }, [draft.serverVisitId, token])

  const effectiveDraft = serverDetail && Object.keys(draft.answers).length === 0 ? serverDetail : draft
  const extraEvidence = draft.extraEvidence?.length ? draft.extraEvidence : (serverDetail?.extraEvidence || [])

  const statusLabel = effectiveDraft.reviewStatus
    ? effectiveDraft.reviewStatus.toUpperCase()
    : effectiveDraft.status === 'synced'
      ? 'SUBMITTED'
      : 'QUEUED TO SYNC'
  const statusTone = effectiveDraft.reviewStatus === 'approved'
    ? 'green'
    : effectiveDraft.reviewStatus === 'escalated'
      ? 'red'
      : effectiveDraft.status === 'synced'
        ? 'blue'
        : 'amber'

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <View style={s.visitTop}>
        <Pressable style={s.saveExitButton} onPress={onBack}>
          <Text style={s.saveExitText}>‹ Back</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.visitTopTitle}>{effectiveDraft.site.site_id}</Text>
          <Text style={s.visitTopSub}>{effectiveDraft.visitCode || 'LOCAL RECORD'} · {shortDate(effectiveDraft.startedAt)}</Text>
        </View>
        <Pill label={statusLabel} tone={statusTone} />
      </View>

      <ScrollView contentContainerStyle={s.visitPage} showsVerticalScrollIndicator={false}>
        <View style={s.visitSiteCard}>
          <Text style={s.visitSiteId}>{effectiveDraft.site.bank} · {effectiveDraft.site.customer}</Text>
          <Text style={s.visitAddress}>{effectiveDraft.site.address}, {effectiveDraft.site.city}, {effectiveDraft.site.state}</Text>
          <View style={s.gpsRow}>
            <Text style={s.gpsLabel}>CHECK-IN {shortTime(effectiveDraft.startedAt)}</Text>
            <Text style={s.gpsValue}>CHECK-OUT {shortTime(effectiveDraft.checkOut?.capturedAt)}</Text>
          </View>
        </View>

        {effectiveDraft.reviewNotes ? (
          <View style={s.reviewIncidentCard}>
            <Text style={s.formLabel}>MANAGER REVIEW NOTES</Text>
            <Text style={s.reviewIncidentText}>{effectiveDraft.reviewNotes}</Text>
          </View>
        ) : null}

        {effectiveDraft.status === 'queued' ? (
          <View style={{ marginBottom: 14, gap: 8 }}>
            {effectiveDraft.syncError ? (
              <View style={s.inlineError}>
                <Text style={s.inlineErrorText}>{effectiveDraft.syncError}</Text>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title={busy || 'Retry sync now'} onPress={onRetrySync} disabled={!!busy} icon="↻" flex />
              <Button title="Discard" mode="danger" onPress={onDiscard} disabled={!!busy} />
            </View>
          </View>
        ) : null}

        <Text style={[s.sectionTitle, { marginBottom: 10 }]}>Submitted answers</Text>
        {questions.map((q, index) => {
          const localAns = draft.answers[q.id]
          const remoteAns = serverDetail?.answers[q.id]
          const ans = localAns || remoteAns
          if (!ans) return null

          const remoteProof = remoteAns?.proof || (localAns?.proof?.remoteUri ? localAns.proof : undefined)
          const useRemote = Boolean(remoteProof && (failedLocalPhotos[q.id] || !localAns?.proof?.uri))
          const chosenProof = useRemote ? remoteProof : (localAns?.proof || remoteProof)
          const chosenUri = useRemote ? remoteProof?.uri : chosenProof?.uri
          const imgSource = chosenUri ? buildImageSource(chosenUri, token) : null
          const subtitle = chosenProof
            ? `Captured ${shortDate(chosenProof.capturedAt)} · ${shortTime(chosenProof.capturedAt)}${chosenProof.latitude ? ` · GPS ${chosenProof.latitude.toFixed(4)}, ${chosenProof.longitude?.toFixed(4)}` : ''}`
            : undefined

          return (
            <View key={q.id} style={s.reviewRow}>
              <View style={s.reviewNum}>
                <Text style={s.reviewNumText}>{String(index + 1).padStart(2, '0')}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.reviewQuestion}>{q.question_text}</Text>
                <View style={s.reviewMetaLine}>
                  <Pill
                    label={(ans.result || 'N/A').toUpperCase()}
                    tone={ans.result === 'pass' ? 'green' : ans.result === 'fail' ? 'red' : 'gray'}
                  />
                  {chosenProof ? <Text style={s.reviewPhotoOk}>📷 Photo attached</Text> : null}
                </View>
                {ans.value && !['OK', 'Issue found', 'Not applicable'].includes(ans.value) ? (
                  <Text style={s.reviewNote}>Response: {ans.value}</Text>
                ) : null}
                {ans.notes ? <Text style={s.reviewNote}>Note: {ans.notes}</Text> : null}
                {imgSource ? (
                  <Pressable
                    style={s.auditPhotoPressable}
                    onPress={() => setPreview({ source: imgSource, title: q.question_text, subtitle })}
                  >
                    <Image
                      source={imgSource}
                      style={s.auditPhotoThumb}
                      resizeMode="cover"
                      onError={() => {
                        if (!failedLocalPhotos[q.id] && remoteProof?.uri) {
                          setFailedLocalPhotos((prev) => ({ ...prev, [q.id]: true }))
                        }
                      }}
                    />
                    <Text style={s.auditPhotoHint}>Tap image to view full screen ↗</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          )
        })}

        {extraEvidence.length > 0 ? (
          <View style={s.section}>
            <Text style={[s.sectionTitle, { marginBottom: 10 }]}>Additional site photos</Text>
            <View style={s.extraPhotoGrid}>
              {extraEvidence.map((item) => {
                const src = buildImageSource(item.uri, token)
                const sub = item.capturedAt ? `Captured ${shortDate(item.capturedAt)} · ${shortTime(item.capturedAt)}` : undefined
                return (
                  <Pressable
                    key={item.id}
                    style={s.extraPhotoCard}
                    onPress={() => setPreview({ source: src, title: `${effectiveDraft.site.site_id} · Site Photo`, subtitle: sub })}
                  >
                    <Image source={src} style={s.extraPhotoImg} resizeMode="cover" />
                    <Text style={s.zoomTag}>🔍 Full screen</Text>
                  </Pressable>
                )
              })}
            </View>
          </View>
        ) : null}

        {effectiveDraft.incidentNotes ? (
          <View style={s.reviewIncidentCard}>
            <Text style={[s.formLabel, { color: C.red }]}>INCIDENT NOTES</Text>
            <Text style={s.reviewIncidentText}>{effectiveDraft.incidentNotes}</Text>
          </View>
        ) : null}
        <View style={{ height: 24 }} />
      </ScrollView>
      <ImagePreviewModal preview={preview} onClose={() => setPreview(null)} />
    </SafeAreaView>
  )
}

function AnswerChoice({
  label, selected, tone, onPress,
}: {
  label: string
  selected: boolean
  tone: 'green' | 'red' | 'gray'
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        s.answerChoice,
        selected && tone === 'green' && s.choiceGreen,
        selected && tone === 'red' && s.choiceRed,
        selected && tone === 'gray' && s.choiceGray,
      ]}
    >
      <Text
        style={[
          s.answerChoiceText,
          selected && tone === 'green' && { color: C.green },
          selected && tone === 'red' && { color: C.red },
          selected && tone === 'gray' && { color: '#394a5e' },
        ]}
      >
        {selected ? '● ' : '○ '}{label}
      </Text>
    </Pressable>
  )
}

function CameraScreen({
  siteId, question, onCancel, onCapture, busy,
}: {
  siteId: string
  question: AuditQuestion
  onCancel: () => void
  onCapture: (uri: string, meta?: { watermarked?: boolean; stampedAt?: string }) => void
  busy: string
}) {
  const insets = useSafeAreaInsets()
  const topSafe = Math.max(insets.top, StatusBar.currentHeight || 0)
  const bottomSafe = insets.bottom
  const [permission, requestPermission] = useCameraPermissions()
  const [facing, setFacing] = useState<'back' | 'front'>(
    question.question_text.toLowerCase().includes('selfie') ? 'front' : 'back',
  )
  const [flash, setFlash] = useState(false)
  const [liveClock, setLiveClock] = useState(() => formatWatermarkTimestamp(new Date()))
  const [pendingStamp, setPendingStamp] = useState<{
    uri: string
    timestamp: string
    width: number
    height: number
  } | null>(null)
  const camera = useRef<CameraViewType>(null)
  const viewShotRef = useRef<ComponentRef<typeof ViewShot>>(null)
  const stampHandledRef = useRef(false)

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClock(formatWatermarkTimestamp(new Date()))
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Failsafe in case ViewShot does not fire within 3s so photo capture never hangs
  useEffect(() => {
    if (!pendingStamp) return
    stampHandledRef.current = false
    const fallbackTimer = setTimeout(() => {
      if (stampHandledRef.current) return
      stampHandledRef.current = true
      const raw = pendingStamp
      setPendingStamp(null)
      onCapture(raw.uri, { watermarked: false, stampedAt: raw.timestamp })
    }, 3000)
    return () => clearTimeout(fallbackTimer)
  }, [pendingStamp, onCapture])

  async function finalizeWatermark() {
    if (!pendingStamp || stampHandledRef.current) return
    stampHandledRef.current = true
    const current = pendingStamp
    try {
      await new Promise((resolve) => setTimeout(resolve, 120))
      const stampedUri = await viewShotRef.current?.capture?.()
      setPendingStamp(null)
      if (stampedUri) {
        onCapture(stampedUri, { watermarked: true, stampedAt: current.timestamp })
        return
      }
    } catch {
      // Fall back to server GD watermark if native ViewShot capture fails
    }
    setPendingStamp(null)
    onCapture(current.uri, { watermarked: false, stampedAt: current.timestamp })
  }

  async function capture() {
    if (pendingStamp) return
    try {
      const timestamp = formatWatermarkTimestamp(new Date())
      const photo = await camera.current?.takePictureAsync({ quality: 0.78, exif: false, shutterSound: true })
      if (!photo?.uri) return
      if (Platform.OS === 'web') {
        onCapture(photo.uri, { watermarked: false, stampedAt: timestamp })
        return
      }
      setPendingStamp({
        uri: photo.uri,
        timestamp,
        width: photo.width || 1080,
        height: photo.height || 1440,
      })
    } catch {
      Alert.alert('Camera unavailable', 'Try again or check that camera access is allowed.')
    }
  }

  if (!permission?.granted) {
    return (
      <SafeAreaView style={s.permissionPage} edges={['top', 'bottom', 'left', 'right']}>
        <Pressable onPress={onCancel} style={s.saveExitButton}>
          <Text style={s.saveExitText}>‹  Back to step</Text>
        </Pressable>
        <View style={s.permissionBox}>
          <Text style={s.permissionIcon}>▣</Text>
          <Text style={s.permissionTitle}>Camera access needed</Text>
          <Text style={s.permissionCopy}>
            Use your camera to add proof for “{question.question_text}”. Photos stay attached to this visit.
          </Text>
          <Button title="Allow camera access" onPress={requestPermission} />
        </View>
      </SafeAreaView>
    )
  }

  const windowW = Dimensions.get('window').width
  const frameW = Math.min(windowW - 24, 380)
  const aspect = pendingStamp ? Math.max(0.55, Math.min(1.8, pendingStamp.height / Math.max(1, pendingStamp.width))) : 1.333
  const frameH = Math.round(frameW * aspect)

  return (
    <SafeAreaView style={s.cameraPage} edges={['left', 'right']}>
      <CameraView ref={camera} style={StyleSheet.absoluteFill} facing={facing} enableTorch={flash} mode="picture" />
      <View style={[s.cameraTop, { top: topSafe + 10 }]}>
        <Pressable onPress={onCancel} style={s.cameraBack} disabled={!!pendingStamp}><Text style={s.cameraBackText}>×</Text></Pressable>
        <View style={s.cameraTitleWrap}>
          <Text style={s.cameraTitle}>{question.question_text}</Text>
          <Text style={s.cameraSubtitle}>FRAME THE CONDITION CLEARLY</Text>
        </View>
        <Pressable onPress={() => setFlash(!flash)} style={s.cameraTool} disabled={!!pendingStamp}>
          <Text style={s.cameraToolText}>{flash ? '⚡' : 'ϟ'}</Text>
        </Pressable>
      </View>

      <View style={[s.wmLiveTopLeft, { top: topSafe + 68 }]}>
        <Text style={s.wmGreenText} numberOfLines={1}>DATETIME :{liveClock}</Text>
        <Text style={s.wmGreenText} numberOfLines={1}>ATM ID: {siteId}</Text>
      </View>

      <View style={[s.cameraBottom, { bottom: bottomSafe + 16 }]}>
        <View style={s.cameraReminder}>
          <Text style={s.cameraReminderText}>DATETIME and ATM ID watermark stamp at top-left automatically.</Text>
        </View>
        <View style={s.cameraControls}>
          <Pressable onPress={() => setFacing(facing === 'back' ? 'front' : 'back')} style={s.cameraTool} disabled={!!pendingStamp}>
            <Text style={s.cameraToolText}>↻</Text>
          </Pressable>
          <Pressable style={s.shutterOuter} onPress={capture} disabled={!!busy || !!pendingStamp}>
            <View style={s.shutterInner} />
          </Pressable>
          <View style={s.cameraSpacer} />
        </View>
        <Text style={s.cameraProofTag}>
          {question.question_text.toLowerCase().includes('selfie') ? 'SELFIE VERIFICATION' : 'SITE EVIDENCE'}
        </Text>
      </View>

      {pendingStamp ? (
        <View style={s.wmStageBackdrop}>
          <ViewShot
            ref={viewShotRef}
            options={{ format: 'jpg', quality: 0.86, result: 'tmpfile' }}
            style={{ width: frameW, height: frameH, position: 'relative', overflow: 'hidden', backgroundColor: '#000' }}
          >
            <Image
              source={{ uri: pendingStamp.uri }}
              style={{ width: frameW, height: frameH }}
              resizeMode="cover"
              onLoadEnd={() => { void finalizeWatermark() }}
            />
            <View style={s.wmCornerOverlay}>
              <Text style={s.wmGreenText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>DATETIME :{pendingStamp.timestamp}</Text>
              <Text style={s.wmGreenText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>ATM ID: {siteId}</Text>
            </View>
          </ViewShot>
          <View style={s.wmBusyPill}>
            <ActivityIndicator size="small" color={C.white} />
            <Text style={s.wmBusyText}>Applying watermark & saving…</Text>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  )
}

function CalendarScreen({
  token, sites, assignments, drafts, questionsCount, busy, onStart, onOpenDraft, onOpenServerVisit,
}: {
  token: string | null
  sites: Site[]
  assignments: SiteAssignment[]
  drafts: VisitDraft[]
  questionsCount: number
  busy: string
  onStart: (site: Site) => void
  onOpenDraft: (id: string) => void
  onOpenServerVisit: (visitId: number) => void
}) {
  const { t } = useI18n()
  const todayKey = localDateKey()
  const [month, setMonth] = useState(() => todayKey.slice(0, 7))
  const [selectedSiteId, setSelectedSiteId] = useState<number | 'all'>('all')
  const [selectedDate, setSelectedDate] = useState(todayKey)
  const [calendarData, setCalendarData] = useState<CalendarData | null>(null)
  const [loading, setLoading] = useState(false)

  const fetchMonth = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const res = await loadCalendar(token, month, selectedSiteId === 'all' ? null : selectedSiteId)
      setCalendarData(res)
    } catch {
      // Fall back smoothly to local cached sites + drafts if offline
    } finally {
      setLoading(false)
    }
  }, [token, month, selectedSiteId])

  useEffect(() => {
    fetchMonth()
  }, [fetchMonth])

  const [yearNum, monthNum] = month.split('-').map(Number)
  const monthLabel = new Date(yearNum, monthNum - 1, 1).toLocaleDateString([], { month: 'long', year: 'numeric' })
  const firstWeekday = new Date(yearNum, monthNum - 1, 1).getDay()
  const daysInMonth = calendarData?.days_in_month || new Date(yearNum, monthNum, 0).getDate()

  const activeSites = useMemo(() => {
    if (calendarData?.sites?.length) {
      return calendarData.sites
    }
    return sites.map((s) => {
      const a = assignments.find((x) => x.site_id === s.id && x.activity_status === 'active')
      return {
        id: s.id,
        site_id: s.site_id,
        site_code: s.site_code,
        city: s.city,
        state: s.state,
        bank: s.bank,
        customer: s.customer,
        starts_on: a?.starts_on ?? null,
        ends_on: a?.ends_on ?? null,
      }
    })
  }, [calendarData, sites, assignments])

  const visibleSitesForScope = useMemo(
    () => (selectedSiteId === 'all' ? activeSites : activeSites.filter((s) => s.id === selectedSiteId)),
    [activeSites, selectedSiteId],
  )

  // Merge server visits + local drafts keyed by `date:siteDbId`
  const activityMap = useMemo(() => {
    const map = new Map<string, {
      status: 'done' | 'in_progress' | 'escalated'
      label: string
      score: string
      localId?: string
      visitId?: number
      visitCode?: string
    }>()

    for (const v of calendarData?.visits || []) {
      const key = `${v.visit_date}:${v.site_db_id}`
      const status = v.visit_status === 'in_progress'
        ? 'in_progress'
        : v.visit_status === 'escalated'
          ? 'escalated'
          : 'done'
      map.set(key, {
        status,
        label: v.visit_status === 'in_progress' ? 'In progress' : v.visit_status.toUpperCase(),
        score: `${v.answered}/${v.total_questions || questionsCount || v.answered}`,
        visitId: v.id,
        visitCode: v.visit_code,
      })
    }

    for (const d of drafts) {
      const dateStr = localDateKey(d.startedAt)
      if (!dateStr.startsWith(month)) continue
      const key = `${dateStr}:${d.site.id}`
      const ansCount = Object.keys(d.answers).length
      const tot = d.totalQuestions || questionsCount || ansCount
      const status = d.status === 'in_progress'
        ? 'in_progress'
        : d.reviewStatus === 'escalated'
          ? 'escalated'
          : 'done'
      const existing = map.get(key)
      map.set(key, {
        status,
        label: d.status === 'in_progress' ? 'In progress' : d.status === 'queued' ? 'Queued' : (d.reviewStatus || 'Submitted').toUpperCase(),
        score: existing?.score || `${ansCount}/${tot}`,
        localId: d.localId,
        visitId: d.serverVisitId || existing?.visitId,
        visitCode: d.visitCode || existing?.visitCode,
      })
    }
    return map
  }, [calendarData, drafts, month, questionsCount])

  function isSiteScheduledOn(siteRow: { starts_on?: string | null; ends_on?: string | null }, dateKey: string) {
    if (siteRow.starts_on && dateKey < siteRow.starts_on) return false
    if (siteRow.ends_on && dateKey > siteRow.ends_on) return false
    return true
  }

  const cells: (number | null)[] = []
  for (let i = 0; i < firstWeekday; i++) cells.push(null)
  for (let day = 1; day <= daysInMonth; day++) cells.push(day)

  const selectedDaySites = useMemo(() => {
    return visibleSitesForScope
      .filter((st) => isSiteScheduledOn(st, selectedDate) || activityMap.has(`${selectedDate}:${st.id}`))
      .map((st) => {
        const entry = activityMap.get(`${selectedDate}:${st.id}`)
        const fullSite = sites.find((s) => s.id === st.id)
        return { site: st, fullSite, entry }
      })
  }, [visibleSitesForScope, selectedDate, activityMap, sites])

  const selectedDoneCount = selectedDaySites.filter((x) => x.entry?.status === 'done').length

  return (
    <ScrollView
      contentContainerStyle={s.page}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={fetchMonth} tintColor={C.blue} />}
    >
      <ScreenHeader
        title="Audit calendar"
        subtitle="Track daily site visits across the month."
        right={
          <Pressable
            style={s.refreshChip}
            onPress={() => {
              setMonth(todayKey.slice(0, 7))
              setSelectedDate(todayKey)
            }}
          >
            <Text style={s.refreshChipText}>Today</Text>
          </Pressable>
        }
      />

      {/* Month Switcher */}
      <View style={s.calMonthBar}>
        <Pressable
          style={s.calArrowBtn}
          onPress={() => {
            const next = shiftMonthKey(month, -1)
            setMonth(next)
            setSelectedDate(`${next}-01`)
          }}
        >
          <Text style={s.calArrowText}>‹</Text>
        </Pressable>
        <Text style={s.calMonthLabel}>{monthLabel}</Text>
        <Pressable
          style={s.calArrowBtn}
          onPress={() => {
            const next = shiftMonthKey(month, 1)
            setMonth(next)
            setSelectedDate(`${next}-01`)
          }}
        >
          <Text style={s.calArrowText}>›</Text>
        </Pressable>
      </View>

      {/* Site Filter Pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
        <Pressable
          onPress={() => setSelectedSiteId('all')}
          style={[s.filterPill, selectedSiteId === 'all' && s.filterPillActive]}
        >
          <Text style={[s.filterPillText, selectedSiteId === 'all' && s.filterPillTextActive]}>
            All sites ({activeSites.length})
          </Text>
        </Pressable>
        {activeSites.map((st) => (
          <Pressable
            key={st.id}
            onPress={() => setSelectedSiteId(st.id)}
            style={[s.filterPill, selectedSiteId === st.id && s.filterPillActive]}
          >
            <Text style={[s.filterPillText, selectedSiteId === st.id && s.filterPillTextActive]}>
              {st.site_id}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Calendar Grid */}
      <View style={s.calCard}>
        <View style={s.calWeekRow}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <Text key={d} style={s.calWeekLabel}>{t(d)}</Text>
          ))}
        </View>
        <View style={s.calGrid}>
          {cells.map((day, idx) => {
            if (!day) return <View key={`empty-${idx}`} style={s.calCellEmpty} />
            const dateKey = `${month}-${String(day).padStart(2, '0')}`
            const isSelected = selectedDate === dateKey
            const isToday = dateKey === todayKey

            const scheduled = visibleSitesForScope.filter((st) => isSiteScheduledOn(st, dateKey))
            const doneCount = scheduled.filter((st) => activityMap.get(`${dateKey}:${st.id}`)?.status === 'done').length
            const inProgCount = scheduled.filter((st) => activityMap.get(`${dateKey}:${st.id}`)?.status === 'in_progress').length
            const escCount = scheduled.filter((st) => activityMap.get(`${dateKey}:${st.id}`)?.status === 'escalated').length

            const singleEntry = selectedSiteId !== 'all' ? activityMap.get(`${dateKey}:${selectedSiteId}`) : undefined
            const dotTone = selectedSiteId !== 'all'
              ? singleEntry?.status === 'done'
                ? 'green'
                : singleEntry?.status === 'escalated'
                  ? 'red'
                  : singleEntry?.status === 'in_progress'
                    ? 'amber'
                    : scheduled.length > 0 && dateKey <= todayKey
                      ? 'pending'
                      : 'none'
              : escCount > 0
                ? 'red'
                : scheduled.length > 0 && doneCount === scheduled.length
                  ? 'green'
                  : doneCount > 0 || inProgCount > 0
                    ? 'amber'
                    : scheduled.length > 0 && dateKey <= todayKey
                      ? 'pending'
                      : 'none'

            return (
              <Pressable
                key={dateKey}
                onPress={() => setSelectedDate(dateKey)}
                style={[
                  s.calCell,
                  isToday && s.calCellToday,
                  isSelected && s.calCellSelected,
                ]}
              >
                <Text style={[s.calDayNum, isSelected && { color: C.white }]}>{day}</Text>
                {selectedSiteId === 'all' && scheduled.length > 0 ? (
                  <Text
                    style={[
                      s.calCellMini,
                      dotTone === 'green' && { color: isSelected ? '#c6f6df' : C.green },
                      dotTone === 'amber' && { color: isSelected ? '#ffe7be' : C.amber },
                      dotTone === 'red' && { color: isSelected ? '#ffd5cf' : C.red },
                      dotTone === 'pending' && { color: isSelected ? '#dce6f5' : C.muted },
                      dotTone === 'none' && { color: isSelected ? '#dce6f5' : '#9aa6b4' },
                    ]}
                  >
                    {doneCount}/{scheduled.length}
                  </Text>
                ) : dotTone !== 'none' ? (
                  <View
                    style={[
                      s.calDot,
                      dotTone === 'green' && { backgroundColor: C.green },
                      dotTone === 'amber' && { backgroundColor: C.amber },
                      dotTone === 'red' && { backgroundColor: C.red },
                      dotTone === 'pending' && { backgroundColor: '#b7c2cf' },
                      isSelected && { borderColor: C.white, borderWidth: 1 },
                    ]}
                  />
                ) : <View style={{ height: 8 }} />}
              </Pressable>
            )
          })}
        </View>
        <View style={s.calLegend}>
          <View style={s.calLegendItem}><View style={[s.calDot, { backgroundColor: C.green }]} /><Text style={s.calLegendText}>{t('Done')}</Text></View>
          <View style={s.calLegendItem}><View style={[s.calDot, { backgroundColor: C.amber }]} /><Text style={s.calLegendText}>{t('Partial / Open')}</Text></View>
          <View style={s.calLegendItem}><View style={[s.calDot, { backgroundColor: C.red }]} /><Text style={s.calLegendText}>{t('Escalated')}</Text></View>
          <View style={s.calLegendItem}><View style={[s.calDot, { backgroundColor: '#b7c2cf' }]} /><Text style={s.calLegendText}>{t('Pending')}</Text></View>
        </View>
      </View>

      {/* Selected Day Activity */}
      <View style={s.section}>
        <View style={s.sectionHeader}>
          <View>
            <Text style={s.sectionTitle}>{shortDate(selectedDate)}</Text>
            <Text style={s.sectionSub}>
              {selectedDoneCount} of {selectedDaySites.length} site{selectedDaySites.length === 1 ? '' : 's'} completed
            </Text>
          </View>
          {selectedDate === todayKey ? <Pill label="TODAY" tone="blue" /> : null}
        </View>

        {selectedDaySites.length === 0 ? (
          <View style={s.emptyCard}>
            <Text style={s.emptyTitle}>No scheduled sites on this day</Text>
            <Text style={s.emptyCopy}>Assigned sites for this date will show here.</Text>
          </View>
        ) : (
          selectedDaySites.map(({ site, fullSite, entry }) => {
            const tone = entry?.status === 'done'
              ? 'green'
              : entry?.status === 'escalated'
                ? 'red'
                : entry?.status === 'in_progress'
                  ? 'amber'
                  : 'gray'
            return (
              <View key={site.id} style={s.calDayItem}>
                <View style={{ flex: 1 }}>
                  <View style={s.siteTitleRow}>
                    <Text style={s.siteId}>{site.site_id}</Text>
                    <Pill label={entry ? entry.label : 'PENDING'} tone={tone} />
                  </View>
                  <Text style={s.siteMeta}>
                    {site.bank} · {site.city}
                    {entry?.score ? ` · ${entry.score} checks` : ''}
                  </Text>
                </View>
                {entry?.localId ? (
                  <Button
                    title={entry.status === 'in_progress' ? 'Resume' : 'View'}
                    mode={entry.status === 'in_progress' ? 'primary' : 'secondary'}
                    compact
                    onPress={() => onOpenDraft(entry.localId!)}
                  />
                ) : entry?.visitId ? (
                  <Button
                    title="View"
                    mode="secondary"
                    compact
                    onPress={() => onOpenServerVisit(entry.visitId!)}
                  />
                ) : !entry && selectedDate === todayKey && fullSite ? (
                  <Button
                    title="Start"
                    mode="primary"
                    compact
                    disabled={!!busy}
                    onPress={() => onStart(fullSite)}
                  />
                ) : null}
              </View>
            )
          })
        )}
      </View>
    </ScrollView>
  )
}

function HistoryScreen({
  drafts, serverVisits, sites, fallbackQuestionCount, onOpen, onOpenServerVisit,
}: {
  drafts: VisitDraft[]
  serverVisits: ServerVisitSummary[]
  sites: Site[]
  fallbackQuestionCount: number
  onOpen: (id: string) => void
  onOpenServerVisit: (visitId: number) => void
}) {
  const sorted = useMemo(() => [...drafts].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [drafts])
  const serverOnlyVisits = useMemo(() => {
    const localIds = new Set(drafts.map((d) => d.serverVisitId).filter(Boolean))
    const localCodes = new Set(drafts.map((d) => d.visitCode).filter(Boolean))
    return serverVisits.filter((sv) => !localIds.has(sv.id) && !localCodes.has(sv.visit_code))
  }, [drafts, serverVisits])
  const totalShown = sorted.length + serverOnlyVisits.length

  return (
    <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
      <ScreenHeader title="Visit history" subtitle="Your recent submissions and saved drafts." />
      <View style={s.historySummary}>
        <View style={{ alignItems: 'center' }}>
          <Text style={s.historyCount}>{totalShown.toString().padStart(2, '0')}</Text>
          <Text style={s.summaryLabel}>AUDITED VISITS</Text>
        </View>
        <View style={s.historyDivider} />
        <View style={{ alignItems: 'center' }}>
          <Text style={[s.historyCount, { color: '#f4c063' }]}>
            {drafts.filter((d) => d.status === 'queued').length.toString().padStart(2, '0')}
          </Text>
          <Text style={s.summaryLabel}>WAITING TO SYNC</Text>
        </View>
      </View>

      {totalShown === 0 ? (
        <View style={s.emptyCard}>
          <Text style={s.emptyIcon}>◷</Text>
          <Text style={s.emptyTitle}>No site visits yet</Text>
          <Text style={s.emptyCopy}>Start an assigned site visit and your audit history will show here.</Text>
        </View>
      ) : (
        <>
          {sorted.map((draft) => {
            const count = Object.keys(draft.answers).length
            const totalQ = draft.totalQuestions || fallbackQuestionCount || count
            const label = draft.reviewStatus
              ? draft.reviewStatus.toUpperCase()
              : draft.status === 'synced'
                ? 'SUBMITTED'
                : draft.status === 'queued'
                  ? 'QUEUED'
                  : 'IN PROGRESS'
            const tone = draft.reviewStatus === 'approved'
              ? 'green'
              : draft.reviewStatus === 'escalated'
                ? 'red'
                : draft.status === 'synced'
                  ? 'green'
                  : draft.status === 'queued'
                    ? 'amber'
                    : 'blue'
            return (
              <Pressable key={draft.localId} onPress={() => onOpen(draft.localId)} style={s.historyCard}>
                <View style={s.historyCardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.siteId}>{draft.site.site_id}</Text>
                    <Text style={s.siteMeta}>{draft.site.bank} · {draft.site.city}</Text>
                  </View>
                  <Pill label={label} tone={tone} />
                </View>
                <View style={s.historyCardBottom}>
                  <Text style={s.historyMeta}>{shortDate(draft.startedAt)} · {shortTime(draft.startedAt)}</Text>
                  <Text style={s.historyMeta}>{count} / {totalQ} checks</Text>
                  <Text style={s.chevron}>→</Text>
                </View>
                {draft.syncError ? (
                  <Text style={[s.inlineErrorText, { marginTop: 8, fontSize: 13 }]}>⚠ {draft.syncError}</Text>
                ) : null}
              </Pressable>
            )
          })}

          {serverOnlyVisits.map((sv) => {
            const site = sites.find((st) => st.site_id === sv.site_id)
            const tone = sv.visit_status === 'approved'
              ? 'green'
              : sv.visit_status === 'escalated'
                ? 'red'
                : sv.visit_status === 'submitted'
                  ? 'green'
                  : 'blue'
            return (
              <Pressable key={`srv-${sv.id}`} onPress={() => onOpenServerVisit(sv.id)} style={s.historyCard}>
                <View style={s.historyCardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.siteId}>{sv.site_id}</Text>
                    <Text style={s.siteMeta}>
                      {site ? `${site.bank} · ${site.city}` : sv.visit_code}
                    </Text>
                  </View>
                  <Pill label={sv.visit_status.replace('_', ' ').toUpperCase()} tone={tone} />
                </View>
                <View style={s.historyCardBottom}>
                  <Text style={s.historyMeta}>{shortDate(sv.check_in_at)} · {shortTime(sv.check_in_at)}</Text>
                  <Text style={s.historyMeta}>{sv.visit_code}</Text>
                  <Text style={s.chevron}>→</Text>
                </View>
              </Pressable>
            )
          })}
        </>
      )}
    </ScrollView>
  )
}

function AlertsScreen({
  notifications, permissionState, onEnablePermission, onMarkAllRead, onClear, onSelectNotification,
}: {
  notifications: AppNotification[]
  permissionState: 'granted' | 'denied' | 'undetermined'
  onEnablePermission: () => void
  onMarkAllRead: () => void
  onClear: () => void
  onSelectNotification: (item: AppNotification) => void
}) {
  return (
    <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
      <ScreenHeader
        title="Notifications"
        subtitle="Site assignments, audit review updates, and sync alerts."
        right={
          notifications.length > 0 ? (
            <Pressable style={s.refreshChip} onPress={onMarkAllRead}>
              <Text style={s.refreshChipText}>Mark all read</Text>
            </Pressable>
          ) : null
        }
      />

      {permissionState !== 'granted' ? (
        <View style={s.permissionBanner}>
          <View style={{ flex: 1 }}>
            <Text style={s.permissionBannerTitle}>Turn on mobile notifications</Text>
            <Text style={s.permissionBannerCopy}>
              Get instant phone alerts when new sites are assigned or audits are reviewed.
            </Text>
          </View>
          <Button title="Enable" compact onPress={onEnablePermission} />
        </View>
      ) : null}

      {notifications.length === 0 ? (
        <View style={s.emptyCard}>
          <Text style={s.emptyIcon}>🔔</Text>
          <Text style={s.emptyTitle}>No notifications yet</Text>
          <Text style={s.emptyCopy}>
            Alerts for newly assigned sites, audit approvals, sync completions, and draft reminders appear here.
          </Text>
        </View>
      ) : (
        <>
          {notifications.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => onSelectNotification(item)}
              style={[s.alertCard, !item.read && s.alertCardUnread]}
            >
              <View style={s.alertHeader}>
                <Pill
                  label={item.type.toUpperCase()}
                  tone={item.type === 'assignment' ? 'blue' : item.type === 'audit' ? 'green' : item.type === 'sync' ? 'amber' : 'gray'}
                />
                <Text style={s.alertTime}>{shortDate(item.createdAt)} · {shortTime(item.createdAt)}</Text>
              </View>
              <Text style={s.alertTitle}>{item.title}</Text>
              <Text style={s.alertBody}>{item.body}</Text>
            </Pressable>
          ))}
          <View style={{ marginTop: 8 }}>
            <Button title="Clear all notifications" mode="text" onPress={onClear} />
          </View>
        </>
      )}
    </ScrollView>
  )
}

function ProfileScreen({
  user, apiBase, notifPermission, dailyReminder,
  onEnableNotifications, onToggleDailyReminder, onTestNotification, onSignOut, onSync,
}: {
  user: FieldUser
  apiBase: string
  notifPermission: 'granted' | 'denied' | 'undetermined'
  dailyReminder: boolean
  onEnableNotifications: () => void
  onToggleDailyReminder: (value: boolean) => void
  onTestNotification: () => void
  onSignOut: () => void
  onSync: () => void
}) {
  const { t } = useI18n()
  return (
    <ScrollView contentContainerStyle={s.page} showsVerticalScrollIndicator={false}>
      <ScreenHeader title="Field profile" subtitle="Account settings and offline audit sync" />
      <View style={s.profileCard}>
        <View style={s.profileAvatar}>
          <Text style={s.profileAvatarText}>{getInitials(user.full_name)}</Text>
        </View>
        <Text style={s.profileName}>{user.full_name}</Text>
        <Text style={s.profileEmail}>{user.email}</Text>
        <Pill label={user.role.toUpperCase()} tone="blue" />
      </View>

      <LanguageSwitcher variant="card" />

      <View style={s.settingCard}>
        <SettingRow label="Field role" value={user.role} />
        <SettingRow label="Assigned region" value={user.region || 'All assigned regions'} />
        <SettingRow label="Connection" value={apiBase ? 'API configured' : 'Missing URL'} tone={apiBase ? 'green' : 'amber'} />
        <SettingRow label="GPS" value="Visit check-in & out" tone="green" />
        <SettingRow label={t('Photo evidence')} value={t('Camera capture only')} tone="blue" />
      </View>

      <View style={s.settingCard}>
        <View style={s.settingRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.settingLabel}>{t('Push notifications')}</Text>
            <Text style={s.settingSub}>
              {notifPermission === 'granted' ? 'Enabled on this device' : 'Permission not granted'}
            </Text>
          </View>
          {notifPermission === 'granted' ? (
            <Pill label="ENABLED" tone="green" />
          ) : (
            <Button title="Allow" compact onPress={onEnableNotifications} />
          )}
        </View>
        <View style={[s.settingRow, { borderBottomWidth: 0 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.settingLabel}>{t('Daily 9 AM reminder')}</Text>
            <Text style={s.settingSub}>Reminds you to check assigned sites</Text>
          </View>
          <Switch value={dailyReminder} onValueChange={onToggleDailyReminder} trackColor={{ true: C.blue }} />
        </View>
      </View>

      <View style={s.privacyNote}>
        <Text style={s.privacyIcon}>◇</Text>
        <Text style={s.privacyCopy}>
          Location is captured only at visit check-in and check-out. The app does not track your route in the background.
        </Text>
      </View>

      <Button title="Send test alert" mode="secondary" onPress={onTestNotification} icon="🔔" />
      <Button title="Sync queued visits now" mode="secondary" onPress={onSync} icon="↻" />
      <Button title="Sign out" mode="text" onPress={onSignOut} />
      <Text style={s.profileVersion}>SARMAUDIT FIELD · 0.1.0</Text>
    </ScrollView>
  )
}

function SettingRow({ label, value, tone }: { label: string; value: string; tone?: 'amber' | 'green' | 'blue' }) {
  const { t } = useI18n()
  return (
    <View style={s.settingRow}>
      <Text style={s.settingLabel}>{t(label)}</Text>
      {tone ? <Pill label={value.toUpperCase()} tone={tone} /> : <Text style={s.settingValue}>{value}</Text>}
    </View>
  )
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  loading: { flex: 1, backgroundColor: C.bg, justifyContent: 'center', alignItems: 'center', gap: 14 },
  mutedLarge: { color: C.muted, fontSize: 16, fontWeight: '600' },

  topbar: {
    height: 64, paddingHorizontal: 18, backgroundColor: C.white, borderBottomWidth: 1,
    borderBottomColor: C.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  brandLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMarkImg: { width: 38, height: 38, borderRadius: 10 },
  brandMark: { width: 38, height: 38, borderRadius: 10, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center' },
  brandLetter: { fontSize: 22, fontWeight: '900', color: C.white },
  brandName: { fontSize: 16, fontWeight: '900', letterSpacing: 1, color: C.navy },
  brandSub: { fontSize: 11, fontWeight: '700', letterSpacing: 1.2, color: '#6b7a8c', marginTop: 1 },
  topbarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bellButton: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#f1f5fa',
    alignItems: 'center', justifyContent: 'center', position: 'relative',
  },
  bellIcon: { fontSize: 18 },
  bellBadge: {
    position: 'absolute', right: -2, top: -2, minWidth: 18, height: 18, borderRadius: 9,
    backgroundColor: C.red, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
  },
  bellBadgeText: { fontSize: 11, color: C.white, fontWeight: '800' },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#f8e7d9', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, color: '#8f623f', fontWeight: '800' },

  banner: {
    marginHorizontal: 16, marginTop: 12, backgroundColor: '#eaf2fe', borderColor: '#cde0fa', borderWidth: 1,
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  bannerDot: { color: C.blue, fontSize: 12 },
  bannerText: { flex: 1, fontSize: 14, color: '#3b5678', lineHeight: 20 },
  bannerClose: { color: '#667b94', fontSize: 22, paddingHorizontal: 4 },

  page: { padding: 18, paddingBottom: 32 },
  screenHeader: { marginBottom: 18, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, color: C.ink },
  screenSubtitle: { fontSize: 14, color: C.muted, marginTop: 4, lineHeight: 20 },

  greeting: { paddingTop: 4, paddingBottom: 18 },
  greetingDate: { fontSize: 12, fontWeight: '800', letterSpacing: 0.9, color: '#68778a' },
  greetingTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, color: C.ink, marginTop: 8 },
  greetingCopy: { fontSize: 15, color: C.muted, marginTop: 6, lineHeight: 21 },

  summaryCard: {
    backgroundColor: C.navy, borderRadius: 14, padding: 18, marginBottom: 14,
    shadowColor: '#1c3857', shadowOpacity: 0.14, shadowRadius: 10, elevation: 3,
  },
  summaryHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardEyebrow: { fontSize: 12, fontWeight: '800', letterSpacing: 1.1, color: '#b4c9e3' },
  summaryTitle: { fontSize: 18, fontWeight: '700', color: C.white, marginTop: 4 },
  shiftIcon: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' },
  shiftIconText: { color: '#cfe2fa', fontSize: 22 },
  summaryStats: { marginTop: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryValue: { fontSize: 28, fontWeight: '800', color: C.white, letterSpacing: -0.5 },
  summaryLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: '#b7c8dd', marginTop: 4 },
  statDivider: { width: 1, height: 36, backgroundColor: '#ffffff2a' },
  summaryProgress: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  progressTrack: { height: 7, borderRadius: 4, backgroundColor: '#ffffff28', flex: 1, overflow: 'hidden' },
  progressFill: { height: 7, borderRadius: 4, backgroundColor: '#74c7a6' },
  progressCaption: { fontSize: 13, color: '#d7e3f0', fontWeight: '600' },

  syncCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14,
    backgroundColor: '#fff6e9', borderColor: '#f1dfc2', borderWidth: 1, borderRadius: 12, marginBottom: 14,
  },
  syncIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: '#ffe7c4', alignItems: 'center', justifyContent: 'center' },
  syncTitle: { fontSize: 15, fontWeight: '700', color: '#795426' },
  syncCopy: { fontSize: 13, color: '#8c724f', marginTop: 2 },
  syncAction: { fontSize: 14, color: C.amber, fontWeight: '800' },

  section: { marginTop: 8, marginBottom: 12 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 10 },
  sectionHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 19, fontWeight: '800', color: C.ink },
  sectionSub: { fontSize: 14, color: C.muted, marginTop: 3 },
  routeLabel: {
    fontSize: 12, fontWeight: '800', letterSpacing: 0.6, color: '#516276',
    backgroundColor: '#e5ebf2', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6,
  },
  refreshChip: {
    backgroundColor: C.blueSoft, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8,
  },
  refreshChipText: { fontSize: 13, fontWeight: '700', color: C.blue },

  filterRow: { flexDirection: 'row', gap: 8, paddingBottom: 12 },
  filterPill: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: C.white,
    borderWidth: 1, borderColor: C.border,
  },
  filterPillActive: { backgroundColor: C.blue, borderColor: C.blue },
  filterPillText: { fontSize: 14, fontWeight: '700', color: '#4d5d70' },
  filterPillTextActive: { color: C.white },

  resumeCard: {
    backgroundColor: C.white, borderRadius: 12, borderWidth: 1, borderColor: '#e7d7bf',
    padding: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  resumeIcon: { width: 38, height: 38, borderRadius: 10, backgroundColor: C.amberSoft, alignItems: 'center', justifyContent: 'center' },

  siteCard: {
    backgroundColor: C.white, borderRadius: 13, borderWidth: 1, borderColor: C.border,
    padding: 16, marginBottom: 12,
  },
  siteCardComplete: { opacity: 0.85 },
  siteCardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  siteIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: C.blueSoft, alignItems: 'center', justifyContent: 'center' },
  siteIconComplete: { backgroundColor: C.greenSoft },
  siteIconText: { fontSize: 20, fontWeight: '800', color: C.blue },
  siteTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  siteId: { fontSize: 17, fontWeight: '800', color: C.ink },
  siteMeta: { fontSize: 14, color: C.muted, marginTop: 4, lineHeight: 20 },
  siteLocation: { fontSize: 14, color: '#435368', fontWeight: '600', marginTop: 2 },
  addressLine: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 12, paddingLeft: 2 },
  addressIcon: { fontSize: 15, color: '#6b7d91', marginTop: 2 },
  addressText: { fontSize: 14, color: '#4d5d70', flex: 1, lineHeight: 20 },
  assignmentLine: {
    marginTop: 10, backgroundColor: '#f5f8fc', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7,
  },
  assignmentText: { fontSize: 13, color: '#48607d', fontWeight: '600' },
  siteCardFoot: {
    marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderColor: '#edf1f5',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
  },
  codeLabel: { fontSize: 11, color: '#6f7e90', fontWeight: '700', letterSpacing: 0.7 },
  codeValue: { fontSize: 15, fontWeight: '700', color: '#394a5f', marginTop: 2 },
  chevron: { fontSize: 20, color: '#6b7b8e', fontWeight: '700' },

  pill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, alignSelf: 'flex-start' },
  pillBlue: { backgroundColor: C.blueSoft },
  pillGreen: { backgroundColor: C.greenSoft },
  pillAmber: { backgroundColor: C.amberSoft },
  pillRed: { backgroundColor: C.redSoft },
  pillGray: { backgroundColor: '#e9eef3' },
  pillText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4, color: '#2b5ea8' },

  button: {
    minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 12, marginVertical: 5,
  },
  buttonCompact: { minHeight: 40, paddingHorizontal: 11, marginVertical: 0 },
  buttonPrimary: { backgroundColor: C.blue },
  buttonSecondary: { backgroundColor: C.white, borderColor: '#cfd8e3', borderWidth: 1 },
  buttonText: { backgroundColor: 'transparent' },
  buttonDanger: { backgroundColor: C.redSoft },
  buttonDisabled: { opacity: 0.48 },
  buttonLabel: { fontSize: 15, fontWeight: '700', color: '#33465d' },
  buttonLabelPrimary: { color: C.white },
  buttonLabelDanger: { color: C.red },
  buttonLabelText: { color: C.red },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },

  locationHint: { marginTop: 4, flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 4 },
  locationHintIcon: { fontSize: 16, color: C.blue },
  locationHintText: { fontSize: 13, color: C.muted, flex: 1, lineHeight: 19 },

  bottomNav: {
    height: 68, backgroundColor: C.white, borderTopWidth: 1, borderColor: C.border,
    flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center',
    paddingBottom: Platform.OS === 'ios' ? 4 : 0,
  },
  navButton: { flex: 1, minWidth: 56, alignItems: 'center', justifyContent: 'center', gap: 3, position: 'relative', paddingVertical: 6 },
  navIcon: { fontSize: 22, color: '#7c8a9b' },
  navActive: { color: C.blue },
  navLabel: { fontSize: 12, color: '#6b7a8c', fontWeight: '600' },
  navLabelActive: { color: C.blue, fontWeight: '800' },
  navBadge: {
    position: 'absolute', right: 8, top: 2, minWidth: 18, height: 18, borderRadius: 9,
    backgroundColor: C.amber, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
  },
  navBadgeText: { fontSize: 11, color: C.white, fontWeight: '800' },

  /* Wizard & Visit Screen */
  visitTop: {
    minHeight: 62, backgroundColor: C.white, borderBottomColor: C.border, borderBottomWidth: 1,
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8,
  },
  saveExitButton: {
    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 9, backgroundColor: '#eef2f7',
  },
  saveExitText: { fontSize: 14, fontWeight: '700', color: '#2b3f57' },
  visitTopTitle: { fontSize: 18, fontWeight: '800', color: C.ink },
  visitTopSub: { fontSize: 13, color: C.muted, marginTop: 2 },

  wizardStripWrap: { backgroundColor: C.white, borderBottomWidth: 1, borderBottomColor: C.border },
  wizardStrip: { paddingHorizontal: 14, paddingVertical: 10, gap: 8, alignItems: 'center' },
  stepChip: {
    minWidth: 42, height: 36, paddingHorizontal: 10, borderRadius: 18,
    backgroundColor: '#f1f4f8', borderWidth: 1, borderColor: '#dce3ec',
    alignItems: 'center', justifyContent: 'center',
  },
  stepChipDone: { backgroundColor: C.greenSoft, borderColor: '#b7e0cc' },
  stepChipActive: { backgroundColor: C.blue, borderColor: C.blue },
  stepChipReview: { paddingHorizontal: 14 },
  stepChipText: { fontSize: 14, fontWeight: '800', color: '#4c5d72' },
  wizardProgressBar: { height: 4, backgroundColor: '#e6ebf1', width: '100%' },
  wizardProgressFill: { height: 4, backgroundColor: C.blue },

  visitPage: { padding: 16, paddingBottom: 32 },
  miniSiteStrip: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 10, marginBottom: 12, gap: 10,
  },
  miniSiteText: { flex: 1, fontSize: 14, fontWeight: '700', color: C.ink },
  miniGpsText: { fontSize: 13, fontWeight: '700', color: C.green },

  wizardCard: {
    backgroundColor: C.white, borderRadius: 14, borderWidth: 1, borderColor: C.border,
    padding: 18, marginBottom: 14,
  },
  wizardCardMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  wizardStepCounter: { fontSize: 13, fontWeight: '700', color: C.muted },
  wizardQuestionText: { fontSize: 19, fontWeight: '800', color: C.ink, marginTop: 6, lineHeight: 27 },
  wizardChoicesWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
  wizardTextInput: {
    minHeight: 48, borderColor: '#cfd8e3', backgroundColor: '#fafbfd',
  },

  answerChoice: {
    minHeight: 46, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1.5, borderColor: '#d7dfe8',
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.white,
  },
  choiceGreen: { backgroundColor: C.greenSoft, borderColor: '#76c4a4' },
  choiceRed: { backgroundColor: C.redSoft, borderColor: '#e09a92' },
  choiceGray: { backgroundColor: '#eef2f6', borderColor: '#9fb0c4' },
  answerChoiceText: { fontSize: 15, color: '#46576c', fontWeight: '700' },

  photoSection: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: '#edf1f5' },
  takePhotoBox: {
    borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#9dbde8', borderRadius: 12,
    backgroundColor: '#f5f9ff', padding: 18, alignItems: 'center', gap: 4,
  },
  takePhotoIcon: { fontSize: 28, color: C.blue },
  takePhotoTitle: { fontSize: 16, fontWeight: '800', color: C.blue, marginTop: 4 },
  takePhotoSub: { fontSize: 13, color: C.muted },
  proofCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.greenSoft,
    borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#bce2cf',
  },
  proofThumb: { width: 72, height: 72, borderRadius: 8, backgroundColor: '#dbe4ee' },
  zoomTag: { fontSize: 11, fontWeight: '700', color: C.blue, textAlign: 'center', marginTop: 4 },
  auditPhotoPressable: {
    marginTop: 10, borderRadius: 10, overflow: 'hidden', borderWidth: 1,
    borderColor: '#d0dae6', backgroundColor: '#f5f8fc', alignSelf: 'flex-start',
  },
  auditPhotoThumb: { width: 200, height: 140, backgroundColor: '#dbe4ee' },
  auditPhotoHint: {
    fontSize: 12, fontWeight: '700', color: C.blue, paddingHorizontal: 10, paddingVertical: 6,
    backgroundColor: '#eef4ff', textAlign: 'center',
  },
  extraPhotoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  extraPhotoCard: {
    width: '47%', borderRadius: 10, overflow: 'hidden', borderWidth: 1,
    borderColor: C.border, backgroundColor: C.white, paddingBottom: 6,
  },
  extraPhotoImg: { width: '100%', height: 130, backgroundColor: '#dbe4ee' },

  /* Full-screen Image Preview Modal */
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(8, 17, 30, 0.96)' },
  previewTopBar: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  previewTitle: { fontSize: 16, fontWeight: '800', color: C.white },
  previewSub: { fontSize: 12, color: '#bdd0e6', marginTop: 3 },
  previewCloseBtn: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  previewCloseText: { fontSize: 14, fontWeight: '800', color: C.white },
  previewImageStage: { flex: 1, padding: 12, alignItems: 'center', justifyContent: 'center' },
  previewFullImage: { width: '100%', height: '100%' },
  previewHint: { textAlign: 'center', fontSize: 12, color: '#9ab0ca', paddingBottom: 14 },
  proofTitle: { fontSize: 15, fontWeight: '800', color: C.green },
  proofSub: { fontSize: 13, color: '#3b6a57', marginTop: 3 },
  retakeChip: {
    alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 8, backgroundColor: C.white, borderWidth: 1, borderColor: '#c3d8cd',
  },
  retakeChipText: { fontSize: 13, fontWeight: '700', color: C.blue },

  incidentInputWrap: { marginTop: 18 },
  noteWrap: { marginTop: 18 },
  formLabel: { fontSize: 12, fontWeight: '800', color: '#58687b', letterSpacing: 0.7, marginBottom: 6 },
  incidentInput: {
    minHeight: 92, borderWidth: 1.5, borderColor: '#e09a92', backgroundColor: '#fffbfa',
  },
  noteInput: {
    minHeight: 76, borderColor: '#d5dde7', backgroundColor: '#fafbfd',
  },

  inlineError: {
    marginTop: 14, backgroundColor: C.redSoft, borderRadius: 8, padding: 12,
    borderWidth: 1, borderColor: '#f0c5bf',
  },
  inlineErrorText: { fontSize: 14, color: C.red, fontWeight: '700', lineHeight: 20 },
  saveMetaRow: {
    marginTop: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#edf1f5',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
  },
  saveMetaText: { fontSize: 13, color: C.green, fontWeight: '700' },
  syncMetaBadge: { fontSize: 12, fontWeight: '800', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  syncMetaSynced: { backgroundColor: C.blueSoft, color: C.blue },
  syncMetaOffline: { backgroundColor: C.amberSoft, color: C.amber },

  wizardActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },

  visitSiteCard: { backgroundColor: C.white, borderRadius: 13, borderWidth: 1, borderColor: C.border, padding: 16, marginBottom: 16 },
  visitSiteHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  visitSiteSymbol: { width: 38, height: 38, borderRadius: 10, backgroundColor: C.blueSoft, alignItems: 'center', justifyContent: 'center' },
  visitSiteId: { fontSize: 17, fontWeight: '800', color: C.ink },
  visitAddress: { fontSize: 14, color: '#4d5d70', marginTop: 10, lineHeight: 20 },
  gpsRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 10,
    borderTopWidth: 1, borderColor: '#eef1f4', flexWrap: 'wrap',
  },
  gpsDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#36ad80' },
  gpsLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4, color: '#2b7a5e' },
  gpsValue: { fontSize: 13, color: C.muted, marginLeft: 'auto', fontWeight: '600' },

  checklistIntro: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  reviewRow: {
    backgroundColor: C.white, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    padding: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'flex-start', gap: 12,
  },
  reviewNum: {
    width: 30, height: 30, borderRadius: 8, backgroundColor: '#ecf1f7',
    alignItems: 'center', justifyContent: 'center',
  },
  reviewNumText: { fontSize: 13, fontWeight: '800', color: '#4c5f76' },
  reviewQuestion: { fontSize: 15, fontWeight: '700', color: C.ink, lineHeight: 21 },
  reviewMetaLine: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, flexWrap: 'wrap' },
  reviewPhotoOk: { fontSize: 13, color: C.green, fontWeight: '700' },
  reviewPhotoMissing: { fontSize: 13, color: C.red, fontWeight: '700' },
  reviewNote: { fontSize: 13, color: C.muted, marginTop: 6, lineHeight: 18 },
  editLink: { fontSize: 14, fontWeight: '800', color: C.blue, paddingVertical: 4 },

  reviewIncidentCard: {
    backgroundColor: '#fff7f5', borderWidth: 1, borderColor: '#f1cbc4',
    borderRadius: 12, padding: 14, marginBottom: 14,
  },
  reviewIncidentText: { fontSize: 14, color: C.ink, lineHeight: 20 },
  visitGpsFooter: { marginTop: 4, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  gpsFooterText: { fontSize: 13, color: C.muted },
  submitFootnote: { fontSize: 13, lineHeight: 19, color: C.muted, textAlign: 'center', marginTop: 10 },

  /* Camera */
  cameraPage: { flex: 1, backgroundColor: '#101820' },
  cameraTop: { position: 'absolute', top: Platform.OS === 'ios' ? 48 : 24, left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  cameraBack: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#12243ddd', alignItems: 'center', justifyContent: 'center' },
  cameraBackText: { fontSize: 26, color: C.white, lineHeight: 30 },
  cameraTitleWrap: { flex: 1 },
  cameraTitle: { fontSize: 16, color: C.white, fontWeight: '800' },
  cameraSubtitle: { fontSize: 12, color: '#d0dae5', letterSpacing: 0.7, marginTop: 3 },
  cameraTool: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#12243ddd', alignItems: 'center', justifyContent: 'center' },
  cameraToolText: { fontSize: 20, color: C.white },
  cameraBottom: { position: 'absolute', bottom: Platform.OS === 'ios' ? 28 : 22, left: 16, right: 16, alignItems: 'center' },
  cameraReminder: { backgroundColor: '#10233dcc', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, marginBottom: 16 },
  cameraReminderText: { fontSize: 13, color: '#e9eff5', textAlign: 'center' },
  cameraControls: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' },
  shutterOuter: { width: 74, height: 74, borderRadius: 37, borderWidth: 3, borderColor: C.white, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: C.white },
  cameraSpacer: { width: 42 },
  cameraProofTag: { fontSize: 12, fontWeight: '800', letterSpacing: 1, color: C.white, marginTop: 12 },
  wmLiveTopLeft: {
    position: 'absolute', left: 16, right: 16, alignItems: 'flex-start',
  },
  wmCornerOverlay: {
    position: 'absolute', left: 10, top: 10, right: 10,
  },
  wmGreenText: {
    fontSize: 18, fontWeight: '800', color: '#00FF00', lineHeight: 23,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.9)', textShadowOffset: { width: 1, height: 1 }, textShadowRadius: 2,
  },
  wmStageBackdrop: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(6, 13, 24, 0.94)',
    alignItems: 'center', justifyContent: 'center', padding: 12, gap: 14,
  },
  wmBusyPill: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.14)', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 8,
  },
  wmBusyText: { fontSize: 13, fontWeight: '700', color: C.white },
  permissionPage: { flex: 1, backgroundColor: C.bg, padding: 18 },
  permissionBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  permissionIcon: { fontSize: 44, color: C.blue, marginBottom: 14 },
  permissionTitle: { fontSize: 22, fontWeight: '800', color: C.ink, textAlign: 'center' },
  permissionCopy: { fontSize: 15, lineHeight: 22, color: C.muted, textAlign: 'center', marginTop: 10, marginBottom: 20 },

  /* Calendar */
  calMonthBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.white, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12,
  },
  calArrowBtn: {
    width: 38, height: 38, borderRadius: 9, backgroundColor: '#f1f5fa',
    alignItems: 'center', justifyContent: 'center',
  },
  calArrowText: { fontSize: 22, fontWeight: '700', color: C.ink, lineHeight: 24 },
  calMonthLabel: { fontSize: 17, fontWeight: '800', color: C.ink },
  calCard: {
    backgroundColor: C.white, borderRadius: 14, borderWidth: 1, borderColor: C.border,
    padding: 12, marginBottom: 14,
  },
  calWeekRow: { flexDirection: 'row', marginBottom: 6 },
  calWeekLabel: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '700', color: C.muted },
  calGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calCellEmpty: { width: '14.285%', height: 48 },
  calCell: {
    width: '14.285%', height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', gap: 3,
  },
  calCellToday: { borderWidth: 1.5, borderColor: C.blue },
  calCellSelected: { backgroundColor: C.blue },
  calDayNum: { fontSize: 14, fontWeight: '700', color: C.ink },
  calCellMini: { fontSize: 10, fontWeight: '800' },
  calDot: { width: 8, height: 8, borderRadius: 4 },
  calLegend: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 10, paddingTop: 10,
    borderTopWidth: 1, borderTopColor: '#edf1f5', justifyContent: 'center',
  },
  calLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  calLegendText: { fontSize: 12, color: C.muted, fontWeight: '600' },
  calDayItem: {
    backgroundColor: C.white, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    padding: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 12,
  },

  /* History & Alerts */
  historySummary: {
    height: 88, backgroundColor: C.navy, borderRadius: 13,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', marginBottom: 16,
  },
  historyCount: { fontSize: 26, fontWeight: '800', color: C.white },
  historyDivider: { width: 1, height: 36, backgroundColor: '#ffffff35' },
  emptyCard: {
    backgroundColor: C.white, borderColor: C.border, borderWidth: 1,
    borderRadius: 13, padding: 24, alignItems: 'center', marginTop: 10,
  },
  emptyIcon: { fontSize: 34, color: '#8a99aa' },
  emptyTitle: { fontSize: 18, fontWeight: '800', color: C.ink, marginTop: 10, textAlign: 'center' },
  emptyCopy: { fontSize: 14, color: C.muted, textAlign: 'center', lineHeight: 21, marginTop: 6 },
  historyCard: { backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 15, marginBottom: 10 },
  historyCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  historyCardBottom: {
    marginTop: 12, paddingTop: 10, borderTopColor: '#edf0f3', borderTopWidth: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
  },
  historyMeta: { fontSize: 13, color: C.muted, fontWeight: '600' },

  permissionBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#eaf2fe',
    borderColor: '#c9defc', borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 14,
  },
  permissionBannerTitle: { fontSize: 15, fontWeight: '800', color: C.ink },
  permissionBannerCopy: { fontSize: 13, color: '#455e7e', marginTop: 3, lineHeight: 18 },
  alertCard: {
    backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 15, marginBottom: 10,
  },
  alertCardUnread: { borderColor: '#9dc0f0', backgroundColor: '#f7faff' },
  alertHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  alertTime: { fontSize: 12, color: C.muted, fontWeight: '600' },
  alertTitle: { fontSize: 16, fontWeight: '800', color: C.ink },
  alertBody: { fontSize: 14, color: '#47586c', marginTop: 4, lineHeight: 20 },

  /* Profile */
  profileCard: { backgroundColor: C.navy, borderRadius: 14, alignItems: 'center', padding: 24, marginBottom: 14 },
  profileAvatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#d9e8fb', alignItems: 'center', justifyContent: 'center' },
  profileAvatarText: { fontSize: 22, fontWeight: '800', color: '#2b5ea8' },
  profileName: { fontSize: 20, fontWeight: '800', color: C.white, marginTop: 12 },
  profileEmail: { fontSize: 14, color: '#c4d5ea', marginTop: 4, marginBottom: 12 },
  settingCard: { backgroundColor: C.white, borderColor: C.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 15, marginBottom: 14 },
  settingRow: {
    minHeight: 52, paddingVertical: 10, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', borderBottomColor: '#eff1f4', borderBottomWidth: 1, gap: 12,
  },
  settingLabel: { fontSize: 15, color: '#394b61', fontWeight: '600' },
  settingSub: { fontSize: 13, color: C.muted, marginTop: 2 },
  settingValue: { fontSize: 14, fontWeight: '700', color: C.ink },
  privacyNote: { flexDirection: 'row', gap: 10, padding: 14, backgroundColor: '#eef4fc', borderRadius: 10, marginBottom: 12 },
  privacyIcon: { fontSize: 20, color: C.blue },
  privacyCopy: { flex: 1, fontSize: 13, color: '#4a6280', lineHeight: 19 },
  profileVersion: { textAlign: 'center', fontSize: 12, color: '#7c8a9b', letterSpacing: 0.8, marginTop: 14 },

  /* Login */
  loginSafe: { flex: 1, backgroundColor: C.dark },
  loginWrap: { flex: 1 },
  loginScroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 24 },
  loginBrand: { alignItems: 'center', marginBottom: 24 },
  loginMarkImg: { width: 64, height: 64, borderRadius: 16, marginBottom: 10 },
  loginMark: { width: 54, height: 54, borderRadius: 15, backgroundColor: '#4882d6', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  loginMarkText: { fontSize: 30, fontWeight: '900', color: C.white },
  loginBrandName: { fontSize: 20, fontWeight: '900', letterSpacing: 2, color: C.white },
  loginTag: { fontSize: 11, letterSpacing: 1.2, color: '#c0d1e6', marginTop: 6 },
  loginCard: { backgroundColor: C.white, borderRadius: 16, padding: 20 },
  loginEyebrow: { fontSize: 12, fontWeight: '800', letterSpacing: 1, color: C.blue },
  loginTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6, color: C.ink, marginTop: 8, lineHeight: 33 },
  loginCopy: { fontSize: 15, color: C.muted, lineHeight: 22, marginTop: 8, marginBottom: 18 },
  input: {
    height: 48, borderWidth: 1, borderColor: '#cfd8e3', borderRadius: 9,
    paddingHorizontal: 14, fontSize: 16, color: C.ink, marginBottom: 14, backgroundColor: '#fafbfd',
  },
  loginButton: { height: 50, borderRadius: 10, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  loginButtonText: { fontSize: 16, fontWeight: '800', color: C.white },
  secureLine: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7, marginTop: 16 },
  secureIcon: { fontSize: 15, color: '#3b8c6b' },
  secureText: { fontSize: 13, color: C.muted },
  loginFooter: { textAlign: 'center', fontSize: 11, fontWeight: '700', letterSpacing: 1, color: '#9ab0ca', marginTop: 20 },

  /* Post-login 5s Reveal */
  revealSafe: { flex: 1, backgroundColor: '#030817' },
  revealBgGlow: {
    position: 'absolute', alignSelf: 'center', top: '24%', width: 340, height: 340, borderRadius: 170,
    backgroundColor: '#10294a', opacity: 0.72,
  },
  revealTopRow: {
    paddingHorizontal: 20, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  revealTag: { fontSize: 11, fontWeight: '700', letterSpacing: 1.5, color: '#8ba5cc' },
  revealSkipBtn: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: '#10203b',
    borderWidth: 1, borderColor: '#2e4266',
  },
  revealSkipText: { fontSize: 12, fontWeight: '700', color: '#e6f2ff' },
  revealCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  revealCard: {
    width: 172, height: 172, borderRadius: 36, backgroundColor: '#061D48',
    borderWidth: 1, borderColor: 'rgba(68,136,198,0.4)', overflow: 'hidden', position: 'relative',
    shadowColor: '#00cfff', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.25, shadowRadius: 20, elevation: 10,
  },
  revealLayerClip: { position: 'absolute', left: 0, top: 0, height: 172, overflow: 'hidden' },
  revealLayerImg: { width: 172, height: 172 },
  revealSheen: {
    position: 'absolute', top: -40, width: 58, height: 252, backgroundColor: 'rgba(198,247,255,0.22)',
  },
  revealTitle: { fontSize: 32, fontWeight: '800', color: '#f6faff', letterSpacing: 0.3, marginTop: 4 },
  revealLine: { height: 2, backgroundColor: '#00d8f0', borderRadius: 2, marginTop: 10 },
  revealFooter: { paddingHorizontal: 28, paddingBottom: 24 },
  revealTrack: { height: 3, backgroundColor: '#23314a', borderRadius: 4, overflow: 'hidden' },
  revealProgress: { height: '100%', backgroundColor: '#00d9f5' },
})
