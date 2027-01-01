import { randomUUID } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { AWeberClient, AWeberError, type AWeberSubscriber } from '@/lib/aweber'
import { createCode, emailHashes, isCode } from '@/lib/referrals'
import type { ReferralProgram, ReferralSyncRun, ReferralSyncState } from '@/types/database'

const PAGE_SIZE = 100
const FIRST_REFERRAL_TAG = 'first-referral'
const DAY = 24 * 60 * 60 * 1000
// Re-read recent signups each time, to catch people who confirm late
const OVERLAP_DAYS = 7
const LOOKUP_RETRY_DAYS = 7
// Checking every subscriber is slow on big lists, and new ones are covered daily
const CODES_CHECK_DAYS = 7
// Don't let a long check of the whole list hold up new referrals
const CODES_RESTART_HOURS = 12

type RunProgress = NonNullable<ReferralSyncState['run']>

export type SyncResult = { status: 'done' | 'partial' | 'busy'; error?: string; rateLimited?: boolean }

/**
 * Sync one AWeber program, in four phases:
 *   conversions: read new subscribers, save their share codes, and credit the
 *                referrer in their ref field
 *   match:       find which subscriber each referrer is (we only know a hash)
 *   push:        write changed counts to the referrers' count field, and tag
 *                those with their first referral
 *   codes:       weekly, give every subscriber a share code who has none
 *
 * Stops at the deadline or on a rate limit, saving its place for the next run.
 */
export async function syncReferralProgram(
  programId: string,
  deadline: number,
  trigger: ReferralSyncRun['trigger']
): Promise<SyncResult> {
  const admin = createAdminClient()

  const { data: locked, error: lockError } = await admin
    .rpc('claim_referral_sync', { p_program_id: programId })
    .maybeSingle()
  if (lockError) throw new Error(lockError.message)
  if (!locked) return { status: 'busy' }

  const program = locked as ReferralProgram
  const sinceMs = program.last_synced_at
    ? Date.parse(program.last_synced_at) - OVERLAP_DAYS * DAY
    : Date.parse(program.created_at) - DAY
  const saved = program.sync_state
  const resume = saved && !(
    saved.phase === 'codes' && Date.parse(saved.started_at) < Date.now() - CODES_RESTART_HOURS * 60 * 60 * 1000
  )
  const codesDue =
    !program.codes_checked_at || Date.parse(program.codes_checked_at) < Date.now() - CODES_CHECK_DAYS * DAY
  const state: ReferralSyncState = resume ? saved : {
    phase: 'conversions',
    offset: 0,
    codes_offset: saved?.codes_offset ?? (codesDue ? 0 : undefined),
    since: new Date(sinceMs).toISOString().slice(0, 10),
    started_at: new Date().toISOString(),
  }
  const run: RunProgress = (state.run ??= {
    id: randomUUID(),
    trigger,
    subscribers_checked: 0,
    referrals_found: 0,
    counts_updated: 0,
    referrers_not_found: 0,
    links_added: 0,
  })
  run.links_added ??= 0 // syncs started before this was counted

  let result: SyncResult
  try {
    const aweber = await AWeberClient.forOrg(program.organization_id)
    if (!aweber) throw new Error('AWeber is not connected.')
    const done = await runPhases(program, state, run, aweber, deadline)
    result = { status: done ? 'done' : 'partial' }
  } catch (error: any) {
    if (error instanceof AWeberError && error.rateLimited) {
      result = {
        status: 'partial',
        rateLimited: true,
        error: 'AWeber rate limit reached. The sync will continue from here next time.',
      }
    } else {
      console.error('Referral sync failed:', programId, error)
      result = { status: 'partial', error: error.message }
    }
  }

  const { error: saveError } = await admin
    .from('referral_programs')
    .update({
      sync_locked_at: null,
      sync_error: result.error ?? null,
      sync_state: result.status === 'done' ? null : state,
      // Referrals and counts are up to date once only the share code check is left
      ...(result.status === 'done' || state.phase === 'codes' ? { last_synced_at: state.started_at } : {}),
      ...(result.status === 'done' && state.codes_offset !== undefined
        ? { codes_checked_at: new Date().toISOString() }
        : {}),
    })
    .eq('id', programId)
  if (saveError) throw new Error(saveError.message)

  const { error: runError } = await admin.from('referral_sync_runs').upsert({
    ...run,
    program_id: programId,
    started_at: state.started_at,
    updated_at: new Date().toISOString(),
    status: result.status,
    error: result.error ?? null,
  })
  // The sync itself worked; don't fail it over its history
  if (runError) console.error('Could not save referral sync run:', runError)
  return result
}

