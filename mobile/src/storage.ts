import { Directory, File, Paths } from 'expo-file-system'
import * as SQLite from 'expo-sqlite'
import type { AppNotification, AuditQuestion, Site, SiteAssignment, VisitDraft } from './data'

let database: SQLite.SQLiteDatabase | null = null

export async function getDatabase() {
  if (!database) {
    database = await SQLite.openDatabaseAsync('sarmaudit-field.db')
    await database.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS visit_drafts (
        local_id TEXT PRIMARY KEY NOT NULL,
        server_visit_id INTEGER,
        status TEXT NOT NULL,
        draft_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cached_sites (
        id INTEGER PRIMARY KEY NOT NULL,
        site_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cached_assignments (
        id INTEGER PRIMARY KEY NOT NULL,
        assignment_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cached_questions (
        id INTEGER PRIMARY KEY NOT NULL,
        question_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY NOT NULL,
        notification_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
  }
  return database
}

export async function saveDraft(draft: VisitDraft) {
  const db = await getDatabase()
  const updated = { ...draft, lastSavedAt: draft.lastSavedAt || new Date().toISOString() }
  await db.runAsync(
    'INSERT INTO visit_drafts (local_id,server_visit_id,status,draft_json,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(local_id) DO UPDATE SET server_visit_id=excluded.server_visit_id,status=excluded.status,draft_json=excluded.draft_json,updated_at=excluded.updated_at',
    updated.localId,
    updated.serverVisitId ?? null,
    updated.status,
    JSON.stringify(updated),
    new Date().toISOString(),
  )
}

export async function loadDrafts(): Promise<VisitDraft[]> {
  const db = await getDatabase()
  const rows = await db.getAllAsync<{ draft_json: string }>('SELECT draft_json FROM visit_drafts ORDER BY updated_at DESC')
  return rows.map((row) => JSON.parse(row.draft_json) as VisitDraft)
}

export async function deleteDraft(localId: string) {
  const db = await getDatabase()
  await db.runAsync('DELETE FROM visit_drafts WHERE local_id = ?', localId)
}

export async function saveCache(sites: Site[], questions: AuditQuestion[], assignments: SiteAssignment[] = []) {
  const db = await getDatabase()
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM cached_sites')
    await db.runAsync('DELETE FROM cached_questions')
    await db.runAsync('DELETE FROM cached_assignments')
    for (const site of sites) {
      await db.runAsync('INSERT OR REPLACE INTO cached_sites (id,site_json) VALUES (?,?)', site.id, JSON.stringify(site))
    }
    for (const question of questions) {
      await db.runAsync('INSERT OR REPLACE INTO cached_questions (id,question_json) VALUES (?,?)', question.id, JSON.stringify(question))
    }
    for (const assignment of assignments) {
      await db.runAsync('INSERT OR REPLACE INTO cached_assignments (id,assignment_json) VALUES (?,?)', assignment.id, JSON.stringify(assignment))
    }
  })
}

export async function loadCache() {
  const db = await getDatabase()
  const [sites, questions, assignments] = await Promise.all([
    db.getAllAsync<{ site_json: string }>('SELECT site_json FROM cached_sites ORDER BY id'),
    db.getAllAsync<{ question_json: string }>('SELECT question_json FROM cached_questions ORDER BY id'),
    db.getAllAsync<{ assignment_json: string }>('SELECT assignment_json FROM cached_assignments ORDER BY id'),
  ])
  return {
    sites: sites.map((row) => JSON.parse(row.site_json) as Site),
    questions: questions.map((row) => JSON.parse(row.question_json) as AuditQuestion),
    assignments: assignments.map((row) => JSON.parse(row.assignment_json) as SiteAssignment),
  }
}

export async function loadNotifications(): Promise<AppNotification[]> {
  const db = await getDatabase()
  const rows = await db.getAllAsync<{ notification_json: string }>('SELECT notification_json FROM notifications ORDER BY created_at DESC LIMIT 100')
  return rows.map((row) => JSON.parse(row.notification_json) as AppNotification)
}

export async function saveNotification(notification: AppNotification) {
  const db = await getDatabase()
  await db.runAsync(
    'INSERT OR REPLACE INTO notifications (id,notification_json,created_at) VALUES (?,?,?)',
    notification.id,
    JSON.stringify(notification),
    notification.createdAt,
  )
}

export async function markAllNotificationsRead() {
  const db = await getDatabase()
  const list = await loadNotifications()
  await db.withTransactionAsync(async () => {
    for (const item of list) {
      if (!item.read) {
        const updated: AppNotification = { ...item, read: true }
        await db.runAsync(
          'INSERT OR REPLACE INTO notifications (id,notification_json,created_at) VALUES (?,?,?)',
          updated.id,
          JSON.stringify(updated),
          updated.createdAt,
        )
      }
    }
  })
}

export async function clearNotifications() {
  const db = await getDatabase()
  await db.runAsync('DELETE FROM notifications')
}

export async function keepProof(uri: string, localId: string, questionId: number) {
  const directory = new Directory(Paths.document, 'sarmaudit-evidence')
  directory.create({ intermediates: true, idempotent: true })
  const extension = uri.toLowerCase().includes('.png') ? 'png' : 'jpg'
  const destination = new File(directory, `${localId}_${questionId}_${Date.now()}.${extension}`)
  await new File(uri).copy(destination)
  return destination.uri
}
