#!/usr/bin/env node
/**
 * Backfill `public.members.country` for accounts created before the country
 * column existed.
 *
 * The only authoritative source for a pre-existing account's country is the
 * sign-up hint stored in `auth.users.raw_user_meta_data->>'country'` (the Vercel
 * sign-up handler geolocates the request IP; the browser locale is the fallback).
 * Accounts that never captured that hint cannot be recovered and are reported so
 * the gap stays visible instead of being silently invented.
 *
 * Dry-run by default. Pass `--apply` to write the recovered values.
 *
 * Usage:
 *   node scripts/backfill-member-country.mjs            # report only
 *   node scripts/backfill-member-country.mjs --apply    # write recovered values
 */

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const APPLY = process.argv.includes('--apply')

function loadEnv() {
  const env = {}
  for (const file of ['.env', '.env.local']) {
    const path = `${ROOT}${file}`
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line)
      if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, '')
    }
  }
  return { ...env, ...process.env }
}

// Mask the local part of an email so identifiable addresses stay out of logs.
function maskEmail(value) {
  const email = String(value || '')
  const at = email.indexOf('@')
  if (at <= 0) return email || '(no email)'
  const local = email.slice(0, at)
  const head = local.slice(0, 2)
  return `${head}${'*'.repeat(Math.max(local.length - head.length, 1))}${email.slice(at)}`
}

const env = loadEnv()
const DB_URL = env.SUPABASE_DB_URL

if (!DB_URL) {
  console.error('Missing SUPABASE_DB_URL (checked .env, .env.local).')
  process.exit(1)
}

// The Supabase pooler presents a chain pg does not trust, and an `sslmode`
// parameter in the URL overrides the explicit ssl object. Strip it and pin
// rejectUnauthorized explicitly instead.
const parsed = new URL(DB_URL)
parsed.searchParams.delete('sslmode')
const client = new pg.Client({
  connectionString: parsed.toString(),
  ssl: { rejectUnauthorized: false },
})

await client.connect()
try {
  const totals = await client.query(
    `select count(*)::int as total,
            count(country)::int as with_country,
            count(*) filter (where country is null)::int as without_country
       from public.members`,
  )
  const { total, with_country: withCountry, without_country: withoutCountry } = totals.rows[0]

  const recoverable = await client.query(
    `select count(*)::int as n
       from public.members m
       join auth.users u on u.id = m.id
      where m.country is null
        and nullif(trim(u.raw_user_meta_data->>'country'), '') is not null`,
  )
  const recoverableCount = recoverable.rows[0].n

  console.log('Country coverage (public.members)')
  console.log(`  total members      : ${total}`)
  console.log(`  with country       : ${withCountry}`)
  console.log(`  without country    : ${withoutCountry}`)
  console.log(`  recoverable now    : ${recoverableCount}  (auth metadata has a country hint)`)

  if (APPLY && recoverableCount > 0) {
    const updated = await client.query(
      `update public.members m
          set country = upper(trim(u.raw_user_meta_data->>'country'))
         from auth.users u
        where m.id = u.id
          and m.country is null
          and nullif(trim(u.raw_user_meta_data->>'country'), '') is not null`,
    )
    console.log(`\nAPPLY: backfilled ${updated.rowCount} member(s) from auth metadata.`)
  } else if (!APPLY) {
    console.log('\nDry-run. Re-run with --apply to write the recovered values.')
  }

  const remaining = await client.query(
    `select m.member_id, m.email, m.created_at
       from public.members m
      where m.country is null
      order by m.created_at`,
  )
  if (remaining.rowCount) {
    console.log(`\nMembers still without a country (${remaining.rowCount}): no recoverable hint.`)
    for (const row of remaining.rows) {
      console.log(`  ${row.member_id}  ${maskEmail(row.email)}  created=${new Date(row.created_at).toISOString()}`)
    }
  } else {
    console.log('\nEvery member now has a country.')
  }
} finally {
  await client.end()
}
