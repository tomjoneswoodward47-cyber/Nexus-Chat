// System notifications: admin-authored, app-wide announcements (app version
// updates, planned maintenance, security notices). Members read published items
// and keep their own read state so the app can badge what is new. Supabase is
// the production default (see AGENTS.md), so this is backed by the
// system_notifications / system_notification_reads tables with realtime sync.

import { supabase, isSupabaseConfigured } from './supabase'

const NOTIFICATION_COLUMNS =
  'id, title, body, category, level, cta_label, cta_url, is_published, published_at, created_at, updated_at'

// Bounds match the database check constraints so the client never sends a
// payload the schema will reject.
export const NOTIFICATION_TITLE_MAX = 160
export const NOTIFICATION_BODY_MAX = 6000
export const NOTIFICATION_CTA_LABEL_MAX = 80
export const NOTIFICATION_CTA_URL_MAX = 500

export const NOTIFICATION_CATEGORIES = [
  { id: 'announcement', label: 'Announcement' },
  { id: 'update', label: 'App update' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'security', label: 'Security' },
  { id: 'general', label: 'General' },
]

export const NOTIFICATION_LEVELS = [
  { id: 'info', label: 'Info' },
  { id: 'success', label: 'Success' },
  { id: 'warning', label: 'Warning' },
  { id: 'critical', label: 'Critical' },
]

const CATEGORY_IDS = new Set(NOTIFICATION_CATEGORIES.map((entry) => entry.id))
const LEVEL_IDS = new Set(NOTIFICATION_LEVELS.map((entry) => entry.id))

export function isSystemNotificationsAvailable() {
  return Boolean(supabase && isSupabaseConfigured())
}

function requireSupabase() {
  if (!supabase) throw new Error('System notifications are unavailable because the database is not connected.')
}

// Only same-origin paths and absolute http(s) links are offered as calls to
// action, so an operator cannot smuggle a `javascript:` URL into the app.
export function isSafeNotificationUrl(url) {
  if (!url) return false
  const value = String(url).trim()
  if (!value) return false
  if (value.startsWith('/') && !value.startsWith('//')) return true
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function normalizeNotification(row) {
  if (!row) return null
  const category = CATEGORY_IDS.has(row.category) ? row.category : 'announcement'
  const level = LEVEL_IDS.has(row.level) ? row.level : 'info'
  const ctaUrl = isSafeNotificationUrl(row.cta_url) ? row.cta_url : ''
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : '',
    body: typeof row.body === 'string' ? row.body : '',
    category,
    level,
    ctaLabel: ctaUrl ? (row.cta_label || 'Learn more') : '',
    ctaUrl,
    isPublished: row.is_published !== false,
    publishedAt: row.published_at || row.created_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  }
}

export async function listSystemNotifications({ includeUnpublished = false } = {}) {
  requireSupabase()
  let query = supabase.from('system_notifications').select(NOTIFICATION_COLUMNS)
  if (!includeUnpublished) query = query.eq('is_published', true)
  const { data, error } = await query.order('published_at', { ascending: false }).limit(200)
  if (error) throw error
  return (data || []).map(normalizeNotification).filter(Boolean)
}

export async function listNotificationReads(userId) {
  if (!supabase || !userId) return new Set()
  const { data, error } = await supabase
    .from('system_notification_reads')
    .select('notification_id')
    .eq('user_id', userId)
  if (error) throw error
  return new Set((data || []).map((row) => row.notification_id))
}

export async function markNotificationRead({ userId, notificationId }) {
  requireSupabase()
  if (!userId || !notificationId) return
  const { error } = await supabase
    .from('system_notification_reads')
    .upsert(
      { notification_id: notificationId, user_id: userId, read_at: new Date().toISOString() },
      { onConflict: 'notification_id,user_id', ignoreDuplicates: true },
    )
  if (error) throw error
}

export async function markNotificationsRead({ userId, notificationIds }) {
  requireSupabase()
  const ids = Array.from(new Set((notificationIds || []).filter(Boolean)))
  if (!userId || !ids.length) return
  const rows = ids.map((notificationId) => ({
    notification_id: notificationId,
    user_id: userId,
    read_at: new Date().toISOString(),
  }))
  const { error } = await supabase
    .from('system_notification_reads')
    .upsert(rows, { onConflict: 'notification_id,user_id', ignoreDuplicates: true })
  if (error) throw error
}

export async function createSystemNotification({
  title,
  body = '',
  category = 'announcement',
  level = 'info',
  ctaLabel = '',
  ctaUrl = '',
  isPublished = true,
  createdBy = null,
}) {
  requireSupabase()
  const { data, error } = await supabase
    .from('system_notifications')
    .insert({
      title: String(title || '').slice(0, NOTIFICATION_TITLE_MAX),
      body: String(body || '').slice(0, NOTIFICATION_BODY_MAX),
      category: CATEGORY_IDS.has(category) ? category : 'announcement',
      level: LEVEL_IDS.has(level) ? level : 'info',
      cta_label: isSafeNotificationUrl(ctaUrl) ? String(ctaLabel || '').slice(0, NOTIFICATION_CTA_LABEL_MAX) : '',
      cta_url: isSafeNotificationUrl(ctaUrl) ? String(ctaUrl).slice(0, NOTIFICATION_CTA_URL_MAX) : '',
      is_published: isPublished !== false,
      created_by: createdBy,
    })
    .select(NOTIFICATION_COLUMNS)
    .single()
  if (error) throw error
  return normalizeNotification(data)
}

export async function updateSystemNotification(id, patch = {}) {
  requireSupabase()
  const update = {}
  if (patch.title != null) update.title = String(patch.title).slice(0, NOTIFICATION_TITLE_MAX)
  if (patch.body != null) update.body = String(patch.body).slice(0, NOTIFICATION_BODY_MAX)
  if (patch.category != null && CATEGORY_IDS.has(patch.category)) update.category = patch.category
  if (patch.level != null && LEVEL_IDS.has(patch.level)) update.level = patch.level
  if (patch.isPublished != null) update.is_published = patch.isPublished !== false
  if (patch.ctaUrl != null) {
    update.cta_url = isSafeNotificationUrl(patch.ctaUrl) ? String(patch.ctaUrl).slice(0, NOTIFICATION_CTA_URL_MAX) : ''
    update.cta_label = update.cta_url ? String(patch.ctaLabel || '').slice(0, NOTIFICATION_CTA_LABEL_MAX) : ''
  }
  const { data, error } = await supabase
    .from('system_notifications')
    .update(update)
    .eq('id', id)
    .select(NOTIFICATION_COLUMNS)
    .single()
  if (error) throw error
  return normalizeNotification(data)
}

export async function deleteSystemNotification(id) {
  requireSupabase()
  const { error } = await supabase.from('system_notifications').delete().eq('id', id)
  if (error) throw error
}

export function subscribeSystemNotifications(onChange) {
  if (!supabase) return () => {}
  let timer = null
  const schedule = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { onChange?.() }, 400)
  }
  const channel = supabase
    .channel('nexus-system-notifications')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'system_notifications' }, schedule)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'system_notification_reads' }, schedule)
    .subscribe()
  return () => {
    if (timer) clearTimeout(timer)
    supabase.removeChannel(channel)
  }
}