async function runPhases(
  program: ReferralProgram,
  state: ReferralSyncState,
  run: RunProgress,
  aweber: AWeberClient,
  deadline: number
): Promise<boolean> {
  const outOfTime = () => Date.now() >= deadline
  const listId = program.aweber_list_id!

  if (state.phase === 'conversions' && state.offset === 0) {
    // Programs made before share codes don't have this field on their list yet
    await aweber.ensureCustomFields(listId, [program.aweber_share_field])
  }

  while (state.phase === 'conversions') {
    if (outOfTime()) return false
    const page = await aweber.findSubscribers(listId, state.offset, PAGE_SIZE, state.since)
    // First, so a friend's signup can be credited to a code from this same page
    const codes = await registerCodes(program, page)
    run.referrals_found += await recordConversions(program, page)
    if (!(await writeCodes(program, codes, run, aweber, outOfTime))) return false
    run.subscribers_checked += page.length
    state.offset += page.length
    if (page.length < PAGE_SIZE) {
      state.phase = 'match'
      state.offset = 0
    }
  }

  if (state.phase === 'match') {
    const unmatched = await getUnmatchedReferrers(program.id)
    while (unmatched.size > 0) {
      if (outOfTime()) return false
      const page = await aweber.findSubscribers(listId, state.offset, PAGE_SIZE)
      await matchReferrers(page, unmatched)
      state.offset += page.length
      if (page.length < PAGE_SIZE) {
        // Not on this list (or unsubscribed). Don't rescan for them every time.
        await markLookupFailed(Array.from(unmatched.values()))
        run.referrers_not_found += unmatched.size
        break
      }
    }
    state.phase = 'push'
    state.offset = 0
  }

  if (state.phase === 'push') {
    if (!(await pushCounts(program, run, aweber, outOfTime))) return false
    state.phase = 'codes'
  }

  while (state.codes_offset !== undefined) {
    if (outOfTime()) return false
    const page = await aweber.findSubscribers(listId, state.codes_offset, PAGE_SIZE)
    const codes = await registerCodes(program, page)
    if (!(await writeCodes(program, codes, run, aweber, outOfTime))) return false
    state.codes_offset += page.length
    if (page.length < PAGE_SIZE) break
  }
  return true
}

type CodeToWrite = { link: string; code: string }

/**
 * Make sure each subscriber is a referrer. The signup page puts a new code in
 * their share field, which may already be in an email, so keep it if it's free.
 * Returns the subscribers whose field in AWeber needs updating.
 */
