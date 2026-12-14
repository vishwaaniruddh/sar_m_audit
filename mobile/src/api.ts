import { File, UploadType } from 'expo-file-system'
import { Platform } from 'react-native'
import type {
  Answer, AuditQuestion, CalendarData, FieldUser, ServerVisitEvidence, ServerVisitSummary, Site, SiteAssignment, VisitDraft,
} from './data'
import * as SecureStore from 'expo-secure-store'

export const PRODUCTION_API_BASE = 'https://maudit.sarsspl.com/api'
export const API_BASE = (process.env.EXPO_PUBLIC_API_URL || PRODUCTION_API_BASE).replace(/\/$/, '')
export const TOKEN_KEY = 'sarmaudit-field-access-token'
export const USER_KEY = 'sarmaudit-field-user'

type RequestOptions = { method?: string; token?: string | null; body?: unknown; formData?: FormData; timeoutMs?: number }

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!API_BASE) throw new Error('Set EXPO_PUBLIC_API_URL in mobile/.env to connect the app to your PHP API.')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? (options.formData ? 15000 : 8000)
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${API_BASE}/${path.replace(/^\//, '')}`, {
      method: options.method || 'GET',
      credentials: 'omit',
      headers,
      body: options.formData || (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status}).`)
    return payload as T
  } finally {
    clearTimeout(timer)
  }
}

export async function login(email: string, password: string) {
  const payload = await request<{ user: FieldUser; access_token: string; expires_at: string }>('auth/login', {
    method: 'POST',
    body: { email, password, device_name: 'SarMAudit Field App' },
  })
  await SecureStore.setItemAsync(TOKEN_KEY, payload.access_token)
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(payload.user))
  return payload
}

export async function logout(token: string) {
  try { await request('auth/logout', { method: 'POST', token, body: {} }) } catch { /* Local sign-out still clears device credentials. */ }
  await SecureStore.deleteItemAsync(TOKEN_KEY)
  await SecureStore.deleteItemAsync(USER_KEY)
}

export async function loadAssignedData(token: string) {
  const [siteRows, questionRows, assignmentRows, visitRows] = await Promise.all([
    request<any[]>('sites', { token }),
    request<any[]>('checklist', { token }),
    request<any[]>('assignments', { token }).catch(() => [] as any[]),
    request<any[]>('visits', { token }).catch(() => [] as any[]),
  ])
  const sites: Site[] = siteRows.map((row) => ({
    id: Number(row.id),
    site_id: row.site_id,
    site_code: row.site_code,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    address: row.address,
    customer: row.customer,
    bank: row.bank,
    activity_status: row.activity_status,
  }))
  const questions: AuditQuestion[] = questionRows.map((row) => ({
    id: Number(row.question_id),
    category: row.category,
    question_text: row.question_text,
    response_type: row.response_type,
    photo_required: Boolean(Number(row.photo_required)),
    sort_order: Number(row.sort_order),
  }))
  const assignments: SiteAssignment[] = assignmentRows.map((row) => ({
    id: Number(row.id),
    site_id: Number(row.site_db_id ?? row.site_id),
    site_code: row.site_code,
    starts_on: row.starts_on,
    ends_on: row.ends_on ?? null,
    activity_status: row.activity_status,
    assigned_by_name: row.assigned_by_name,
  }))
  const visits: ServerVisitSummary[] = visitRows.map((row) => ({
    id: Number(row.id),
    visit_code: row.visit_code,
    visit_status: row.visit_status,
    site_id: row.site_id,
    check_in_at: row.check_in_at,
    submitted_at: row.submitted_at ?? null,
    review_notes: row.review_notes ?? null,
  }))
  return { sites, questions, assignments, visits }
}

export function evidenceUrl(evidenceId: number) {
  return `${API_BASE}/evidence/${evidenceId}`
}

export async function loadVisitDetail(
  visitId: number,
  token: string,
): Promise<VisitDraft & { extraEvidence: ServerVisitEvidence[] }> {
  const raw = await request<any>(`visits/${visitId}`, { token })
  const evidenceRows: any[] = Array.isArray(raw?.evidence) ? raw.evidence : []
  const answersMap: Record<number, Answer> = {}

  for (const ans of Array.isArray(raw?.answers) ? raw.answers : []) {
    const qId = Number(ans.question_id)
    const ev = evidenceRows.find((e) => Number(e.visit_answer_id) === Number(ans.id))
    const uri = ev ? evidenceUrl(Number(ev.id)) : undefined
    answersMap[qId] = {
      result: ans.result || undefined,
      value: ans.answer_value || undefined,
      notes: ans.notes || undefined,
      proof: ev && uri
        ? {
            uri,
            remoteUri: uri,
            capturedAt: ev.captured_at || raw.check_in_at || new Date().toISOString(),
            uploadId: `srv-${ev.id}`,
            latitude: ev.latitude != null ? Number(ev.latitude) : undefined,
            longitude: ev.longitude != null ? Number(ev.longitude) : undefined,
            synced: true,
          }
        : undefined,
    }
  }

  const extraEvidence: ServerVisitEvidence[] = evidenceRows
    .filter((ev) => !ev.visit_answer_id)
    .map((ev) => ({
      id: Number(ev.id),
      uri: evidenceUrl(Number(ev.id)),
      capturedAt: ev.captured_at || undefined,
      latitude: ev.latitude != null ? Number(ev.latitude) : undefined,
      longitude: ev.longitude != null ? Number(ev.longitude) : undefined,
    }))

  return {
    localId: `server-${raw.id}`,
    serverVisitId: Number(raw.id),
    visitCode: raw.visit_code,
    site: {
      id: Number(raw.site_pk ?? 0),
      site_id: String(raw.site_id || ''),
      site_code: String(raw.site_code || ''),
      city: String(raw.city || ''),
      state: String(raw.state || ''),
      address: String(raw.address || ''),
      customer: String(raw.customer || ''),
      bank: String(raw.bank || ''),
    },
    startedAt: raw.check_in_at || new Date().toISOString(),
    checkIn: {
      latitude: Number(raw.latitude || 0),
      longitude: Number(raw.longitude || 0),
      accuracy: 0,
    },
    checkOut: raw.check_out_at
      ? {
          latitude: Number(raw.latitude || 0),
          longitude: Number(raw.longitude || 0),
          accuracy: 0,
          capturedAt: raw.check_out_at,
        }
      : undefined,
    answers: answersMap,
    incidentNotes: raw.incident_notes || '',
    totalQuestions: Array.isArray(raw?.answers) ? raw.answers.length : undefined,
    status: raw.visit_status === 'in_progress' ? 'in_progress' : 'synced',
    reviewStatus: raw.visit_status === 'in_progress' ? undefined : raw.visit_status,
    reviewNotes: raw.review_notes ?? null,
    extraEvidence,
  }
}

export async function loadCalendar(token: string, month: string, siteId?: number | null): Promise<CalendarData> {
  const params = new URLSearchParams({ month })
  if (siteId) params.set('site_id', String(siteId))
  const payload = await request<any>(`calendar?${params.toString()}`, { token })
  return {
    month: payload.month,
    today: payload.today,
    days_in_month: Number(payload.days_in_month),
    sites: (payload.sites || []).map((row: any) => ({
      id: Number(row.id),
      site_id: row.site_id,
      site_code: row.site_code,
      city: row.city,
      state: row.state,
      bank: row.bank,
      customer: row.customer,
      starts_on: row.starts_on ?? null,
      ends_on: row.ends_on ?? null,
    })),
    visits: (payload.visits || []).map((row: any) => ({
      id: Number(row.id),
      visit_code: row.visit_code,
      site_db_id: Number(row.site_db_id),
      site_id: row.site_id,
      city: row.city,
      bank: row.bank,
      visit_date: String(row.visit_date).slice(0, 10),
      visit_status: row.visit_status,
      check_in_at: row.check_in_at,
      submitted_at: row.submitted_at ?? null,
      auditor_name: row.auditor_name,
      passed: Number(row.passed || 0),
      failed: Number(row.failed || 0),
      answered: Number(row.answered || 0),
      total_questions: Number(row.total_questions || 0),
    })),
  }
}

function buildAnswerPayload(draft: VisitDraft, questions: AuditQuestion[]) {
  const answers = Object.entries(draft.answers)
    .filter(([, answer]) => Boolean(answer.result))
    .map(([questionId, answer]) => ({
      question_id: Number(questionId),
      result: answer.result,
      notes: answer.notes || null,
      value: answer.value?.trim()
        ? answer.value.trim()
        : answer.result === 'fail'
          ? 'Issue found'
          : answer.result === 'pass'
            ? 'OK'
            : 'Not applicable',
    }))
  const incidentReported = answers.some(
    (answer) => questions.find((question) => question.id === answer.question_id)?.response_type === 'yes_no' && answer.result === 'fail',
  )
  return { answers, incidentReported }
}

async function ensureServerVisit(draft: VisitDraft, token: string): Promise<{ serverVisitId: number; visitCode?: string }> {
  if (draft.serverVisitId) {
    return { serverVisitId: draft.serverVisitId, visitCode: draft.visitCode }
  }
  const started = await request<{ id: number; visit_code: string }>('visits', {
    method: 'POST',
    token,
    body: {
      site_id: draft.site.id,
      latitude: draft.checkIn.latitude,
      longitude: draft.checkIn.longitude,
      accuracy: draft.checkIn.accuracy,
      check_in_at: draft.startedAt,
      client_visit_id: draft.localId,
    },
  })
  return { serverVisitId: started.id, visitCode: started.visit_code }
}

async function uploadPendingEvidence(
  serverVisitId: number,
  answersMap: Record<number, Answer>,
  token: string,
  siteIdLabel?: string,
): Promise<Record<number, Answer>> {
  const nextAnswers: Record<number, Answer> = { ...answersMap }
  for (const [questionIdStr, answer] of Object.entries(nextAnswers)) {
    if (!answer.proof || answer.proof.synced) continue
    const qId = Number(questionIdStr)
    if (Platform.OS === 'web') {
      const form = new FormData()
      form.append('file', { uri: answer.proof.uri, name: `audit-${questionIdStr}.jpg`, type: 'image/jpeg' } as any)
      form.append('question_id', questionIdStr)
      form.append('upload_id', answer.proof.uploadId)
      form.append('captured_at', answer.proof.capturedAt)
      form.append('watermarked', answer.proof.watermarked ? '1' : '0')
      if (siteIdLabel) form.append('watermark_site_id', siteIdLabel)
      if (answer.proof.stampedAt) form.append('watermark_time', answer.proof.stampedAt)
      if (answer.proof.latitude !== undefined) form.append('latitude', String(answer.proof.latitude))
      if (answer.proof.longitude !== undefined) form.append('longitude', String(answer.proof.longitude))
      await request(`visits/${serverVisitId}/evidence`, { method: 'POST', token, formData: form })
    } else {
      const file = new File(answer.proof.uri)
      if (!file.exists) {
        throw new Error(`Photo file missing for question #${questionIdStr}. Please retake the photo.`)
      }
      const parameters: Record<string, string> = {
        question_id: questionIdStr,
        upload_id: answer.proof.uploadId,
        captured_at: answer.proof.capturedAt,
        watermarked: answer.proof.watermarked ? '1' : '0',
      }
      if (siteIdLabel) parameters.watermark_site_id = siteIdLabel
      if (answer.proof.stampedAt) parameters.watermark_time = answer.proof.stampedAt
      if (answer.proof.latitude !== undefined) parameters.latitude = String(answer.proof.latitude)
      if (answer.proof.longitude !== undefined) parameters.longitude = String(answer.proof.longitude)

      const result = await file.upload(`${API_BASE}/visits/${serverVisitId}/evidence`, {
        httpMethod: 'POST',
        uploadType: UploadType.MULTIPART,
        fieldName: 'file',
        mimeType: answer.proof.uri.toLowerCase().includes('.png') ? 'image/png' : 'image/jpeg',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        parameters,
        sessionType: 'foreground',
      })
      if (result.status < 200 || result.status >= 300) {
        let msg = `Photo upload failed (${result.status}).`
        try {
          const parsed = JSON.parse(result.body)
          if (parsed?.error) msg = parsed.error
        } catch { /* ignore */ }
        throw new Error(msg)
      }
    }
    nextAnswers[qId] = { ...answer, proof: { ...answer.proof, synced: true } }
  }
  return nextAnswers
}

