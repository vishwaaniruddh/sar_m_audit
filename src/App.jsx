import { useEffect, useMemo, useState } from 'react'
import {
  Activity, ArrowLeft, ArrowRight, Bell, Building2, CalendarDays, Camera, Check, CheckCheck, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, ClipboardCheck, Clock3, Download, Eye, FileBarChart2,
  FileText, Filter, Gauge, Landmark, LayoutDashboard, LogOut, MapPin, Menu, MoreHorizontal,
  Plus, Presentation, Search, Settings2, ShieldAlert, Sparkles, Users, Wrench, X,
} from 'lucide-react'
import { apiGet, apiPatch, apiPost, evidenceUrl, getSession, signIn, signOut } from './api.js'
import { exportVisitsPdf, exportVisitsPptx } from './exportReport.js'
import { BrandLogo, LogoRevealOverlay } from './LogoReveal.jsx'

const groups = [
  {
    label: 'OPERATIONS',
    items: [
      ['Dashboard', LayoutDashboard],
      ['Sites', MapPin],
      ['Assignments', ClipboardCheck],
      ['Calendar', CalendarDays],
      ['Visits & Audits', Activity],
      ['Reports', FileBarChart2],
    ],
  },
  {
    label: 'ADMINISTRATION',
    items: [
      ['Customers', Building2],
      ['Banks', Landmark],
      ['Users & Roles', Users],
      ['Checklist Setup', Settings2],
    ],
  },
]

const PAGE_SLUGS = {
  Dashboard: 'dashboard',
  Sites: 'sites',
  Assignments: 'assignments',
  Calendar: 'calendar',
  'Visits & Audits': 'visits',
  Reports: 'reports',
  Customers: 'customers',
  Banks: 'banks',
  'Users & Roles': 'users',
  'Checklist Setup': 'checklist',
}

const SLUG_TO_PAGE = Object.fromEntries(Object.entries(PAGE_SLUGS).map(([page, slug]) => [slug, page]))

function parseRouteFromLocation() {
  const hash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase()
  if (hash) {
    const [slug, visitId] = hash.split('/')
    if (SLUG_TO_PAGE[slug]) {
      return { page: SLUG_TO_PAGE[slug], visitId: visitId && /^\d+$/.test(visitId) ? Number(visitId) : null }
    }
  }
  const pathSeg = window.location.pathname.replace(/\/+$/, '').split('/').pop()?.toLowerCase() || ''
  if (SLUG_TO_PAGE[pathSeg]) return { page: SLUG_TO_PAGE[pathSeg], visitId: null }
  return { page: 'Dashboard', visitId: null }
}

