export type Site = {
  id: number
  site_id: string
  site_code: string
  city: string
  state: string
  pincode?: string
  address: string
  customer: string
  bank: string
  activity_status?: string
}

export type SiteAssignment = {
  id: number
  site_id: number
  site_code?: string
  starts_on: string
  ends_on?: string | null
  activity_status: string
  assigned_by_name?: string
}

export type AuditQuestion = {
  id: number
  category: string
  question_text: string
  response_type: 'pass_fail' | 'yes_no' | 'text' | 'number'
  photo_required: boolean
  sort_order: number
}

export type Proof = {
  uri: string
  remoteUri?: string
  capturedAt: string
  uploadId: string
  latitude?: number
  longitude?: number
  synced?: boolean
  watermarked?: boolean
  stampedAt?: string
}

export type ServerVisitEvidence = {
  id: number
  uri: string
  capturedAt?: string
  latitude?: number
  longitude?: number
}

export type Answer = {
  result?: 'pass' | 'fail' | 'not_applicable'
  value?: string
  notes?: string
  proof?: Proof
}

export type FieldUser = {
  id: number
  full_name: string
  email: string
  role: string
  region?: string
}

export type VisitDraft = {
  localId: string
  serverVisitId?: number
  visitCode?: string
  site: Site
  startedAt: string
  checkIn: { latitude: number; longitude: number; accuracy: number }
  checkOut?: { latitude: number; longitude: number; accuracy: number; capturedAt: string }
  answers: Record<number, Answer>
  incidentNotes: string
  currentStep?: number
  totalQuestions?: number
  lastSavedAt?: string
  lastSyncedAt?: string
  pendingProgressSync?: boolean
  syncError?: string
  reviewStatus?: 'submitted' | 'approved' | 'escalated'
  reviewNotes?: string | null
  status: 'in_progress' | 'queued' | 'synced'
}

export type ServerVisitSummary = {
  id: number
  visit_code: string
  visit_status: 'in_progress' | 'submitted' | 'approved' | 'escalated'
  site_id: string
  check_in_at?: string
  submitted_at?: string | null
  review_notes?: string | null
}

export type AppNotification = {
  id: string
  title: string
  body: string
  type: 'assignment' | 'audit' | 'sync' | 'reminder'
  siteId?: number
  visitLocalId?: string
  read: boolean
  createdAt: string
}

export type CalendarSite = {
  id: number
  site_id: string
  site_code: string
  city: string
  state: string
  bank: string
  customer: string
  starts_on?: string | null
  ends_on?: string | null
}

export type CalendarVisit = {
  id: number
  visit_code: string
  site_db_id: number
  site_id: string
  city: string
  bank: string
  visit_date: string
  visit_status: 'in_progress' | 'submitted' | 'approved' | 'escalated'
  check_in_at: string
  submitted_at?: string | null
  auditor_name: string
  passed: number
  failed: number
  answered: number
  total_questions: number
}

export type CalendarData = {
  month: string
  today: string
  days_in_month: number
  sites: CalendarSite[]
  visits: CalendarVisit[]
}