async function registerCodes(program: ReferralProgram, page: AWeberSubscriber[]): Promise<CodeToWrite[]> {
  const admin = createAdminClient()
  const subscribers = page
    .filter((s) => s.email)
    .map((s) => ({
      ...s,
      hashes: emailHashes(s.email),
      field: String(s.custom_fields?.[program.aweber_share_field] ?? '').trim(),
    }))
  if (subscribers.length === 0) return []

  const { data: known, error } = await admin
    .from('referrers')
    .select('id, external_id, share_code, signup_code')
    .eq('program_id', program.id)
    .in('external_id', subscribers.flatMap((s) => s.hashes))
  if (error) throw new Error(error.message)
  const byHash = new Map((known || []).map((r) => [r.external_id, r]))

  const fields = Array.from(new Set(subscribers.map((s) => s.field).filter(isCode)))
  const taken = new Set<string>()
  if (fields.length > 0) {
    // Codes are unique across programs
    const { data, error: takenError } = await admin
      .from('referrers')
      .select('share_code, signup_code')
      .or(`share_code.in.(${fields}),signup_code.in.(${fields})`)
    if (takenError) throw new Error(takenError.message)
    for (const r of data) {
      taken.add(r.share_code)
      if (r.signup_code) taken.add(r.signup_code)
    }
  }

  const added = new Map<string, { share_code: string }>()
  const writes: CodeToWrite[] = []
  for (const s of subscribers) {
    const usable = isCode(s.field) && !taken.has(s.field)
    if (usable) taken.add(s.field)

    let referrer: { share_code: string } | undefined
    const existing = s.hashes.map((hash) => byHash.get(hash)).find(Boolean)
    if (existing) {
      referrer = existing
      if (usable) {
        const { error: updateError } = await admin
          .from('referrers')
          .update({ signup_code: s.field })
          .eq('id', existing.id)
        if (updateError) throw new Error(updateError.message)
      }
    } else if (!added.has(s.hashes[0])) {
      const subscribedAt = Date.parse(s.subscribed_at || '')
      const row = {
        program_id: program.id,
        external_id: s.hashes[0],
        share_code: usable ? s.field : createCode(),
        email: s.email,
        aweber_subscriber_link: s.self_link,
        // Their link has worked since they signed up; earlier signups aren't their referrals
        created_at: new Date(usable && subscribedAt ? subscribedAt : Date.now()).toISOString(),
      }
      added.set(row.external_id, row)
      referrer = row
    }
    if (referrer && referrer.share_code !== s.field) writes.push({ link: s.self_link, code: referrer.share_code })
  }

  if (added.size > 0) {
    // Fails if someone just opened their share page for the first time; the next sync retries
    const { error: insertError } = await admin.from('referrers').insert(Array.from(added.values()))
    if (insertError) throw new Error(insertError.message)
  }
  return writes
}

/** Returns false if time ran out. Finished ones are skipped when the page is read again. */
async function writeCodes(
  program: ReferralProgram,
  codes: CodeToWrite[],
  run: RunProgress,
  aweber: AWeberClient,
  outOfTime: () => boolean
): Promise<boolean> {
  for (const { link, code } of codes) {
    if (outOfTime()) return false
    try {
      await aweber.setCustomField(link, program.aweber_share_field, code)
    } catch (error) {
      if (!isPersonal(error)) throw error
      console.error('Could not save share code in AWeber:', link, error.message)
      continue
    }
    run.links_added++
  }
  return true
}

/** One deleted or unsubscribed person shouldn't block everyone else. */
function isPersonal(error: unknown): error is AWeberError {
  return error instanceof AWeberError && [400, 404, 405].includes(error.status)
}

/** Returns how many new referrals were recorded. */
async function recordConversions(program: ReferralProgram, page: { [k: string]: any }[]): Promise<number> {
  const admin = createAdminClient()
  const refField = program.aweber_ref_field!
  const referred = page
    .map((s) => ({ ...s, code: String(s.custom_fields?.[refField] ?? '').trim() }) as any)
    .filter((s) => isCode(s.code) && s.email)
  if (referred.length === 0) return 0

  const codes = Array.from(new Set(referred.map((s) => s.code)))
  const { data: referrers, error } = await admin
    .from('referrers')
    .select('id, created_at, external_id, share_code, signup_code')
    .eq('program_id', program.id)
    .or(`share_code.in.(${codes}),signup_code.in.(${codes})`)
  if (error) throw new Error(error.message)
  const byCode = new Map((referrers || []).flatMap((r) => [[r.share_code, r], [r.signup_code, r]]))

  const events = new Map<string, object>()
  for (const subscriber of referred) {
    const referrer = byCode.get(subscriber.code)
    if (!referrer) continue
    const hashes = emailHashes(subscriber.email)
    if (hashes.includes(referrer.external_id)) continue // referred themselves
    // Already on the list before the referrer had a link (a day's slack for time zones)
    const subscribedAt = Date.parse(subscriber.subscribed_at || '')
    if (subscribedAt < Date.parse(referrer.created_at) - DAY) continue
    events.set(hashes[0], {
      program_id: program.id,
      referrer_id: referrer.id,
      type: 'conversion',
      referred_id: hashes[0],
    })
  }
  if (events.size === 0) return 0

  const { data: added, error: insertError } = await admin
    .from('referral_events')
    .upsert(Array.from(events.values()), { onConflict: 'program_id,referred_id', ignoreDuplicates: true })
    .select('id')
  if (insertError) throw new Error(insertError.message)
  return added.length
}