export async function syncDraftProgress(draft: VisitDraft, token: string, questions: AuditQuestion[]): Promise<VisitDraft> {
  const { serverVisitId, visitCode } = await ensureServerVisit(draft, token)
  const { answers, incidentReported } = buildAnswerPayload(draft, questions)
  await request(`visits/${serverVisitId}/progress`, {
    method: 'POST',
    token,
    body: {
      answers,
      incident_reported: incidentReported,
      incident_notes: draft.incidentNotes,
    },
  })
  const syncedAnswers = await uploadPendingEvidence(serverVisitId, draft.answers, token, draft.site.site_id)
  return {
    ...draft,
    serverVisitId,
    visitCode,
    answers: syncedAnswers,
    pendingProgressSync: false,
    lastSyncedAt: new Date().toISOString(),
  }
}

export async function syncDraft(draft: VisitDraft, token: string, questions: AuditQuestion[]): Promise<VisitDraft> {
  const { serverVisitId, visitCode } = await ensureServerVisit(draft, token)
  const { answers, incidentReported } = buildAnswerPayload(draft, questions)
  await request(`visits/${serverVisitId}/submit`, {
    method: 'POST',
    token,
    body: {
      answers,
      latitude: draft.checkOut?.latitude ?? draft.checkIn.latitude,
      longitude: draft.checkOut?.longitude ?? draft.checkIn.longitude,
      check_out_at: draft.checkOut?.capturedAt,
      incident_reported: incidentReported,
      incident_notes: draft.incidentNotes,
    },
  })
  const syncedAnswers = await uploadPendingEvidence(serverVisitId, draft.answers, token, draft.site.site_id)
  await request(`visits/${serverVisitId}/finalize`, { method: 'POST', token, body: {} })
  return {
    ...draft,
    serverVisitId,
    visitCode,
    answers: syncedAnswers,
    pendingProgressSync: false,
    lastSyncedAt: new Date().toISOString(),
    status: 'synced',
    reviewStatus: 'submitted',
  }
}

export async function sendLocationPing(
  token: string,
  payload: { latitude: number; longitude: number; accuracy?: number; site_id?: string },
): Promise<void> {
  await request('location', {
    method: 'POST',
    token,
    body: payload,
    timeoutMs: 6000,
  })
}
