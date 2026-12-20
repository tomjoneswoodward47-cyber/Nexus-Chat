// Application maintenance mode. An operator can take the app offline for
// everyone (a global switch stored under the `maintenance` key in app_settings)
// or for named members (rows in maintenance_targets) while they work on the
// tree. Admins always keep access so they can lift the lock again.
//
// Supabase is the production default (see AGENTS.md), so this is backed by the
// app_settings / maintenance_targets tables with realtime sync. The last known
// global state is cached in localStorage so a returning member is gated
// immediately, then revalidated in the background.

import { supabase, isSupabaseConfigured } from './supabase'

export const MAINTENANCE_SETTING_KEY = 'maintenance'
const MAINTENANCE_CACHE_KEY = 'nexus.maintenance.v1'

export const DEFAULT_MAINTENANCE = {
  enabled: false,
  title: '',
  message: '',
  eta: '',
  startedAt: null,
}

export function isMaintenanceAvailable() {
  return Boolean(supabase && isSupabaseConfigured())
}

function requireSupabase() {
  if (!supabase) throw new Error('Maintenance controls are unavailable because the database is not connected.')
}

export function normalizeMaintenance(value) {
  const source = value && typeof value === 'object' ? value : {}
  return {
    enabled: source.enabled === true,
    title: typeof source.title === 'string' ? source.title : '',
    message: typeof source.message === 'string' ? source.message : '',
    eta: typeof source.eta === 'string' ? source.eta : '',
    startedAt: typeof source.startedAt === 'string' ? source.startedAt : null,
  }
}

export function readCachedMaintenance() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const raw = window.localStorage.getItem(MAINTENANCE_CACHE_KEY)
    if (!raw) return null
    return normalizeMaintenance(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeCachedMaintenance(value) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(MAINTENANCE_CACHE_KEY, JSON.stringify(value))
  } catch {
    // A full or blocked storage must never break the gate; the live value wins.
  }
}

export async function getMaintenanceSetting() {
  requireSupabase()
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', MAINTENANCE_SETTING_KEY)
    .maybeSingle()
  if (error) throw error
  const value = normalizeMaintenance(data?.value)
  writeCachedMaintenance(value)
  return value
}

export async function setMaintenanceSetting({ enabled, title = '', message = '', eta = '', updatedBy = null }) {
  requireSupabase()
  const value = {
    enabled: enabled === true,
    title: String(title || '').slice(0, 160),
    message: String(message || '').slice(0, 2000),
    eta: String(eta || '').slice(0, 160),
    startedAt: enabled ? new Date().toISOString() : null,
  }
  const { data, error } = await supabase
    .from('app_settings')
    .upsert(
      { key: MAINTENANCE_SETTING_KEY, value, updated_by: updatedBy, updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    )
    .select('value')
    .single()
  if (error) throw error
  const normalized = normalizeMaintenance(data?.value)
  writeCachedMaintenance(normalized)
  return normalized
}

export async function listMaintenanceTargets() {
  requireSupabase()
  const { data, error } = await supabase
    .from('maintenance_targets')
    .select('user_id, reason, created_by, created_at')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}

// Whether a named member is under maintenance. RLS lets a member read only
// their own row, so the caller passes the signed-in user's id.
export async function isUserUnderMaintenance(userId) {
  if (!supabase || !userId) return false
  const { data, error } = await supabase
    .from('maintenance_targets')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

export async function addMaintenanceTarget({ userId, reason = '', createdBy = null }) {
  requireSupabase()
  if (!userId) throw new Error('A member is required.')
  const { error } = await supabase
    .from('maintenance_targets')
    .upsert(
      { user_id: userId, reason: String(reason || '').slice(0, 500), created_by: createdBy },
      { onConflict: 'user_id' },
    )
  if (error) throw error
}

export async function removeMaintenanceTarget(userId) {
  requireSupabase()
  const { error } = await supabase.from('maintenance_targets').delete().eq('user_id', userId)
  if (error) throw error
}

export function subscribeMaintenance(onChange) {
  if (!supabase) return () => {}
  let timer = null
  const schedule = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { onChange?.() }, 300)
  }
  const channel = supabase
    .channel('nexus-app-maintenance')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, schedule)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance_targets' }, schedule)
    .subscribe()
  return () => {
    if (timer) clearTimeout(timer)
    supabase.removeChannel(channel)
  }
}