const today = new Date().toISOString().slice(0, 10)

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?'
}
function dateTime(value) {
  return value ? new Date(value.replace(' ', 'T')).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'
}
function time(value) {
  return value ? new Date(value.replace(' ', 'T')).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'
}
function roleLabel(role = '') {
  return role ? role.charAt(0).toUpperCase() + role.slice(1) : ''
}
function formatAgo(value) {
  if (!value) return 'No location yet'
  const ts = new Date(String(value).replace(' ', 'T')).getTime()
  if (Number.isNaN(ts)) return '—'
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 2) return 'Live · Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return `${Math.floor(diffHr / 24)}d ago`
}
function isLocationLive(value) {
  if (!value) return false
  const ts = new Date(String(value).replace(' ', 'T')).getTime()
  return !Number.isNaN(ts) && (Date.now() - ts) <= 10 * 60 * 1000
}
function mapUrl(lat, lng) {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`
}

function visitRow(row) {
  const failed = Number(row.failed || 0)
  const isInProgress = row.visit_status === 'in_progress'
  const status = row.visit_status === 'submitted' ? 'Needs review' : roleLabel(row.visit_status).replace('_', ' ')
  const totalQ = Number(row.total_questions || row.answered || 0)
  return {
    ...row,
    id: row.visit_code,
    dbId: row.id,
    site: row.site_id,
    person: row.auditor_name,
    role: roleLabel(row.auditor_role || ''),
    location: [row.city, row.state].filter(Boolean).join(', '),
    time: time(row.check_in_at),
    score: isInProgress ? `${row.answered || 0} / ${totalQ}` : `${row.passed || 0} / ${row.answered || totalQ}`,
    status,
    flag: isInProgress
      ? (Number(row.answered || 0) > 0 ? `${row.passed || 0} pass · ${failed} fail` : 'Checked in · awaiting steps')
      : failed
        ? `${failed} failed check${failed === 1 ? '' : 's'}`
        : row.incident_reported
          ? 'Incident reported'
          : '',
    initials: initials(row.auditor_name),
  }
}

function Avatar({ name, tone = 'blue', size = '' }) {
  return <span className={`avatar ${tone} ${size}`}>{initials(name)}</span>
}

function Status({ children }) {
  const kind = String(children || '').toLowerCase()
  const tone = kind.includes('review') || kind.includes('progress')
    ? 'amber'
    : kind.includes('escalat') || kind.includes('inactive')
      ? 'red'
      : kind.includes('leave')
        ? 'gray'
        : 'green'
  return <span className={`status ${tone}`}><i />{children || '—'}</span>
}

function IconButton({ children, label, onClick, className = '' }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  )
}

function Button({ children, onClick, kind = 'primary', type = 'button', disabled = false, className = '' }) {
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={`button ${kind} ${className}`}>
      {children}
    </button>
  )
}

function PageTitle({ eyebrow, title, description, action }) {
  return (
    <div className="page-title">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action ? <div className="page-actions">{action}</div> : null}
    </div>
  )
}

function EmptyState({ title, copy }) {
  return (
    <div className="empty-state">
      <Search size={24} />
      <strong>{title}</strong>
      <span>{copy}</span>
    </div>
  )
}

export default function App() {
  const initialRoute = useMemo(() => parseRouteFromLocation(), [])
  const [session, setSession] = useState(null)
  const [showReveal, setShowReveal] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [authError, setAuthError] = useState('')
  const [active, setActive] = useState(initialRoute.page)
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [pageBusy, setPageBusy] = useState(false)
  const [pageError, setPageError] = useState('')
  const [toast, setToast] = useState('')
  const [modal, setModal] = useState(null)
  const [detail, setDetail] = useState(null)
  const [exportBusy, setExportBusy] = useState('')
  const [data, setData] = useState({
    dashboard: null,
    sites: [],
    customers: [],
    banks: [],
    users: [],
    assignments: [],
    visits: [],
    reports: [],
    checklist: [],
    calendar: null,
  })
  const [reportFrom, setReportFrom] = useState(`${today.slice(0, 7)}-01`)
  const [reportTo, setReportTo] = useState(today)
  const [calendarMonth, setCalendarMonth] = useState(today.slice(0, 7))
  const [calendarSiteId, setCalendarSiteId] = useState('all')
  const [calendarUserId, setCalendarUserId] = useState('all')

  // Keep browser URL hash in sync with active page
  function syncUrl(page, visitId = null) {
    const slug = PAGE_SLUGS[page] || 'dashboard'
    const nextHash = visitId ? `#/${slug}/${visitId}` : `#/${slug}`
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash)
    }
  }

  useEffect(() => {
    if (!window.location.hash) {
      const slug = PAGE_SLUGS[initialRoute.page] || 'dashboard'
      window.history.replaceState(null, '', `#/${slug}`)
    }
    const onRouteChange = () => {
      const parsed = parseRouteFromLocation()
      setActive(parsed.page)
      if (!parsed.visitId) setDetail(null)
    }
    window.addEventListener('hashchange', onRouteChange)
    window.addEventListener('popstate', onRouteChange)
    return () => {
      window.removeEventListener('hashchange', onRouteChange)
      window.removeEventListener('popstate', onRouteChange)
    }
  }, [initialRoute.page])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (modal) setModal(null)
        else if (detail) closeVisitDrawer()
        else if (notifOpen) setNotifOpen(false)
        else if (menuOpen) setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modal, detail, notifOpen, menuOpen])

  useEffect(() => {
    getSession()
      .then(setSession)
      .catch(() => setSession(null))
      .finally(() => setCheckingSession(false))
  }, [])

  useEffect(() => {
    if (session) loadPage(active)
  }, [session, active])

  useEffect(() => {
    if (session && initialRoute.visitId) {
      apiGet(`visits/${initialRoute.visitId}`).then(setDetail).catch(() => {})
    }
  }, [session, initialRoute.visitId])

  // Live refresh on Dashboard and Visits & Audits so each mobile wizard step appears on web
  useEffect(() => {
    if (!session || modal) return undefined
    if (active !== 'Dashboard' && active !== 'Visits & Audits' && !detail) return undefined
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (active === 'Dashboard') {
        apiGet('dashboard')
          .then((dashboard) => setData((c) => ({ ...c, dashboard, visits: (dashboard.recent_visits || []).map(visitRow) })))
          .catch(() => {})
      } else if (active === 'Visits & Audits') {
        apiGet('visits')
          .then((visits) => setData((c) => ({ ...c, visits: visits.map(visitRow) })))
          .catch(() => {})
      }
      if (detail?.id && detail.visit_status === 'in_progress') {
        apiGet(`visits/${detail.id}`).then(setDetail).catch(() => {})
      }
    }, 15000)
    return () => window.clearInterval(timer)
  }, [session, active, modal, detail])

  useEffect(() => {
    if (toast) {
      const timer = window.setTimeout(() => setToast(''), 2800)
      return () => window.clearTimeout(timer)
    }
  }, [toast])

  async function loadPage(page = active) {
    setPageBusy(true)
    setPageError('')
    try {
      if (page === 'Dashboard') {
        const dashboard = await apiGet('dashboard')
        setData((current) => ({ ...current, dashboard, visits: (dashboard.recent_visits || []).map(visitRow) }))
      } else if (page === 'Sites') {
        const [sites, customers, banks, assignments, users] = await Promise.all([
          apiGet('sites'),
          apiGet('customers'),
          apiGet('banks'),
          apiGet('assignments'),
          apiGet('users'),
        ])
        setData((current) => ({ ...current, sites, customers, banks, assignments, users }))
      } else if (page === 'Assignments') {
        const [assignments, sites, users] = await Promise.all([apiGet('assignments'), apiGet('sites'), apiGet('users')])
        setData((current) => ({ ...current, assignments, sites, users }))
      } else if (page === 'Calendar') {
        const params = new URLSearchParams({ month: calendarMonth })
        if (calendarSiteId !== 'all') params.set('site_id', String(calendarSiteId))
        if (calendarUserId !== 'all') params.set('user_id', String(calendarUserId))
        const [calendar, sites, users] = await Promise.all([
          apiGet(`calendar?${params.toString()}`),
          apiGet('sites'),
          apiGet('users'),
        ])
        setData((current) => ({ ...current, calendar, sites, users }))
      } else if (page === 'Visits & Audits') {
        const visits = await apiGet('visits')
        setData((current) => ({ ...current, visits: visits.map(visitRow) }))
      } else if (page === 'Reports') {
        const reports = await apiGet(`reports?from=${encodeURIComponent(reportFrom)}&to=${encodeURIComponent(reportTo)}T23:59:59`)
        setData((current) => ({ ...current, reports }))
      } else if (page === 'Customers' || page === 'Banks') {
        const records = await apiGet(page.toLowerCase())
        setData((current) => ({ ...current, [page.toLowerCase()]: records }))
      } else if (page === 'Users & Roles') {
        const users = await apiGet('users')
        setData((current) => ({ ...current, users }))
      } else if (page === 'Checklist Setup') {
        const checklist = await apiGet('checklist')
        setData((current) => ({ ...current, checklist }))
      }
    } catch (error) {
      setPageError(error.message || 'Could not load this page from the server.')
    } finally {
      setPageBusy(false)
    }
  }

  function notify(message) {
    setToast(message)
  }

  async function handleLogin(email, password) {
    setAuthError('')
    try {
      const user = await signIn(email, password)
      setSession(user)
      setShowReveal(true)
      const target = parseRouteFromLocation().page || 'Dashboard'
      setActive(target)
      syncUrl(target)
    } catch (error) {
      setAuthError(error.message || 'Sign-in failed. Check the API connection and credentials.')
    }
  }

  async function handleLogout() {
    try { await signOut() } catch { /* Clear UI session even if offline. */ }
    setSession(null)
    setData({
      dashboard: null, sites: [], customers: [], banks: [],
      users: [], assignments: [], visits: [], reports: [], checklist: [], calendar: null,
    })
  }

  async function saveSite(values) {
    const payload = {
      site_id: values.site_id,
      site_code: values.site_code,
      city: values.city,
      state: values.state,
      pincode: values.pincode,
      address: values.address,
      customer_id: Number(values.customer_id),
      bank_id: Number(values.bank_id),
    }
    if (values.id) await apiPatch(`sites/${values.id}`, payload)
    else await apiPost('sites', payload)
    setModal(null)
    notify(values.id ? 'Site updated' : 'Site created')
    await loadPage('Sites')
  }

  async function saveUser(values) {
    await apiPost('users', {
      full_name: values.full_name,
      email: values.email,
      phone: values.phone,
      region: values.region,
      role: values.role,
      password: values.password,
    })
    setModal(null)
    notify('User created')
    await loadPage('Users & Roles')
  }

  async function saveMaster(kind, name) {
    await apiPost(kind === 'customer' ? 'customers' : 'banks', { name })
    setModal(null)
    notify(`${kind === 'customer' ? 'Customer' : 'Bank'} added`)
    await loadPage(active)
  }

  async function changeMaster(kind, record) {
    const next = record.activity_status === 'active' ? 'inactive' : 'active'
    await apiPatch(`${kind === 'customer' ? 'customers' : 'banks'}/${record.id}`, { activity_status: next })
    notify(`Record set ${next}`)
    await loadPage(active)
  }

  async function saveAssignment(values) {
    if (!values.site_ids?.length) {
      throw new Error('Select at least one site to assign.')
    }
    await apiPost('assignments', {
      user_id: Number(values.user_id),
      site_ids: values.site_ids.map(Number),
      starts_on: values.starts_on,
      ends_on: values.ends_on || null,
    })
    setModal(null)
    notify(`Assigned ${values.site_ids.length} site${values.site_ids.length === 1 ? '' : 's'}`)
    await loadPage(active)
  }

  async function toggleAssignmentIds(ids, nextStatus) {
    setPageError('')
    try {
      await Promise.all(ids.map((id) => apiPatch(`assignments/${id}`, { activity_status: nextStatus })))
      notify(nextStatus === 'active' ? 'Assignment reactivated' : 'Site unassigned')
      await loadPage(active)
    } catch (error) {
      setPageError(error.message || 'Could not update assignment.')
    }
  }

  async function saveQuestion(values) {
    await apiPost('checklist', {
      question_text: values.question_text,
      category: values.category,
      response_type: values.response_type,
      photo_required: values.photo_required === 'on',
    })
    setModal(null)
    notify('Checklist question added')
    await loadPage('Checklist Setup')
  }

  async function reviewVisit(visit, status) {
    await apiPatch(`visits/${visit.id || visit.dbId}`, { visit_status: status })
    closeVisitDrawer()
    notify(status === 'approved' ? 'Audit approved' : 'Audit escalated')
    await loadPage(active)
  }

  async function openVisit(visit) {
    const id = visit.dbId || visit.visit_id || visit.id
    try {
      const record = await apiGet(`visits/${id}`)
      setDetail(record)
      syncUrl(active, id)
    } catch (error) {
      setPageError(error.message || 'Could not load audit details.')
    }
  }

  function closeVisitDrawer() {
    setDetail(null)
    syncUrl(active, null)
  }

  async function handleExportVisit(visitInput, format) {
    setPageError('')
    setExportBusy(format)
    try {
      const id = visitInput.dbId || visitInput.visit_id || visitInput.id
      const fullVisit = visitInput.answers ? visitInput : await apiGet(`visits/${id}`)
      if (format === 'pdf') await exportVisitsPdf(fullVisit)
      else await exportVisitsPptx(fullVisit)
      notify(`Downloaded ${format.toUpperCase()} report`)
    } catch (error) {
      setPageError(error.message || `Could not generate ${format.toUpperCase()} report.`)
    } finally {
      setExportBusy('')
    }
  }

  async function handleExportAllReports(format) {
    if (!data.reports.length) {
      notify('No report records to download')
      return
    }
    setPageError('')
    setExportBusy(format)
    try {
      const fullVisits = await Promise.all(data.reports.map((row) => apiGet(`visits/${row.visit_id}`)))
      if (format === 'pdf') await exportVisitsPdf(fullVisits, `sarmaudit-reports-${reportFrom}-to-${reportTo}.pdf`)
      else await exportVisitsPptx(fullVisits, `sarmaudit-reports-${reportFrom}-to-${reportTo}.pptx`)
      notify(`Downloaded ${format.toUpperCase()} for ${fullVisits.length} visit${fullVisits.length === 1 ? '' : 's'}`)
    } catch (error) {
      setPageError(error.message || `Could not export ${format.toUpperCase()}.`)
    } finally {
      setExportBusy('')
    }
  }

  async function exportCsv() {
    const rows = active === 'Reports' ? data.reports : data.visits
    const fields = active === 'Reports'
      ? [
          ['Site ID', 'Site code', 'City', 'State', 'Bank', 'Customer', 'Auditor', 'Visit code', 'Status', 'Check-in', 'Questions', 'Passed', 'Failed'],
          ...rows.map((row) => [
            row.site_id, row.site_code, row.city, row.state, row.bank, row.customer,
            row.auditor_name, row.visit_code, row.visit_status, row.check_in_at,
            row.total_questions, row.passed, row.failed,
          ]),
        ]
      : [
          ['Visit ID', 'Site ID', 'Bank', 'Location', 'Field staff', 'Visit time', 'Audit score', 'Status'],
          ...rows.map((row) => [row.id, row.site, row.bank, row.location, row.person, row.time, row.score, row.status]),
        ]
    const csv = fields.map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    link.download = active === 'Reports' ? 'sarmaudit-report.csv' : 'sarmaudit-visits.csv'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  if (checkingSession) {
    return (
      <div className="auth-loading">
        <div className="auth-spinner" />
        <span>Connecting to SarMAudit…</span>
      </div>
    )
  }

  if (!session) return <LoginPage onLogin={handleLogin} error={authError} />

  const sites = data.sites
  const customers = data.customers
  const banks = data.banks
  const users = data.users
  const visits = data.visits
  const assignments = data.assignments
  const queryText = query.trim().toLowerCase()

  const filteredSites = sites.filter((site) =>
    `${site.site_id} ${site.site_code} ${site.city} ${site.state} ${site.address} ${site.bank} ${site.customer}`
      .toLowerCase()
      .includes(queryText),
  )
  const filteredAssignments = assignments.filter((a) =>
    `${a.staff_name} ${a.role} ${a.site_id} ${a.site_code} ${a.city} ${a.starts_on}`
      .toLowerCase()
      .includes(queryText),
  )
  const filteredUsers = users.filter((user) =>
    `${user.full_name} ${user.email} ${user.role} ${user.region}`.toLowerCase().includes(queryText),
  )
  const filteredVisits = visits.filter((visit) =>
    `${visit.id} ${visit.site} ${visit.bank} ${visit.person} ${visit.location}`.toLowerCase().includes(queryText),
  )
  const filteredCustomers = customers.filter((c) => c.name.toLowerCase().includes(queryText))
  const filteredBanks = banks.filter((b) => b.name.toLowerCase().includes(queryText))
  const filteredChecklist = data.checklist.filter((q) =>
    `${q.category} ${q.question_text} ${q.response_type}`.toLowerCase().includes(queryText),
  )

  const pendingReviews = data.dashboard?.summary?.pending_review || visits.filter((v) => v.visit_status === 'submitted').length

  function navTo(page) {
    setActive(page)
    syncUrl(page)
    setQuery('')
    setMenuOpen(false)
    setNotifOpen(false)
    setPageError('')
    setDetail(null)
  }

  return (
    <div className="app-shell">
      {showReveal ? <LogoRevealOverlay onComplete={() => setShowReveal(false)} /> : null}
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="brand">
          <BrandLogo size={38} className="brand-logo-svg" />
          <div>
            <strong>Sar<span>MAudit</span></strong>
            <small>GLOBAL OPERATIONS</small>
          </div>
          <button type="button" className="mobile-close" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <div className="workspace-switch">
          <div className="workspace-symbol">G</div>
          <div>
            <small>WORKSPACE</small>
            <strong>Global Services</strong>
          </div>
          <ChevronDown size={16} />
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-label">{group.label}</span>
              {group.items.map(([label, Icon]) => (
                <button
                  type="button"
                  key={label}
                  className={`nav-item ${active === label ? 'selected' : ''}`}
                  aria-current={active === label ? 'page' : undefined}
                  onClick={() => navTo(label)}
                >
                  <Icon size={18} />
                  <span>{label}</span>
                  {label === 'Visits & Audits' && pendingReviews > 0 ? (
                    <b className="nav-count">{pendingReviews}</b>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon"><CircleHelp size={17} /></div>
            <strong>Need a hand?</strong>
            <p>Manage sites, assign field staff, and review audit proofs in real time.</p>
          </div>
          <button type="button" className="profile-switch" onClick={handleLogout} title="Sign out">
            <Avatar name={session.full_name} tone="peach" />
            <span>
              <strong>{session.full_name}</strong>
              <small>{roleLabel(session.role)}</small>
            </span>
            <LogOut size={17} />
          </button>
        </div>
      </aside>

      {menuOpen ? <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} /> : null}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <IconButton className="mobile-menu" label="Open navigation" onClick={() => setMenuOpen(true)}>
              <Menu size={20} />
            </IconButton>
            <div className="crumb">
              <span>Global Services</span>
              <ChevronRight size={14} />
              {detail ? (
                <>
                  <button type="button" className="crumb-link" onClick={closeVisitDrawer}>{active}</button>
                  <ChevronRight size={14} />
                  <strong>{detail.visit_code}</strong>
                </>
              ) : (
                <strong>{active}</strong>
              )}
            </div>
          </div>

          <div className="topbar-actions">
            <div className="searchbox">
              <Search size={16} />
              <input
                type="search"
                aria-label={`Search ${active}`}
                placeholder={`Search ${active.toLowerCase()}…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <span className="top-divider" />
            <div className="notif-wrap">
              <IconButton label="Notifications" onClick={() => setNotifOpen((v) => !v)}>
                <Bell size={18} />
                {pendingReviews > 0 ? <span className="notification-dot" /> : null}
              </IconButton>
              {notifOpen ? (
                <div className="notif-popover" role="region" aria-label="Operations alerts">
                  <div className="notif-head">
                    <strong>Operations Alerts</strong>
                    <button type="button" className="text-button" onClick={() => setNotifOpen(false)}>Close</button>
                  </div>
                  {pendingReviews > 0 ? (
                    <button type="button" className="notif-item" onClick={() => navTo('Visits & Audits')}>
                      <Clock3 size={16} />
                      <span>
                        <strong>{pendingReviews} audit{pendingReviews === 1 ? '' : 's'} awaiting review</strong>
                        <small>Open Visits & Audits to approve or escalate</small>
                      </span>
                    </button>
                  ) : (
                    <div className="notif-empty">All submitted audits have been reviewed.</div>
                  )}
                </div>
              ) : null}
            </div>
            <span className="header-avatar"><Avatar name={session.full_name} tone="peach" /></span>
          </div>
        </header>

        <div className="content">
          {pageError ? (
            <div className="api-error" role="alert">
              <ShieldAlert size={17} />
              <span>{pageError}</span>
              <button type="button" onClick={() => loadPage(active)}>Retry</button>
            </div>
          ) : null}
          {pageBusy ? <div className="page-progress"><span />Refreshing live data…</div> : null}

          {detail ? (
            <VisitDetailPage
              visit={detail}
              backLabel={active}
              exportBusy={exportBusy}
              onBack={closeVisitDrawer}
              onChange={reviewVisit}
              onExport={(fmt) => handleExportVisit(detail, fmt)}
            />
          ) : (
            <>
              {active === 'Dashboard' && (
                <Dashboard
                  dashboard={data.dashboard}
                  viewer={session.full_name}
                  visits={visits}
                  onNavigate={navTo}
                  onView={openVisit}
                  onAddSite={() => setModal({ type: 'site' })}
                  onRefresh={() => loadPage('Dashboard')}
                />
              )}

              {active === 'Sites' && (
                <SitesPage
                  sites={filteredSites}
                  assignments={assignments}
                  onAdd={() => setModal({ type: 'site' })}
                  onEdit={(site) => setModal({ type: 'site', data: site })}
                  onAssignSite={(site) => setModal({ type: 'assignment', preselectSiteId: site.id })}
                  onUnassignSite={(assignmentIds) => toggleAssignmentIds(assignmentIds, 'inactive')}
                />
              )}

              {active === 'Assignments' && (
                <AssignmentsPage
                  assignments={filteredAssignments}
                  allAssignments={assignments}
                  users={users}
                  sites={sites}
                  onAdd={(preselectUserId) => setModal({ type: 'assignment', preselectUserId })}
                  onToggleMany={(ids, nextStatus) => toggleAssignmentIds(ids, nextStatus)}
                />
              )}

              {active === 'Calendar' && (
                <CalendarPage
                  calendar={data.calendar}
                  sites={sites}
                  users={users}
                  query={query}
                  month={calendarMonth}
                  siteId={calendarSiteId}
                  userId={calendarUserId}
                  onFilterChange={async ({ month = calendarMonth, siteId = calendarSiteId, userId = calendarUserId }) => {
                    setCalendarMonth(month)
                    setCalendarSiteId(siteId)
                    setCalendarUserId(userId)
                    setPageBusy(true)
                    setPageError('')
                    try {
                      const params = new URLSearchParams({ month })
                      if (siteId !== 'all') params.set('site_id', String(siteId))
                      if (userId !== 'all') params.set('user_id', String(userId))
                      const calendar = await apiGet(`calendar?${params.toString()}`)
                      setData((current) => ({ ...current, calendar }))
                    } catch (error) {
                      setPageError(error.message || 'Could not load calendar data.')
                    } finally {
                      setPageBusy(false)
                    }
                  }}
                  onRefresh={() => loadPage('Calendar')}
                  onView={openVisit}
                />
              )}

              {active === 'Visits & Audits' && (
                <VisitsPage
                  visits={filteredVisits}
                  onView={openVisit}
                  onExport={exportCsv}
                  onRefresh={() => loadPage('Visits & Audits')}
                />
              )}

              {active === 'Reports' && (
                <ReportsPage
                  rows={data.reports}
                  from={reportFrom}
                  to={reportTo}
                  exportBusy={exportBusy}
                  onFrom={setReportFrom}
                  onTo={setReportTo}
                  onGenerate={() => loadPage('Reports')}
                  onExportCsv={exportCsv}
                  onExportAll={handleExportAllReports}
                  onExportRow={handleExportVisit}
                  onView={(row) => openVisit({ dbId: row.visit_id })}
                />
              )}

              {active === 'Customers' && (
                <MastersPage
                  kind="customer"
                  title="Customers"
                  icon={Building2}
                  items={filteredCustomers}
                  onToggle={(record) => changeMaster('customer', record)}
                  onAdd={() => setModal({ type: 'master', kind: 'customer' })}
                />
              )}

              {active === 'Banks' && (
                <MastersPage
                  kind="bank"
                  title="Banks"
                  icon={Landmark}
                  items={filteredBanks}
                  onToggle={(record) => changeMaster('bank', record)}
                  onAdd={() => setModal({ type: 'master', kind: 'bank' })}
                />
              )}

              {active === 'Users & Roles' && (
                <UsersPage
                  users={filteredUsers}
                  currentUserId={session.id}
                  onAdd={() => setModal({ type: 'user' })}
                  onToggle={async (user) => {
                    await apiPatch(`users/${user.id}`, {
                      activity_status: user.activity_status === 'active' ? 'inactive' : 'active',
                    })
                    notify('User status updated')
                    await loadPage('Users & Roles')
                  }}
                />
              )}

              {active === 'Checklist Setup' && (
                <ChecklistPage
                  questions={filteredChecklist}
                  onAdd={() => setModal({ type: 'question' })}
                  onToggle={async (question) => {
                    const nextStatus = question.activity_status === 'active' ? 'inactive' : 'active'
                    try {
                      await apiPatch(`checklist/${question.question_id}`, {
                        activity_status: nextStatus,
                      })
                      notify(nextStatus === 'active' ? 'Question activated for mobile audits' : 'Question deactivated')
                      await loadPage('Checklist Setup')
                    } catch (error) {
                      setPageError(error.message || 'Could not update checklist question status.')
                    }
                  }}
                />
              )}
            </>
          )}
        </div>

        <footer className="footer">
          <span>© 2026 Global SiteAudit</span>
          <span><i />Live data · {pageError ? 'Connection issue' : 'API connected'}</span>
          <button type="button" onClick={() => loadPage(active)}>Refresh data</button>
        </footer>
      </main>

      {modal ? (
        <DataModal
          modal={modal}
          sites={sites}
          assignments={assignments}
          users={users}
          customers={customers}
          banks={banks}
          onClose={() => setModal(null)}
          onSaveSite={saveSite}
          onSaveUser={saveUser}
          onSaveMaster={saveMaster}
          onSaveAssignment={saveAssignment}
          onSaveQuestion={saveQuestion}
        />
      ) : null}

      {toast ? <div className="toast" role="status"><Check size={17} />{toast}</div> : null}
    </div>
  )
}

function LoginPage({ onLogin, error }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    await onLogin(email, password)
    setBusy(false)
  }
  return (
    <main className="login-screen">
      <div className="login-brand">
        <BrandLogo size={46} className="brand-logo-svg" />
        <div><strong>Sar<span>MAudit</span></strong><small>GLOBAL OPERATIONS</small></div>
      </div>
      <form className="login-card" onSubmit={submit}>
        <div className="eyebrow">SECURE ADMIN ACCESS</div>
        <h1>Sign in to your workspace</h1>
        <p>Use your administrator or manager account to manage sites, assignments, and field operations.</p>
        <label className="field">
          <span>Work email</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error ? <div className="form-error">{error}</div> : null}
        <Button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in securely'} <ArrowRight size={16} />
        </Button>
        <div className="login-help"><ShieldAlert size={15} /> Accounts are created by your system administrator.</div>
      </form>
      <div className="login-footer">GLOBAL SERVICES · POWERED BY SAR</div>
    </main>
  )
}

function Dashboard({ dashboard, viewer, visits, onNavigate, onView, onAddSite, onRefresh }) {
  const summary = dashboard?.summary || {}
  const teamLocations = dashboard?.team_locations || []
  const stats = [
    ['Active sites', summary.active_sites || 0, 'Locations in service', MapPin, 'blue'],
    ['Visits today', summary.visits_today || 0, `${summary.completed_today || 0} submitted`, ClipboardCheck, 'mint'],
    ['Pending review', summary.pending_review || 0, 'Needs manager review', ShieldAlert, 'amber'],
    ['Field staff', summary.field_staff || 0, `${summary.on_duty || 0} on active visit`, Users, 'violet'],
  ]
  return (
    <>
      <div className="welcome-row">
        <div className="welcome-copy">
          <div className="date-line">
            <Sparkles size={14} />
            {new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase()}
            <span className="date-dot" />
            <span>Live operations</span>
          </div>
          <h1>Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, {viewer?.split(' ')[0] || 'team'}.</h1>
          <p>Current site coverage and field submissions from your workspace.</p>
        </div>
        <div className="welcome-actions">
          <Button kind="secondary" onClick={() => onNavigate('Reports')}><FileBarChart2 size={16} /> View reports</Button>
          <Button onClick={onAddSite}><Plus size={17} /> Add site</Button>
        </div>
      </div>

      <div className="stats-grid">
        {stats.map(([label, value, caption, Icon, color]) => (
          <div className="stat-card" key={label}>
            <span className={`stat-icon ${color}`}><Icon size={19} /></span>
            <span className="stat-label">{label}</span>
            <span className="stat-bottom">
              <strong>{value}</strong>
              <span className="stat-change">{caption}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="dashboard-grid">
        <section className="panel trend-panel">
          <div className="panel-heading">
            <div><div className="panel-kicker">LAST SEVEN DAYS</div><h2>Visit activity</h2></div>
            <span className="api-live"><i /> From audit records</span>
          </div>
          <WeeklyChart rows={dashboard?.weekly || []} />
        </section>

        <section className="panel compliance-panel">
          <div className="panel-heading">
            <div><div className="panel-kicker">QUALITY SCORE</div><h2>Audit compliance</h2></div>
            <Gauge size={20} color="#4e79c5" />
          </div>
          <div className="compliance-value">{summary.compliance ?? 0}<span>%</span></div>
          <p className="compliance-caption">Pass results across submitted checklist answers.</p>
          <div className="compliance-progress">
            <span style={{ width: `${Math.min(100, Number(summary.compliance || 0))}%` }} />
          </div>
          <button type="button" className="panel-link" onClick={() => onNavigate('Reports')}>
            Review audit results <ArrowRight size={15} />
          </button>
        </section>
      </div>

      <section className="panel team-locations-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-kicker">LIVE STAFF TRACKING</div>
            <h2>Field team locations</h2>
          </div>
          <div className="team-loc-head-actions">
            <span className="api-live"><i /> Auto-updates every 15s</span>
            <Button kind="secondary" className="small-button" onClick={onRefresh}>Refresh</Button>
          </div>
        </div>
        {teamLocations.length ? (
          <div className="team-loc-grid">
            {teamLocations.map((person) => {
              const hasCoords = person.last_latitude !== null && person.last_latitude !== undefined && person.last_longitude !== null && person.last_longitude !== undefined
              const live = isLocationLive(person.last_location_at)
              const activeSite = person.active_visit_site || person.last_site_id
              return (
                <div className="team-loc-card" key={person.id}>
                  <div className="team-loc-top">
                    <div className="person-cell">
                      <Avatar name={person.full_name} tone={live ? 'blue' : 'slate'} />
                      <span>
                        <strong>{person.full_name}</strong>
                        <small>{roleLabel(person.role)}{person.region ? ` · ${person.region}` : ''}</small>
                      </span>
                    </div>
                    <span className={`loc-freshness ${live ? 'live' : hasCoords ? 'stale' : 'none'}`}>
                      <i />{formatAgo(person.last_location_at)}
                    </span>
                  </div>
                  <div className="team-loc-meta">
                    <span>
                      <strong>{activeSite ? `Site: ${activeSite}` : 'No active site'}</strong>
                      <small>{Number(person.visits_done_today || 0)} completed today</small>
                    </span>
                    {hasCoords ? (
                      <a
                        className="map-link-btn"
                        href={mapUrl(person.last_latitude, person.last_longitude)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <MapPin size={14} /> Open Map
                      </a>
                    ) : (
                      <span className="muted small">Awaiting app GPS</span>
                    )}
                  </div>
                  {hasCoords ? (
                    <div className="team-loc-coords">
                      {Number(person.last_latitude).toFixed(5)}, {Number(person.last_longitude).toFixed(5)}
                      {person.last_accuracy ? ` (±${Math.round(Number(person.last_accuracy))}m)` : ''}
                      {person.last_location_at ? ` · ${dateTime(person.last_location_at)}` : ''}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : (
          <EmptyState title="No field staff users yet" copy="Create housekeeper or technician accounts to track live field locations." />
        )}
      </section>

      <section className="panel visits-panel live-visits">
        <div className="panel-heading">
          <div><div className="panel-kicker">LATEST FIELD ACTIVITY</div><h2>Recent site visits</h2></div>
          <button type="button" className="text-button" onClick={() => onNavigate('Visits & Audits')}>
            All visits <ArrowRight size={15} />
          </button>
        </div>
        {visits.length ? (
          <div className="table-wrap" tabIndex={0}>
            <VisitTable visits={visits.slice(0, 8)} onView={onView} />
          </div>
        ) : (
          <EmptyState title="No visits submitted yet" copy="Submitted field audits will appear here." />
        )}
      </section>
    </>
  )
}

function WeeklyChart({ rows }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - 6 + i)
    const key = d.toISOString().slice(0, 10)
    return {
      key,
      label: d.toLocaleDateString([], { weekday: 'short' }),
      ...(rows.find((row) => String(row.visit_date).slice(0, 10) === key) || {}),
    }
  })
  const max = Math.max(1, ...days.map((x) => Number(x.visits || 0)))
  return (
    <div className="weekly-chart">
      <div className="chart-legend">
        <span><i className="legend-blue" />Visits</span>
        <span><i className="legend-lilac" />Completed</span>
        <span className="chart-total">{days.reduce((sum, d) => sum + Number(d.visits || 0), 0)} visits</span>
      </div>
      <div className="weekly-bars">
        {days.map((d) => (
          <div className="week-day" key={d.key} title={`${d.label}: ${d.visits || 0} visits (${d.completed || 0} completed)`}>
            <div className="week-bar-stack">
              <i className="week-total" style={{ height: `${Math.max(4, (Number(d.visits || 0) / max) * 100)}%` }} />
              <i className="week-done" style={{ height: `${Math.max(4, (Number(d.completed || 0) / max) * 100)}%` }} />
            </div>
            <span>{d.label}</span>
          </div>
        ))}
      </div>
      {rows.length === 0 ? <div className="chart-empty">Visit activity will appear after the first field submission.</div> : null}
    </div>
  )
}

function isActiveAssignment(a) {
  if (a.activity_status !== 'active') return false
  if (a.ends_on && a.ends_on < today) return false
  return true
}

function SitesPage({ sites, assignments, onAdd, onEdit, onAssignSite, onUnassignSite }) {
  const [region, setRegion] = useState('All states')
  const [assignmentFilter, setAssignmentFilter] = useState('all')
  const states = [...new Set(sites.map((site) => site.state).filter(Boolean))]

  const assignmentsBySite = useMemo(() => {
    const map = new Map()
    for (const a of assignments) {
      if (!isActiveAssignment(a)) continue
      const key = Number(a.site_db_id ?? 0) || String(a.site_id)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(a)
    }
    return map
  }, [assignments])

  function getSiteAssignments(site) {
    return assignmentsBySite.get(Number(site.id)) || assignmentsBySite.get(String(site.site_id)) || []
  }

  const visible = sites.filter((site) => {
    if (region !== 'All states' && site.state !== region) return false
    const hasAssigned = getSiteAssignments(site).length > 0
    if (assignmentFilter === 'assigned') return hasAssigned
    if (assignmentFilter === 'unassigned') return !hasAssigned
    return true
  })

  const assignedCount = sites.filter((s) => getSiteAssignments(s).length > 0).length

  return (
    <>
      <PageTitle
        eyebrow="SITE DIRECTORY"
        title="Sites"
        description="Maintain client locations, bank links, and active field staff assignments."
        action={<Button onClick={onAdd}><Plus size={17} /> Add site</Button>}
      />
      <div className="mini-stats">
        <MiniStat label="Sites" value={sites.length} icon={MapPin} />
        <MiniStat label="Active" value={sites.filter((s) => s.activity_status === 'active').length} icon={CheckCheck} />
        <MiniStat label="Assigned" value={assignedCount} icon={ClipboardCheck} />
        <MiniStat label="Unassigned" value={Math.max(0, sites.length - assignedCount)} icon={ShieldAlert} warn />
      </div>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div>
            <strong>Location records</strong>
            <span className="count-chip">{visible.length}</span>
          </div>
          <div className="toolbar-actions">
            <label className="filter-select">
              <Users size={15} />
              <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)} aria-label="Filter by assignment">
                <option value="all">All assignments</option>
                <option value="assigned">Assigned only</option>
                <option value="unassigned">Unassigned only</option>
              </select>
              <ChevronDown size={14} />
            </label>
            <label className="filter-select">
              <Filter size={15} />
              <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Filter by state">
                <option>All states</option>
                {states.map((state) => <option key={state}>{state}</option>)}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
        </div>

        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>SITE</th>
                <th>CUSTOMER / BANK</th>
                <th>ADDRESS</th>
                <th>ASSIGNED STAFF</th>
                <th>STATUS</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((site) => {
                const siteAssignments = getSiteAssignments(site)
                const isAssigned = siteAssignments.length > 0
                return (
                  <tr key={site.id}>
                    <td>
                      <div className="site-cell">
                        <span className="site-pin"><MapPin size={16} /></span>
                        <span>
                          <strong>{site.site_id}</strong>
                          <small>{site.site_code} · {site.city}, {site.state}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="bank-cell">
                        <strong>{site.bank}</strong>
                        <small>{site.customer}</small>
                      </span>
                    </td>
                    <td className="address-cell">
                      <span>{site.address}</span>
                      {site.pincode ? <small>PIN {site.pincode}</small> : null}
                    </td>
                    <td>
                      {isAssigned ? (
                        <div className="assigned-cell-wrap">
                          <div className="assigned-pill-list">
                            {siteAssignments.map((a) => (
                              <span className="assigned-chip" key={a.id} title={`Since ${a.starts_on}${a.ends_on ? ` until ${a.ends_on}` : ''}`}>
                                <Avatar name={a.staff_name} size="small-avatar" />
                                <span>
                                  <strong>{a.staff_name}</strong>
                                  <small>{roleLabel(a.role)} · {a.starts_on}</small>
                                </span>
                              </span>
                            ))}
                          </div>
                          <button
                            type="button"
                            className="unassign-inline-btn"
                            onClick={() => onUnassignSite(siteAssignments.map((a) => a.id))}
                          >
                            Unassign
                          </button>
                        </div>
                      ) : (
                        <button type="button" className="assign-inline-btn" onClick={() => onAssignSite(site)}>
                          + Assign staff
                        </button>
                      )}
                    </td>
                    <td><Status>{site.activity_status}</Status></td>
                    <td>
                      <div className="row-actions">
                        {!isAssigned ? (
                          <IconButton label="Assign site" onClick={() => onAssignSite(site)}><Users size={16} /></IconButton>
                        ) : null}
                        <IconButton label="Edit site" onClick={() => onEdit(site)}><MoreHorizontal size={18} /></IconButton>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {visible.length === 0 ? <EmptyState title="No site records" copy="Create a site or change the filters above." /> : null}
        </div>
        <div className="table-pagination">
          <span>Showing <strong>{visible.length}</strong> live records</span>
        </div>
      </section>
    </>
  )
}

function MiniStat({ label, value, icon: Icon, warn = false }) {
  return (
    <div className="mini-stat">
      <span className={`mini-stat-icon ${warn ? 'warn' : ''}`}><Icon size={18} /></span>
      <span><small>{label}</small><strong>{value}</strong></span>
    </div>
  )
}

function AssignmentsPage({ assignments, allAssignments, users, sites, onAdd, onToggleMany }) {
  const PAGE_SIZE = 15
  const [statusFilter, setStatusFilter] = useState('active')
  const [selectedStaffId, setSelectedStaffId] = useState('all')
  const [staffSearch, setStaffSearch] = useState('')
  const [siteQuery, setSiteQuery] = useState('')
  const [stateFilter, setStateFilter] = useState('All states')
  const [page, setPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState([])

  const activeAll = useMemo(() => allAssignments.filter((a) => isActiveAssignment(a)), [allAssignments])
  const fieldStaff = useMemo(
    () => users.filter((u) => ['technician', 'housekeeper'].includes(u.role) && u.activity_status === 'active'),
    [users],
  )

  const staffSummary = useMemo(() => {
    const counts = new Map()
    for (const a of activeAll) {
      const uid = Number(a.user_id)
      counts.set(uid, (counts.get(uid) || 0) + 1)
    }
    const q = staffSearch.trim().toLowerCase()
    return fieldStaff
      .map((u) => ({ ...u, activeCount: counts.get(Number(u.id)) || 0 }))
      .filter((u) => !q || `${u.full_name} ${u.role} ${u.region || ''}`.toLowerCase().includes(q))
      .sort((a, b) => b.activeCount - a.activeCount || a.full_name.localeCompare(b.full_name))
  }, [fieldStaff, activeAll, staffSearch])

  const selectedStaff = useMemo(
    () => (selectedStaffId === 'all' ? null : fieldStaff.find((u) => Number(u.id) === Number(selectedStaffId)) || null),
    [selectedStaffId, fieldStaff],
  )

  const states = useMemo(
    () => [...new Set(assignments.map((a) => a.state).filter(Boolean))].sort(),
    [assignments],
  )

  const filteredRows = useMemo(() => {
    const q = siteQuery.trim().toLowerCase()
    return assignments.filter((a) => {
      if (selectedStaffId !== 'all' && Number(a.user_id) !== Number(selectedStaffId)) return false
      if (statusFilter !== 'all' && a.activity_status !== statusFilter) return false
      if (stateFilter !== 'All states' && a.state !== stateFilter) return false
      if (q && !`${a.site_id} ${a.site_code} ${a.city} ${a.state || ''} ${a.bank || ''} ${a.staff_name}`.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [assignments, selectedStaffId, statusFilter, stateFilter, siteQuery])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pageRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage],
  )

  useEffect(() => {
    setPage(1)
    setSelectedIds([])
  }, [selectedStaffId, statusFilter, stateFilter, siteQuery])

  const allPageSelected = pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id))
  const unassignedSitesCount = Math.max(
    0,
    sites.filter((s) => s.activity_status === 'active').length - new Set(activeAll.map((a) => Number(a.site_db_id ?? 0) || a.site_id)).size,
  )

  function toggleRow(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function toggleSelectPage() {
    if (allPageSelected) {
      const pageIdSet = new Set(pageRows.map((r) => r.id))
      setSelectedIds((prev) => prev.filter((id) => !pageIdSet.has(id)))
    } else {
      const merged = new Set([...selectedIds, ...pageRows.map((r) => r.id)])
      setSelectedIds([...merged])
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="FIELD OPERATIONS"
        title="Assignments"
        description="Manage site assignments at scale with staff rosters, filters, bulk actions, and pagination."
        action={
          <Button onClick={() => onAdd(selectedStaff ? selectedStaff.id : undefined)}>
            <Plus size={17} /> {selectedStaff ? `Assign sites to ${selectedStaff.full_name.split(' ')[0]}` : 'New assignment'}
          </Button>
        }
      />

      <div className="mini-stats">
        <MiniStat label="Active assignments" value={activeAll.length} icon={ClipboardCheck} />
        <MiniStat label="Field staff" value={fieldStaff.length} icon={Users} />
        <MiniStat label="Assigned sites" value={new Set(activeAll.map((a) => Number(a.site_db_id ?? 0) || a.site_id)).size} icon={MapPin} />
        <MiniStat label="Unassigned sites" value={unassignedSitesCount} icon={ShieldAlert} warn />
      </div>

      <div className="assignments-workspace">
        {/* Left: Staff Roster */}
        <aside className="panel roster-panel" aria-label="Field staff roster">
          <div className="roster-head">
            <div>
              <strong>Field staff</strong>
              <span className="count-chip">{fieldStaff.length}</span>
            </div>
            <input
              type="search"
              className="roster-search"
              placeholder="Filter staff…"
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
            />
          </div>

          <div className="roster-list">
            <button
              type="button"
              className={`roster-item ${selectedStaffId === 'all' ? 'selected' : ''}`}
              onClick={() => setSelectedStaffId('all')}
            >
              <span className="roster-all-badge"><Users size={15} /></span>
              <span className="roster-info">
                <strong>All field staff</strong>
                <small>View entire assignment register</small>
              </span>
              <span className="roster-count">{activeAll.length}</span>
            </button>

            {staffSummary.map((person) => (
              <button
                type="button"
                key={person.id}
                className={`roster-item ${Number(selectedStaffId) === Number(person.id) ? 'selected' : ''}`}
                onClick={() => setSelectedStaffId(Number(person.id))}
              >
                <Avatar name={person.full_name} size="small-avatar" />
                <span className="roster-info">
                  <strong>{person.full_name}</strong>
                  <small>{roleLabel(person.role)}{person.region ? ` · ${person.region}` : ''}</small>
                </span>
                <span className={`roster-count ${person.activeCount === 0 ? 'zero' : ''}`}>
                  {person.activeCount}
                </span>
              </button>
            ))}

            {staffSummary.length === 0 ? (
              <div className="roster-empty">No matching field staff.</div>
            ) : null}
          </div>
        </aside>

        {/* Right: Paginated Assigned Sites Table */}
        <section className="panel table-panel assignments-detail-panel">
          <div className="detail-banner">
            <div>
              <strong>{selectedStaff ? selectedStaff.full_name : 'All assigned sites'}</strong>
              <span className="muted small block">
                {selectedStaff
                  ? `${roleLabel(selectedStaff.role)}${selectedStaff.region ? ` · ${selectedStaff.region}` : ''} · ${filteredRows.length} matching record${filteredRows.length === 1 ? '' : 's'}`
                  : `Showing ${filteredRows.length} assignment record${filteredRows.length === 1 ? '' : 's'}`}
              </span>
            </div>
            {selectedStaff && statusFilter === 'active' && filteredRows.length > 0 ? (
              <Button
                kind="secondary"
                className="small-button"
                onClick={() => {
                  const ids = filteredRows.filter((r) => r.activity_status === 'active').map((r) => r.id)
                  if (ids.length) onToggleMany(ids, 'inactive')
                }}
              >
                Unassign all ({filteredRows.filter((r) => r.activity_status === 'active').length})
              </Button>
            ) : null}
          </div>

          <div className="table-toolbar">
            <div className="tabs">
              {[['active', 'Active'], ['inactive', 'Ended'], ['all', 'All']].map(([val, label]) => (
                <button type="button" key={val} className={statusFilter === val ? 'active' : ''} onClick={() => setStatusFilter(val)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="toolbar-actions">
              <div className="inline-search">
                <Search size={14} />
                <input
                  type="search"
                  placeholder="Search site ID, city, bank…"
                  value={siteQuery}
                  onChange={(e) => setSiteQuery(e.target.value)}
                />
              </div>
              {states.length > 0 ? (
                <label className="filter-select">
                  <Filter size={14} />
                  <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} aria-label="Filter by state">
                    <option>All states</option>
                    {states.map((st) => <option key={st}>{st}</option>)}
                  </select>
                  <ChevronDown size={14} />
                </label>
              ) : null}
            </div>
          </div>

          {selectedIds.length > 0 ? (
            <div className="bulk-action-bar">
              <span><strong>{selectedIds.length}</strong> selected</span>
              <div className="bulk-actions">
                <Button
                  kind="secondary"
                  className="small-button"
                  onClick={() => {
                    const targetStatus = statusFilter === 'inactive' ? 'active' : 'inactive'
                    onToggleMany(selectedIds, targetStatus)
                    setSelectedIds([])
                  }}
                >
                  {statusFilter === 'inactive' ? `Reassign selected (${selectedIds.length})` : `Unassign selected (${selectedIds.length})`}
                </Button>
                <button type="button" className="text-button" onClick={() => setSelectedIds([])}>
                  Clear selection
                </button>
              </div>
            </div>
          ) : null}

          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th className="checkbox-col">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allPageSelected}
                      onChange={toggleSelectPage}
                    />
                  </th>
                  <th>SITE</th>
                  <th>LOCATION / BANK</th>
                  {selectedStaffId === 'all' ? <th>FIELD STAFF</th> : null}
                  <th>DATES</th>
                  <th>STATUS</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pageRows.map((item) => (
                  <tr key={item.id} className={selectedIds.includes(item.id) ? 'row-selected' : ''}>
                    <td className="checkbox-col">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.site_id}`}
                        checked={selectedIds.includes(item.id)}
                        onChange={() => toggleRow(item.id)}
                      />
                    </td>
                    <td>
                      <div className="site-cell">
                        <span className="site-pin"><MapPin size={16} /></span>
                        <span>
                          <strong>{item.site_id}</strong>
                          <small>{item.site_code}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="bank-cell">
                        <strong>{[item.city, item.state].filter(Boolean).join(', ')}</strong>
                        <small>{item.bank || '—'}</small>
                      </span>
                    </td>
                    {selectedStaffId === 'all' ? (
                      <td>
                        <div className="person-cell">
                          <Avatar name={item.staff_name} size="small-avatar" />
                          <span>
                            <strong>{item.staff_name}</strong>
                            <small>{roleLabel(item.role)}</small>
                          </span>
                        </div>
                      </td>
                    ) : null}
                    <td>
                      <strong>{item.starts_on}</strong>
                      <small className="muted block">{item.ends_on ? `Until ${item.ends_on}` : 'Ongoing'}</small>
                    </td>
                    <td><Status>{item.activity_status}</Status></td>
                    <td>
                      <Button
                        kind="secondary"
                        className="small-button"
                        onClick={() => onToggleMany([item.id], item.activity_status === 'active' ? 'inactive' : 'active')}
                      >
                        {item.activity_status === 'active' ? 'Unassign' : 'Reassign'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pageRows.length === 0 ? (
              <EmptyState title="No assignments match" copy="Select another staff member, clear filters, or assign unassigned sites." />
            ) : null}
          </div>

          <div className="table-pagination">
            <span>
              Showing{' '}
              <strong>
                {filteredRows.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredRows.length)}
              </strong>{' '}
              of <strong>{filteredRows.length}</strong>
            </span>
            {totalPages > 1 ? (
              <div className="pager-controls">
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Prev</button>
                <span>Page {safePage} / {totalPages}</span>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next</button>
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </>
  )
}

function VisitsPage({ visits, onView, onExport, onRefresh }) {
  const [filter, setFilter] = useState('all')
  const filtered = filter === 'all'
    ? visits
    : visits.filter((v) =>
        filter === 'review'
          ? v.status === 'Needs review'
          : filter === 'in_progress'
            ? v.visit_status === 'in_progress'
            : v.status.toLowerCase() === filter,
      )
  return (
    <>
      <PageTitle
        eyebrow="FIELD AUDIT REVIEW"
        title="Visits & audits"
        description="Review live step progress, submitted checklists, GPS records, incidents and evidence."
        action={
          <>
            <Button kind="secondary" onClick={onRefresh}><Activity size={16} /> Refresh</Button>
            <Button kind="secondary" onClick={onExport}><Download size={16} /> Export CSV</Button>
          </>
        }
      />
      <div className="mini-stats">
        <MiniStat label="In progress (live)" value={visits.filter((v) => v.visit_status === 'in_progress').length} icon={Activity} />
        <MiniStat label="Submitted for review" value={visits.filter((v) => v.status === 'Needs review').length} icon={Clock3} warn />
        <MiniStat label="Approved" value={visits.filter((v) => v.status === 'Approved').length} icon={CheckCheck} />
        <MiniStat label="Escalated" value={visits.filter((v) => v.status === 'Escalated').length} icon={ShieldAlert} warn />
      </div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div className="tabs">
            {[['all', 'All'], ['in_progress', 'In progress'], ['review', 'Needs review'], ['approved', 'Approved'], ['escalated', 'Escalated']].map(([value, label]) => (
              <button type="button" key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <VisitTable visits={filtered} onView={onView} />
          {filtered.length === 0 ? <EmptyState title="No visits in this view" copy="Visits appear here after the field team submits an audit." /> : null}
        </div>
      </section>
    </>
  )
}

function VisitTable({ visits, onView }) {
  return (
    <table className="visits-table">
      <thead>
        <tr>
          <th>VISIT / SITE</th>
          <th>FIELD STAFF</th>
          <th>TIME</th>
          <th>RESULT</th>
          <th>STATUS</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {visits.map((v) => (
          <tr key={v.dbId} className="clickable-row" onClick={() => onView(v)}>
            <td><div className="visit-cell"><strong>{v.site}</strong><small>{v.bank} · {v.id}</small></div></td>
            <td><div className="person-cell"><Avatar name={v.person} size="small-avatar" /><span><strong>{v.person}</strong><small>{v.role}</small></span></div></td>
            <td><span className="time-cell">{v.time}</span></td>
            <td><strong>{v.score}</strong><small className="muted block">{v.flag || 'No failed checks'}</small></td>
            <td><Status>{v.status}</Status></td>
            <td><IconButton label="Open visit" onClick={(e) => { e.stopPropagation(); onView(v) }}><ArrowRight size={16} /></IconButton></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ReportsPage({ rows, from, to, exportBusy, onFrom, onTo, onGenerate, onExportCsv, onExportAll, onExportRow, onView }) {
  return (
    <>
      <PageTitle
        eyebrow="AUDIT REPORTS"
        title="Reports"
        description="Build a report from submitted visit and checklist records, including responses and evidence photos."
        action={
          <>
            <Button kind="secondary" onClick={onExportCsv} disabled={!rows.length}><Download size={16} /> CSV</Button>
            <Button kind="secondary" onClick={() => onExportAll('pdf')} disabled={!rows.length || !!exportBusy}>
              <FileText size={16} /> {exportBusy === 'pdf' ? 'Building PDF…' : 'Download PDF'}
            </Button>
            <Button onClick={() => onExportAll('pptx')} disabled={!rows.length || !!exportBusy}>
              <Presentation size={16} /> {exportBusy === 'pptx' ? 'Building PPTX…' : 'Download PPTX'}
            </Button>
          </>
        }
      />
      <section className="panel report-panel">
        <div className="report-filters report-filter-live">
          <label><span>From</span><input type="date" value={from} onChange={(e) => onFrom(e.target.value)} /></label>
          <label><span>To</span><input type="date" value={to} onChange={(e) => onTo(e.target.value)} /></label>
          <Button onClick={onGenerate}><Filter size={15} /> Generate report</Button>
          <span className="report-count">{rows.length} record{rows.length === 1 ? '' : 's'}</span>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr><th>SITE</th><th>CUSTOMER / BANK</th><th>AUDITOR</th><th>VISIT TIME</th><th>CHECKS</th><th>STATUS</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.visit_id} className="clickable-row" onClick={() => onView(row)}>
                  <td><strong>{row.site_id}</strong><small className="muted block">{row.city}, {row.state}</small></td>
                  <td><strong>{row.bank}</strong><small className="muted block">{row.customer}</small></td>
                  <td>{row.auditor_name}</td>
                  <td>{dateTime(row.check_in_at)}</td>
                  <td>{row.passed || 0} / {row.total_questions || 0}<small className="muted block">{row.failed || 0} failed</small></td>
                  <td><Status>{roleLabel(row.visit_status).replace('_', ' ')}</Status></td>
                  <td>
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <Button kind="secondary" className="small-button" disabled={!!exportBusy} onClick={() => onExportRow(row, 'pdf')}>
                        PDF
                      </Button>
                      <Button kind="secondary" className="small-button" disabled={!!exportBusy} onClick={() => onExportRow(row, 'pptx')}>
                        PPTX
                      </Button>
                      <IconButton label="Open full audit" onClick={() => onView(row)}><Eye size={16} /></IconButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <EmptyState title="No report records" copy="Choose a date range and generate a report." /> : null}
        </div>
      </section>
    </>
  )
}

function MastersPage({ kind, title, icon: Icon, items, onToggle, onAdd }) {
  const active = items.filter((item) => item.activity_status === 'active').length
  return (
    <>
      <PageTitle
        eyebrow="MASTER DATA"
        title={title}
        description="Records used to identify and organize site visits."
        action={<Button onClick={onAdd}><Plus size={17} /> Add {kind}</Button>}
      />
      <div className="master-summary">
        <div className="master-badge"><Icon size={21} /></div>
        <span><strong>{items.length}</strong><small>{title.toLowerCase()} records</small></span>
        <span className="master-note"><Check size={15} />{active} active</span>
      </div>
      <section className="panel table-panel">
        <div className="table-toolbar"><div><strong>{title} directory</strong><span className="count-chip">{items.length}</span></div></div>
        <div className="master-list">
          {items.map((item, index) => (
            <div className="master-row" key={item.id}>
              <span className={`master-icon tone-${index % 4}`}><Icon size={18} /></span>
              <span><strong>{item.name}</strong><small>Added {dateTime(item.created_at)}</small></span>
              <Status>{item.activity_status}</Status>
              <Button kind="secondary" className="small-button" onClick={() => onToggle(item)}>
                {item.activity_status === 'active' ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          ))}
          {items.length === 0 ? <EmptyState title={`No ${title.toLowerCase()} yet`} copy={`Add a ${kind} master before creating sites.`} /> : null}
        </div>
      </section>
    </>
  )
}

function UsersPage({ users, currentUserId, onAdd, onToggle }) {
  return (
    <>
      <PageTitle
        eyebrow="TEAM & ACCESS"
        title="Users & roles"
        description="Create and manage administrator, manager and field-staff accounts."
        action={<Button onClick={onAdd}><Plus size={17} /> Add user</Button>}
      />
      <div className="mini-stats">
        <MiniStat label="Total users" value={users.length} icon={Users} />
        <MiniStat label="Admins" value={users.filter((u) => u.role === 'admin' && u.activity_status === 'active').length} icon={ShieldAlert} />
        <MiniStat label="Managers" value={users.filter((u) => u.role === 'manager' && u.activity_status === 'active').length} icon={Building2} />
        <MiniStat label="Field staff" value={users.filter((u) => ['technician', 'housekeeper'].includes(u.role) && u.activity_status === 'active').length} icon={Wrench} />
      </div>
      <section className="panel table-panel">
        <div className="table-toolbar"><div><strong>Workspace users</strong><span className="count-chip">{users.length}</span></div></div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead><tr><th>USER</th><th>ROLE</th><th>REGION</th><th>PHONE</th><th>CURRENT LOCATION</th><th>STATUS</th><th /></tr></thead>
            <tbody>
              {users.map((user) => {
                const hasCoords = user.last_latitude !== null && user.last_latitude !== undefined && user.last_longitude !== null && user.last_longitude !== undefined
                const live = isLocationLive(user.last_location_at)
                return (
                  <tr key={user.id}>
                    <td><div className="person-cell"><Avatar name={user.full_name} /><span><strong>{user.full_name}</strong><small>{user.email}</small></span></div></td>
                    <td><span className={`role-pill ${user.role}`}>{roleLabel(user.role)}</span></td>
                    <td>{user.region || '—'}</td>
                    <td>{user.phone || '—'}</td>
                    <td>
                      {hasCoords ? (
                        <div className="user-loc-cell">
                          <span className={`loc-freshness ${live ? 'live' : 'stale'}`}>
                            <i />{formatAgo(user.last_location_at)}
                          </span>
                          <a
                            className="user-map-link"
                            href={mapUrl(user.last_latitude, user.last_longitude)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {Number(user.last_latitude).toFixed(4)}, {Number(user.last_longitude).toFixed(4)} ↗
                          </a>
                        </div>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td><Status>{user.activity_status}</Status></td>
                    <td>
                      <Button
                        kind="secondary"
                        className="small-button"
                        disabled={Number(user.id) === Number(currentUserId)}
                        onClick={() => onToggle(user)}
                      >
                        {user.activity_status === 'active' ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {users.length === 0 ? <EmptyState title="No users yet" copy="Create manager and field-staff accounts here." /> : null}
        </div>
      </section>
    </>
  )
}

function ChecklistPage({ questions, onAdd, onToggle }) {
  return (
    <>
      <PageTitle
        eyebrow="AUDIT CONFIGURATION"
        title="Checklist setup"
        description="The field app loads these active questions when a user signs in."
        action={<Button onClick={onAdd}><Plus size={17} /> Add question</Button>}
      />
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div><strong>ATM site inspection</strong><span className="count-chip">{questions.length}</span></div>
          <span className="muted small">Changes are saved to the API.</span>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead><tr><th>#</th><th>CATEGORY</th><th>QUESTION</th><th>RESPONSE</th><th>PHOTO PROOF</th><th>STATUS</th><th /></tr></thead>
            <tbody>
              {questions.map((question, index) => (
                <tr key={question.question_id}>
                  <td>{index + 1}</td>
                  <td>{question.category}</td>
                  <td><strong>{question.question_text}</strong></td>
                  <td>{question.response_type.replace('_', ' / ')}</td>
                  <td>{Number(question.photo_required) ? 'Required' : 'Optional'}</td>
                  <td><Status>{question.activity_status === 'inactive' ? 'Inactive' : 'Active'}</Status></td>
                  <td>
                    <Button kind="secondary" className="small-button" onClick={() => onToggle(question)}>
                      {question.activity_status === 'active' ? 'Deactivate' : 'Activate'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {questions.length === 0 ? <EmptyState title="Checklist not configured" copy="Add questions to the active checklist template." /> : null}
        </div>
      </section>
    </>
  )
}

function DataModal({ modal, sites, assignments = [], users, customers, banks, onClose, onSaveSite, onSaveUser, onSaveMaster, onSaveAssignment, onSaveQuestion }) {
  const [error, setError] = useState('')
  const [siteFilter, setSiteFilter] = useState('')
  const activeAssignmentBySite = useMemo(() => {
    const map = new Map()
    for (const a of assignments) {
      if (!isActiveAssignment(a)) continue
      const pk = Number(a.site_db_id ?? 0)
      if (pk) map.set(pk, a)
      if (a.site_id) map.set(String(a.site_id), a)
    }
    return map
  }, [assignments])

  function getActiveAssignmentForSite(site) {
    return activeAssignmentBySite.get(Number(site.id)) || activeAssignmentBySite.get(String(site.site_id)) || null
  }

  const [selectedSiteIds, setSelectedSiteIds] = useState(() => {
    if (!modal.preselectSiteId) return []
    const preId = Number(modal.preselectSiteId)
    const preSite = sites.find((s) => Number(s.id) === preId)
    if (preSite && getActiveAssignmentForSite(preSite)) return []
    return [preId]
  })
  const isSite = modal.type === 'site'
  const title = isSite
    ? (modal.data ? 'Edit site' : 'Create site')
    : modal.type === 'user'
      ? 'Create user'
      : modal.type === 'master'
        ? `Add ${modal.kind}`
        : modal.type === 'assignment'
          ? 'Assign sites'
          : 'Add checklist question'

  const activeSites = useMemo(() => sites.filter((s) => s.activity_status === 'active'), [sites])
  const matchingSites = useMemo(() => {
    const q = siteFilter.trim().toLowerCase()
    return q
      ? activeSites.filter((s) => `${s.site_id} ${s.city} ${s.state} ${s.bank}`.toLowerCase().includes(q))
      : activeSites
  }, [activeSites, siteFilter])
  const availableMatchingSites = useMemo(
    () => matchingSites.filter((s) => !getActiveAssignmentForSite(s)),
    [matchingSites, activeAssignmentBySite],
  )

  function toggleSiteId(id) {
    setSelectedSiteIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    const f = new FormData(e.currentTarget)
    const v = Object.fromEntries(f.entries())
    try {
      if (isSite) await onSaveSite({ ...v, id: modal.data?.id })
      else if (modal.type === 'user') await onSaveUser(v)
      else if (modal.type === 'master') await onSaveMaster(modal.kind, v.name)
      else if (modal.type === 'assignment') await onSaveAssignment({ ...v, site_ids: selectedSiteIds })
      else if (modal.type === 'question') await onSaveQuestion(v)
    } catch (err) {
      setError(err.message || 'Could not save this record.')
    }
  }

  const field = (name, label, opts = {}) => (
    <label className={`field ${opts.full ? 'full' : ''}`} key={name}>
      <span>{label}</span>
      {opts.options ? (
        <select name={name} defaultValue={opts.value || ''} required={opts.required !== false}>
          <option value="">Choose…</option>
          {opts.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : (
        <input
          name={name}
          type={opts.type || 'text'}
          defaultValue={opts.value || ''}
          placeholder={opts.placeholder || ''}
          required={!!opts.required}
          minLength={opts.minLength}
          maxLength={opts.maxLength}
        />
      )}
    </label>
  )

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()} aria-labelledby="modal-title">
        <div className="modal-heading">
          <div>
            <div className="panel-kicker">
              {isSite ? 'SITE DIRECTORY' : modal.type === 'user' ? 'TEAM & ACCESS' : modal.type === 'assignment' ? 'FIELD OPERATIONS' : modal.type === 'question' ? 'CHECKLIST' : 'MASTER DATA'}
            </div>
            <h2 id="modal-title">{title}</h2>
          </div>
          <IconButton label="Close" onClick={onClose}><X size={19} /></IconButton>
        </div>

        {isSite && (
          <div className="form-grid">
            {field('site_id', 'Site ID *', { value: modal.data?.site_id, required: true, placeholder: 'ATM-DEL-1189' })}
            {field('site_code', 'Site code *', { value: modal.data?.site_code, required: true, placeholder: 'DEL-1189' })}
            {field('customer_id', 'Customer *', {
              options: customers.filter((x) => x.activity_status === 'active').map((x) => ({ value: x.id, label: x.name })),
              value: modal.data?.customer_id,
              required: true,
            })}
            {field('bank_id', 'Bank *', {
              options: banks.filter((x) => x.activity_status === 'active').map((x) => ({ value: x.id, label: x.name })),
              value: modal.data?.bank_id,
              required: true,
            })}
            {field('city', 'City *', { value: modal.data?.city, required: true })}
            {field('state', 'State *', { value: modal.data?.state, required: true })}
            {field('pincode', 'Pincode', { value: modal.data?.pincode })}
            {field('address', 'Address *', { value: modal.data?.address, required: true, full: true })}
          </div>
        )}

        {modal.type === 'user' && (
          <div className="form-grid">
            {field('full_name', 'Full name *', { required: true })}
            {field('email', 'Work email *', { type: 'email', required: true })}
            {field('phone', 'Phone')}
            {field('region', 'Region')}
            {field('role', 'Role *', {
              options: ['admin', 'manager', 'housekeeper', 'technician'].map((x) => ({ value: x, label: roleLabel(x) })),
              required: true,
            })}
            {field('password', 'Temporary password *', {
              type: 'password',
              required: true,
              minLength: 8,
              full: true,
              placeholder: 'At least 8 characters',
            })}
            <p className="form-note full">
              <ShieldAlert size={15} /> Credentials are stored as a password hash. Share temporary credentials securely.
            </p>
          </div>
        )}

        {modal.type === 'master' && field('name', `${modal.kind === 'customer' ? 'Customer' : 'Bank'} name *`, { required: true, full: true })}

        {modal.type === 'assignment' && (
          <div className="form-grid">
            {field('user_id', 'Field staff *', {
              options: users
                .filter((u) => ['technician', 'housekeeper'].includes(u.role) && u.activity_status === 'active')
                .map((u) => ({ value: u.id, label: `${u.full_name} · ${roleLabel(u.role)}` })),
              value: modal.preselectUserId || '',
              required: true,
              full: true,
            })}
            <div className="field full">
              <div className="site-picker-head">
                <span>Sites to assign * ({selectedSiteIds.length} selected · {availableMatchingSites.length} unassigned)</span>
                <div className="site-picker-actions">
                  <button
                    type="button"
                    className="text-button"
                    disabled={availableMatchingSites.length === 0}
                    onClick={() => setSelectedSiteIds(availableMatchingSites.map((s) => Number(s.id)))}
                  >
                    Select unassigned
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setSelectedSiteIds([])}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <input
                type="search"
                className="site-picker-search"
                placeholder="Filter sites by ID, city, or bank…"
                value={siteFilter}
                onChange={(e) => setSiteFilter(e.target.value)}
              />
              <div className="site-checkboxes">
                {matchingSites.map((site) => {
                  const assignedTo = getActiveAssignmentForSite(site)
                  const checked = !assignedTo && selectedSiteIds.includes(Number(site.id))
                  return (
                    <label
                      key={site.id}
                      className={`site-check-row ${checked ? 'checked' : ''} ${assignedTo ? 'disabled' : ''}`}
                    >
                      <input
                        type="checkbox"
                        disabled={Boolean(assignedTo)}
                        checked={checked}
                        onChange={() => !assignedTo && toggleSiteId(Number(site.id))}
                      />
                      <span className="site-check-info">
                        <strong>{site.site_id}</strong>
                        <small>{site.city}, {site.state} · {site.bank}</small>
                      </span>
                      {assignedTo ? (
                        <span className="site-check-assigned">Assigned to {assignedTo.staff_name}</span>
                      ) : null}
                    </label>
                  )
                })}
                {matchingSites.length === 0 ? <div className="site-picker-empty">No active sites match your filter.</div> : null}
              </div>
            </div>
            {field('starts_on', 'Start date *', { type: 'date', required: true, value: today })}
            {field('ends_on', 'End date', { type: 'date' })}
          </div>
        )}

        {modal.type === 'question' && (
          <div className="form-grid">
            {field('category', 'Category *', { required: true })}
            {field('response_type', 'Response type *', {
              options: [['pass_fail', 'Pass / fail'], ['yes_no', 'Yes / no'], ['text', 'Text'], ['number', 'Number']].map(([value, label]) => ({ value, label })),
              required: true,
            })}
            {field('question_text', 'Question *', { required: true, full: true })}
            <label className="field full checkbox-field">
              <input name="photo_required" type="checkbox" />
              <span>Require a photo proof for this question</span>
            </label>
          </div>
        )}

        {error ? <div className="form-error">{error}</div> : null}
        <div className="modal-actions">
          <Button kind="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit">Save to server <ArrowRight size={15} /></Button>
        </div>
      </form>
    </div>
  )
}

function VisitDetailPage({ visit, backLabel, exportBusy, onBack, onChange, onExport }) {
  const [filter, setFilter] = useState('all')
  const [lightbox, setLightbox] = useState(null)

  const answers = visit.answers || []
  const evidence = visit.evidence || []
  const passedCount = answers.filter((a) => a.result === 'pass').length
  const failedCount = answers.filter((a) => a.result === 'fail').length
  const naCount = answers.filter((a) => a.result === 'not_applicable').length

  const visibleAnswers = answers.filter((answer) => {
    const hasPhoto = evidence.some((item) => Number(item.visit_answer_id) === Number(answer.id))
    if (filter === 'pass') return answer.result === 'pass'
    if (filter === 'fail') return answer.result === 'fail'
    if (filter === 'photos') return hasPhoto
    return true
  })

  const unlinkedEvidence = evidence.filter((item) => !item.visit_answer_id)

  return (
    <div className="audit-detail-page">
      <div className="audit-detail-topbar">
        <Button kind="secondary" onClick={onBack}>
          <ArrowLeft size={16} /> Back to {backLabel}
        </Button>
        <div className="audit-detail-actions">
          <Button kind="secondary" disabled={!!exportBusy} onClick={() => onExport('pdf')}>
            <FileText size={16} /> {exportBusy === 'pdf' ? 'Building PDF…' : 'Download PDF'}
          </Button>
          <Button kind="secondary" disabled={!!exportBusy} onClick={() => onExport('pptx')}>
            <Presentation size={16} /> {exportBusy === 'pptx' ? 'Building PPTX…' : 'Download PPTX'}
          </Button>
          {visit.visit_status === 'submitted' ? (
            <>
              <Button kind="secondary" onClick={() => onChange(visit, 'escalated')}>
                <ShieldAlert size={15} /> Escalate
              </Button>
              <Button onClick={() => onChange(visit, 'approved')}>
                <Check size={16} /> Approve audit
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <section className="panel audit-hero-card">
        <div className="audit-hero-head">
          <div>
            <div className="eyebrow">AUDIT RESPONSE · {visit.visit_code}</div>
            <h1>{visit.site_id}</h1>
            <p className="audit-hero-sub">
              <strong>{visit.bank}</strong>
              {visit.customer ? ` · ${visit.customer}` : ''}
              {' · '}
              {[visit.address, visit.city, visit.state].filter(Boolean).join(', ')}
            </p>
          </div>
          <Status>{visit.visit_status === 'submitted' ? 'Needs review' : roleLabel(visit.visit_status).replace('_', ' ')}</Status>
        </div>

        <div className="audit-meta-grid">
          <div className="audit-meta-box">
            <small>AUDITOR</small>
            <div className="person-cell">
              <Avatar name={visit.auditor_name} size="small-avatar" />
              <span>
                <strong>{visit.auditor_name}</strong>
                <small>Submitted {visit.submitted_at ? dateTime(visit.submitted_at) : 'In progress'}</small>
              </span>
            </div>
          </div>
          <div className="audit-meta-box">
            <small>CHECK-IN TIME & GPS</small>
            <strong>{dateTime(visit.check_in_at)}</strong>
            <span className="audit-gps">{visit.check_in_lat ?? '—'}, {visit.check_in_lng ?? '—'}</span>
          </div>
          <div className="audit-meta-box">
            <small>CHECK-OUT TIME & GPS</small>
            <strong>{visit.check_out_at ? dateTime(visit.check_out_at) : 'Not checked out yet'}</strong>
            <span className="audit-gps">{visit.check_out_lat ?? '—'}, {visit.check_out_lng ?? '—'}</span>
          </div>
          <div className="audit-meta-box">
            <small>CHECKLIST SUMMARY</small>
            <strong>{passedCount} Passed · {failedCount} Failed · {naCount} N/A</strong>
            <span className="audit-photos-count"><Camera size={13} /> {evidence.length} photo{evidence.length === 1 ? '' : 's'} attached</span>
          </div>
        </div>

        {visit.incident_reported ? (
          <div className="drawer-incident">
            <ShieldAlert size={18} />
            <span>
              <strong>Incident reported on site</strong>
              <small>{visit.incident_notes || 'No additional notes.'}</small>
            </span>
          </div>
        ) : null}

        {visit.review_notes ? (
          <div className="audit-review-box">
            <strong>Manager review notes{visit.reviewer_name ? ` (${visit.reviewer_name})` : ''}</strong>
            <p>{visit.review_notes}</p>
          </div>
        ) : null}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div>
            <strong>Checklist responses & evidence</strong>
            <span className="count-chip">{visibleAnswers.length}</span>
          </div>
          <div className="tabs">
            {[
              ['all', `All (${answers.length})`],
              ['pass', `Passed (${passedCount})`],
              ['fail', `Failed (${failedCount})`],
              ['photos', `With photos (${answers.filter((a) => evidence.some((e) => Number(e.visit_answer_id) === Number(a.id))).length})`],
            ].map(([key, label]) => (
              <button type="button" key={key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="audit-responses-grid">
          {visibleAnswers.map((answer, idx) => {
            const proofs = evidence.filter((item) => Number(item.visit_answer_id) === Number(answer.id))
            const tone = answer.result === 'pass' ? 'green' : answer.result === 'fail' ? 'red' : 'gray'
            return (
              <article className="response-card" key={answer.id}>
                <div className="response-card-head">
                  <span className="response-num">#{String(idx + 1).padStart(2, '0')} · {String(answer.category || 'Checklist').toUpperCase()}</span>
                  <span className={`status ${tone}`}><i />{roleLabel(answer.result || 'Pending').replace('_', ' ')}</span>
                </div>
                <h3>{answer.question_text}</h3>
                <div className="response-fields">
                  <div>
                    <small>RESPONSE</small>
                    <strong>{answer.answer_value || roleLabel(answer.result || '—')}</strong>
                  </div>
                  <div>
                    <small>NOTES</small>
                    <span>{answer.notes || '—'}</span>
                  </div>
                </div>

                {proofs.length > 0 ? (
                  <div className="response-photos">
                    {proofs.map((item) => {
                      const src = evidenceUrl(item.id)
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className="evidence-photo-card"
                          onClick={() => setLightbox({ src, title: answer.question_text, item })}
                          title="Click to enlarge photo"
                        >
                          <img src={src} alt={`Evidence for ${answer.question_text}`} loading="lazy" />
                          <span className="evidence-photo-meta">
                            <span>{item.captured_at ? dateTime(item.captured_at) : 'Captured'}</span>
                            <span>Click to enlarge</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="no-photo-tag">No photo attached</div>
                )}
              </article>
            )
          })}
          {visibleAnswers.length === 0 ? (
            <EmptyState title="No responses in this view" copy="Switch filter tabs above or wait for checklist answers to arrive." />
          ) : null}
        </div>

        {unlinkedEvidence.length > 0 ? (
          <div className="unlinked-evidence">
            <strong>Additional site photos ({unlinkedEvidence.length})</strong>
            <div className="response-photos">
              {unlinkedEvidence.map((item) => {
                const src = evidenceUrl(item.id)
                return (
                  <button
                    type="button"
                    key={item.id}
                    className="evidence-photo-card"
                    onClick={() => setLightbox({ src, title: `${visit.site_id} Photo`, item })}
                  >
                    <img src={src} alt="Site evidence" loading="lazy" />
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
      </section>

      {lightbox ? (
        <div className="modal-backdrop" onMouseDown={() => setLightbox(null)}>
          <div className="lightbox-dialog" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={lightbox.title}>
            <div className="lightbox-head">
              <div>
                <strong>{lightbox.title}</strong>
                <small className="muted block">
                  {lightbox.item.captured_at ? dateTime(lightbox.item.captured_at) : ''}
                  {lightbox.item.latitude ? ` · GPS ${Number(lightbox.item.latitude).toFixed(5)}, ${Number(lightbox.item.longitude).toFixed(5)}` : ''}
                </small>
              </div>
              <IconButton label="Close preview" onClick={() => setLightbox(null)}><X size={20} /></IconButton>
            </div>
            <img src={lightbox.src} alt={lightbox.title} className="lightbox-img" />
          </div>
        </div>
      ) : null}
    </div>
  )
}

function shiftCalendarMonth(monthKey, delta) {
  const [year, month] = monthKey.split('-').map(Number)
  const d = new Date(year, (month || 1) - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function formatCalendarMonth(monthKey) {
  const [year, month] = monthKey.split('-').map(Number)
  return new Date(year, (month || 1) - 1, 1).toLocaleDateString([], { month: 'long', year: 'numeric' })
}

function formatDayHeading(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString([], {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
  })
}

function isSiteScheduledOnDate(site, dateKey) {
  const start = site.starts_on || '0000-00-00'
  const end = site.ends_on || '9999-12-31'
  return dateKey >= start && dateKey <= end
}

function visitStatusBucket(visit) {
  if (!visit) return null
  if (visit.incident_reported && Number(visit.incident_reported) > 0) return 'alert'
  if (visit.visit_status === 'escalated') return 'alert'
  if (visit.visit_status === 'approved' || visit.visit_status === 'submitted') return 'done'
  if (visit.visit_status === 'in_progress') return 'progress'
  return 'due'
}

function CalendarPage({ calendar, sites, users, query, month, siteId, userId, onFilterChange, onRefresh, onView }) {
  const serverToday = calendar?.today || today
  const daysInMonth = Number(calendar?.days_in_month || new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate())
  const defaultSelected = serverToday.startsWith(month) ? serverToday : `${month}-01`
  const [selectedDate, setSelectedDate] = useState(defaultSelected)
  const [viewMode, setViewMode] = useState(siteId !== 'all' ? 'grid' : 'matrix')

  useEffect(() => {
    setSelectedDate(serverToday.startsWith(month) ? serverToday : `${month}-01`)
  }, [month, serverToday])

  useEffect(() => {
    if (siteId !== 'all') setViewMode('grid')
  }, [siteId])

  const queryLower = query.trim().toLowerCase()
  const calSites = (calendar?.sites || []).filter((site) => (
    !queryLower || `${site.site_id} ${site.city} ${site.bank} ${site.customer} ${site.assigned_staff_name || ''}`.toLowerCase().includes(queryLower)
  ))
  const calVisits = calendar?.visits || []

  const visitsBySiteDate = useMemo(() => {
    const map = new Map()
    calVisits.forEach((v) => {
      const key = `${v.site_db_id}:${v.visit_date}`
      const existing = map.get(key)
      // Prefer completed/latest visit when multiple audits happen for one site on one day
      if (!existing || (existing.visit_status === 'in_progress' && v.visit_status !== 'in_progress') || Number(v.id) > Number(existing.id)) {
        map.set(key, v)
      }
    })
    return map
  }, [calVisits])

  const dayColumns = useMemo(() => {
    const cols = []
    const [y, m] = month.split('-').map(Number)
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${month}-${String(d).padStart(2, '0')}`
      const weekday = new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short' })
      cols.push({ day: d, dateKey, weekday: weekday.slice(0, 2) })
    }
    return cols
  }, [month, daysInMonth])

  const leadingEmptyDays = useMemo(() => {
    const [y, m] = month.split('-').map(Number)
    return new Date(y, m - 1, 1).getDay()
  }, [month])

  const todayStats = useMemo(() => {
    let scheduled = 0
    let done = 0
    let inProgress = 0
    calSites.forEach((site) => {
      const v = visitsBySiteDate.get(`${site.id}:${serverToday}`)
      const activeToday = isSiteScheduledOnDate(site, serverToday) || Boolean(v)
      if (!activeToday) return
      scheduled += 1
      if (v) {
        if (v.visit_status === 'in_progress') inProgress += 1
        else done += 1
      }
    })
    return {
      totalSites: calSites.length,
      scheduled,
      done,
      inProgress,
      pending: Math.max(0, scheduled - done - inProgress),
    }
  }, [calSites, visitsBySiteDate, serverToday])

  const selectedDayRows = useMemo(() => {
    const rows = []
    calSites.forEach((site) => {
      const v = visitsBySiteDate.get(`${site.id}:${selectedDate}`)
      const scheduled = isSiteScheduledOnDate(site, selectedDate)
      if (!scheduled && !v) return
      rows.push({ site, visit: v || null, scheduled })
    })
    // Also surface visits on selectedDate whose site wasn't in filtered assignment window (e.g. historic visit after unassign)
    const seenSiteIds = new Set(rows.map((r) => Number(r.site.id)))
    calVisits
      .filter((v) => v.visit_date === selectedDate && !seenSiteIds.has(Number(v.site_db_id)))
      .forEach((v) => {
        if (queryLower && !`${v.site_id} ${v.city} ${v.bank} ${v.auditor_name || ''}`.toLowerCase().includes(queryLower)) return
        rows.push({
          site: {
            id: v.site_db_id,
            site_id: v.site_id,
            city: v.city,
            bank: v.bank,
            assigned_staff_name: v.auditor_name,
          },
          visit: v,
          scheduled: false,
        })
      })
    rows.sort((a, b) => {
      const rank = (r) => {
        if (!r.visit) return 1
        if (r.visit.visit_status === 'in_progress') return 0
        return 2
      }
      return rank(a) - rank(b) || String(a.site.site_id).localeCompare(String(b.site.site_id))
    })
    return rows
  }, [calSites, calVisits, visitsBySiteDate, selectedDate, queryLower])

  const fieldUsers = useMemo(
    () => (users || []).filter((u) => u.role === 'housekeeper' || u.role === 'technician'),
    [users],
  )
  const focusedSite = siteId !== 'all' ? calSites.find((s) => String(s.id) === String(siteId)) || null : null

  return (
    <div className="cal-page">
      <PageTitle
        eyebrow="Daily schedule"
        title="Site activity calendar"
        description="Track daily site coverage, finished audits, and pending visits across each month."
        action={(
          <Button kind="secondary" onClick={onRefresh}>Refresh</Button>
        )}
      />

      <div className="mini-stats">
        <MiniStat label="Sites in view" value={todayStats.totalSites} icon={MapPin} />
        <MiniStat label="Due today" value={todayStats.scheduled} icon={CalendarDays} />
        <MiniStat label="Done today" value={todayStats.done} icon={CheckCheck} />
        <MiniStat label="Pending today" value={todayStats.pending + todayStats.inProgress} icon={Clock3} warn={todayStats.pending + todayStats.inProgress > 0} />
      </div>

      <section className="panel cal-toolbar-panel">
        <div className="cal-toolbar">
          <div className="cal-month-nav">
            <IconButton label="Previous month" onClick={() => onFilterChange({ month: shiftCalendarMonth(month, -1) })}>
              <ChevronLeft size={18} />
            </IconButton>
            <strong className="cal-month-title">{formatCalendarMonth(month)}</strong>
            <IconButton label="Next month" onClick={() => onFilterChange({ month: shiftCalendarMonth(month, 1) })}>
              <ChevronRight size={18} />
            </IconButton>
            <Button
              kind="secondary"
              className="cal-today-btn"
              onClick={() => {
                const todayMonth = serverToday.slice(0, 7)
                if (todayMonth !== month) onFilterChange({ month: todayMonth })
                setSelectedDate(serverToday)
              }}
            >
              Today
            </Button>
          </div>

          <div className="cal-filters">
            <label className="filter-select">
              <MapPin size={15} />
              <select
                aria-label="Filter by site"
                value={siteId}
                onChange={(e) => {
                  const nextSite = e.target.value
                  onFilterChange({ siteId: nextSite })
                  if (nextSite === 'all') setViewMode('matrix')
                  else setViewMode('grid')
                }}
              >
                <option value="all">All assigned sites</option>
                {sites.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.site_id} · {s.city}</option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>

            <label className="filter-select">
              <Users size={15} />
              <select
                aria-label="Filter by field staff"
                value={userId}
                onChange={(e) => onFilterChange({ userId: e.target.value })}
              >
                <option value="all">All field staff</option>
                {fieldUsers.map((u) => (
                  <option key={u.id} value={String(u.id)}>{u.full_name}</option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>

            <div className="cal-segmented" role="tablist" aria-label="Calendar layout">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'matrix'}
                className={viewMode === 'matrix' ? 'active' : ''}
                onClick={() => setViewMode('matrix')}
              >
                Site matrix
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'grid'}
                className={viewMode === 'grid' ? 'active' : ''}
                onClick={() => setViewMode('grid')}
              >
                Month grid
              </button>
            </div>
          </div>
        </div>

        <div className="cal-legend">
          <span><i className="cal-dot done" /> Done / Submitted</span>
          <span><i className="cal-dot progress" /> In progress</span>
          <span><i className="cal-dot alert" /> Incident / Escalated</span>
          <span><i className="cal-dot due" /> Scheduled (pending)</span>
          <span><i className="cal-dot off" /> Not scheduled</span>
        </div>
      </section>

      {viewMode === 'matrix' ? (
        <section className="panel table-panel">
          <div className="table-toolbar">
            <div>
              <strong>Site × Day matrix</strong>
              <span className="count-chip">{calSites.length}</span>
            </div>
            <span className="cal-selected-chip">Selected: {formatDayHeading(selectedDate)}</span>
          </div>
          {calSites.length > 0 ? (
            <div className="table-wrap cal-matrix-wrap" tabIndex={0}>
              <table className="cal-matrix-table">
                <thead>
                  <tr>
                    <th className="cal-sticky-col">SITE</th>
                    {dayColumns.map((col) => {
                      const isToday = col.dateKey === serverToday
                      const isSelected = col.dateKey === selectedDate
                      return (
                        <th
                          key={col.dateKey}
                          className={`cal-day-th ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                        >
                          <button type="button" className="cal-th-btn" onClick={() => setSelectedDate(col.dateKey)}>
                            <span>{col.weekday}</span>
                            <strong>{col.day}</strong>
                          </button>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {calSites.map((site) => (
                    <tr key={site.id}>
                      <th className="cal-sticky-col cal-site-cell" scope="row">
                        <button
                          type="button"
                          className="cal-site-link"
                          onClick={() => {
                            onFilterChange({ siteId: String(site.id) })
                            setViewMode('grid')
                          }}
                          title="Open single-site monthly grid"
                        >
                          <strong>{site.site_id}</strong>
                          <small>{site.city} · {site.assigned_staff_name || 'Unassigned'}</small>
                        </button>
                      </th>
                      {dayColumns.map((col) => {
                        const visit = visitsBySiteDate.get(`${site.id}:${col.dateKey}`)
                        const scheduled = isSiteScheduledOnDate(site, col.dateKey)
                        const bucket = visit ? visitStatusBucket(visit) : (scheduled ? 'due' : 'off')
                        const isToday = col.dateKey === serverToday
                        const isSelected = col.dateKey === selectedDate
                        const symbol = bucket === 'done' ? '✓'
                          : bucket === 'progress' ? '◐'
                            : bucket === 'alert' ? '!'
                              : bucket === 'due' ? '·'
                                : ''
                        const title = visit
                          ? `${site.site_id} (${col.dateKey}): ${visit.visit_status.replace('_', ' ')} by ${visit.auditor_name} (${visit.passed || 0}/${visit.answered || visit.total_questions || 0})`
                          : scheduled
                            ? `${site.site_id} (${col.dateKey}): Scheduled (${site.assigned_staff_name || 'Assigned'})`
                            : `${site.site_id} (${col.dateKey}): Not scheduled`
                        return (
                          <td
                            key={col.dateKey}
                            className={`cal-matrix-td ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                          >
                            <button
                              type="button"
                              className={`cal-cell-pill ${bucket}`}
                              title={title}
                              aria-label={title}
                              onClick={() => setSelectedDate(col.dateKey)}
                            >
                              {symbol}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No assigned sites in this view"
              copy="Assign active sites to field staff or clear your search/staff filter."
            />
          )}
        </section>
      ) : (
        <section className="panel cal-grid-panel">
          <div className="cal-panel-head">
            <div>
              <h2>{focusedSite ? `${focusedSite.site_id} · ${focusedSite.city}` : 'Monthly site overview'}</h2>
              <span>
                {focusedSite
                  ? `${focusedSite.bank} · Assigned to ${focusedSite.assigned_staff_name || 'Unassigned'}`
                  : `${calSites.length} sites scheduled across ${formatCalendarMonth(month)}`}
              </span>
            </div>
            {focusedSite ? (
              <Button kind="secondary" className="cal-today-btn" onClick={() => { onFilterChange({ siteId: 'all' }); setViewMode('matrix') }}>
                Show all sites matrix
              </Button>
            ) : null}
          </div>

          <div className="cal-grid-weekdays">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="cal-grid-weekday">{d}</div>
            ))}
          </div>

          <div className="cal-month-grid">
            {Array.from({ length: leadingEmptyDays }).map((_, idx) => (
              <div key={`pad-${idx}`} className="cal-day-tile pad" aria-hidden="true" />
            ))}

            {dayColumns.map((col) => {
              const isToday = col.dateKey === serverToday
              const isSelected = col.dateKey === selectedDate

              if (focusedSite) {
                const visit = visitsBySiteDate.get(`${focusedSite.id}:${col.dateKey}`)
                const scheduled = isSiteScheduledOnDate(focusedSite, col.dateKey)
                const bucket = visit ? visitStatusBucket(visit) : (scheduled ? 'due' : 'off')
                return (
                  <div
                    key={col.dateKey}
                    className={`cal-day-tile ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${bucket === 'off' ? 'is-off' : ''}`}
                    onClick={() => setSelectedDate(col.dateKey)}
                  >
                    <div className="cal-tile-head">
                      <strong>{col.day}</strong>
                      {isToday ? <span className="cal-today-tag">Today</span> : null}
                    </div>
                    {visit ? (
                      <button
                        type="button"
                        className={`cal-tile-chip ${bucket}`}
                        onClick={(e) => { e.stopPropagation(); onView({ dbId: visit.id }) }}
                      >
                        <strong>{visit.visit_status === 'in_progress' ? 'In progress' : roleLabel(visit.visit_status)}</strong>
                        <small>{visit.passed || 0}/{visit.answered || visit.total_questions || 0} · {visit.auditor_name}</small>
                      </button>
                    ) : scheduled ? (
                      <span className="cal-tile-due">Due · {focusedSite.assigned_staff_name || 'Assigned'}</span>
                    ) : (
                      <span className="cal-tile-off">Off schedule</span>
                    )}
                  </div>
                )
              }

              const dayVisits = calVisits.filter((v) => v.visit_date === col.dateKey)
              const scheduledSites = calSites.filter((s) => isSiteScheduledOnDate(s, col.dateKey))
              const doneCount = dayVisits.filter((v) => v.visit_status !== 'in_progress').length
              const activeCount = dayVisits.filter((v) => v.visit_status === 'in_progress').length

              return (
                <div
                  key={col.dateKey}
                  className={`cal-day-tile ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => setSelectedDate(col.dateKey)}
                >
                  <div className="cal-tile-head">
                    <strong>{col.day}</strong>
                    {scheduledSites.length > 0 ? (
                      <span className={`cal-count-pill ${doneCount >= scheduledSites.length ? 'complete' : ''}`}>
                        {doneCount}/{scheduledSites.length}
                      </span>
                    ) : null}
                  </div>
                  <div className="cal-tile-list">
                    {dayVisits.slice(0, 2).map((v) => (
                      <button
                        type="button"
                        key={v.id}
                        className={`cal-mini-chip ${visitStatusBucket(v)}`}
                        onClick={(e) => { e.stopPropagation(); onView({ dbId: v.id }) }}
                      >
                        {v.site_id}
                      </button>
                    ))}
                    {dayVisits.length > 2 ? (
                      <small className="cal-more-note">+{dayVisits.length - 2} more</small>
                    ) : activeCount === 0 && dayVisits.length === 0 && scheduledSites.length > 0 ? (
                      <small className="cal-more-note">{scheduledSites.length} scheduled</small>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section className="panel cal-day-panel">
        <div className="cal-panel-head">
          <div>
            <h2>Activity on {formatDayHeading(selectedDate)}</h2>
            <span>{selectedDayRows.length} site{selectedDayRows.length === 1 ? '' : 's'} scheduled or visited</span>
          </div>
          {selectedDate === serverToday ? <span className="cal-selected-chip today">Today</span> : null}
        </div>

        {selectedDayRows.length > 0 ? (
          <div className="cal-day-cards">
            {selectedDayRows.map(({ site, visit }) => {
              const bucket = visit ? visitStatusBucket(visit) : 'due'
              const statusText = visit
                ? (visit.visit_status === 'in_progress'
                  ? `In progress (${visit.answered || 0}/${visit.total_questions || 0})`
                  : `${roleLabel(visit.visit_status)} · ${visit.passed || 0}/${visit.answered || visit.total_questions || 0} passed`)
                : 'Scheduled · pending visit'
              return (
                <div className="cal-day-item" key={`${site.id}-${visit?.id || 'pending'}`}>
                  <div className="cal-day-item-main">
                    <span className={`cal-dot lg ${bucket}`} />
                    <div>
                      <strong>{site.site_id} · {site.city}</strong>
                      <small className="muted block">
                        {site.bank}{site.assigned_staff_name || visit?.auditor_name ? ` · ${visit?.auditor_name || site.assigned_staff_name}` : ''}
                        {visit?.check_in_at ? ` · ${time(visit.check_in_at)}` : ''}
                      </small>
                    </div>
                  </div>
                  <div className="cal-day-item-right">
                    <Status>{visit ? (visit.visit_status === 'submitted' ? 'Needs review' : roleLabel(visit.visit_status).replace('_', ' ')) : 'Pending'}</Status>
                    <span className="cal-day-score">{statusText}</span>
                    {visit ? (
                      <Button kind="secondary" className="cal-today-btn" onClick={() => onView({ dbId: visit.id })}>
                        <Eye size={14} /> View audit
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <EmptyState
            title="No site activity for this day"
            copy="Pick another date in the calendar above or assign sites covering this date."
          />
        )}
      </section>
    </div>
  )
}