/** Referrers we haven't matched to an AWeber subscriber: external_id -> id */
async function getUnmatchedReferrers(programId: string) {
  const retryBefore = new Date(Date.now() - LOOKUP_RETRY_DAYS * DAY).toISOString()
  const { data, error } = await createAdminClient()
    .from('referrers')
    .select('id, external_id')
    .eq('program_id', programId)
    .or('aweber_subscriber_link.is.null,email.is.null')
    .or(`aweber_lookup_failed_at.is.null,aweber_lookup_failed_at.lt.${retryBefore}`)
    .order('id')
    .limit(1000) // the rest are picked up by the next sync
  if (error) throw new Error(error.message)
  return new Map((data || []).map((r) => [r.external_id as string, r.id as string]))
}

async function matchReferrers(page: { email: string; self_link: string }[], unmatched: Map<string, string>) {
  const admin = createAdminClient()
  for (const subscriber of page) {
    for (const hash of emailHashes(subscriber.email || '')) {
      const referrerId = unmatched.get(hash)
      if (!referrerId) continue
      const { error } = await admin
        .from('referrers')
        .update({
          email: subscriber.email,
          aweber_subscriber_link: subscriber.self_link,
          aweber_lookup_failed_at: null,
        })
        .eq('id', referrerId)
      if (error) throw new Error(error.message)
      unmatched.delete(hash)
    }
  }
}

async function markLookupFailed(ids: string[]) {
  const admin = createAdminClient()
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await admin
      .from('referrers')
      .update({ aweber_subscriber_link: null, aweber_lookup_failed_at: new Date().toISOString() })
      .in('id', ids.slice(i, i + 100))
    if (error) throw new Error(error.message)
  }
}

async function pushCounts(
  program: ReferralProgram,
  run: RunProgress,
  aweber: AWeberClient,
  outOfTime: () => boolean
) {
  const admin = createAdminClient()
  let lastId = '00000000-0000-0000-0000-000000000000'

  while (true) {
    const { data: referrers, error } = await admin
      .from('referrers')
      .select('id, conversion_count, synced_count, aweber_subscriber_link')
      .eq('program_id', program.id)
      .eq('needs_sync', true)
      .not('aweber_subscriber_link', 'is', null)
      .gt('id', lastId)
      .order('id')
      .limit(100)
    if (error) throw new Error(error.message)
    if (!referrers || referrers.length === 0) return true

    for (const referrer of referrers) {
      if (outOfTime()) return false
      lastId = referrer.id
      try {
        await aweber.setCustomField(
          referrer.aweber_subscriber_link!,
          program.aweber_count_field!,
          String(referrer.conversion_count),
          // Only once, so a tag someone removes in AWeber stays removed
          referrer.synced_count === 0 ? FIRST_REFERRAL_TAG : undefined
        )
      } catch (error) {
        if (!isPersonal(error)) throw error
        console.error('Could not update referrer in AWeber:', referrer.id, error.message)
        await markLookupFailed([referrer.id])
        run.referrers_not_found++
        continue
      }
      const { error: updateError } = await admin
        .from('referrers')
        .update({ synced_count: referrer.conversion_count })
        .eq('id', referrer.id)
      if (updateError) throw new Error(updateError.message)
      run.counts_updated++
    }
  }
}
