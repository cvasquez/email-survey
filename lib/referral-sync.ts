import { randomUUID } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { AWeberClient, AWeberError } from '@/lib/aweber'
import { emailHashes } from '@/lib/referrals'
import type { ReferralProgram, ReferralSyncRun, ReferralSyncState } from '@/types/database'

const PAGE_SIZE = 100
const DAY = 24 * 60 * 60 * 1000
// Re-read recent signups each time, to catch people who confirm late
const OVERLAP_DAYS = 7
const LOOKUP_RETRY_DAYS = 7

type RunProgress = NonNullable<ReferralSyncState['run']>

export type SyncResult = { status: 'done' | 'partial' | 'busy'; error?: string }

/**
 * Sync one AWeber program, in three phases:
 *   conversions: read new subscribers and credit the referrer in their ref field
 *   match:       find which subscriber each referrer is (we only know a hash)
 *   push:        write changed counts to the referrers' count field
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
  const state: ReferralSyncState = program.sync_state ?? {
    phase: 'conversions',
    offset: 0,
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
  })

  let result: SyncResult
  try {
    const aweber = await AWeberClient.forOrg(program.organization_id)
    if (!aweber) throw new Error('AWeber is not connected.')
    const done = await runPhases(program, state, run, aweber, deadline)
    result = { status: done ? 'done' : 'partial' }
  } catch (error: any) {
    if (error instanceof AWeberError && error.rateLimited) {
      result = { status: 'partial', error: 'AWeber rate limit reached. The sync will continue from here next time.' }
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
      ...(result.status === 'done' ? { last_synced_at: state.started_at } : {}),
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

  while (state.phase === 'conversions') {
    if (outOfTime()) return false
    const page = await aweber.findSubscribers(listId, state.offset, PAGE_SIZE, state.since)
    run.referrals_found += await recordConversions(program, page)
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

  return pushCounts(program, run, aweber, outOfTime)
}

/** Returns how many new referrals were recorded. */
async function recordConversions(program: ReferralProgram, page: { [k: string]: any }[]): Promise<number> {
  const admin = createAdminClient()
  const refField = program.aweber_ref_field!
  const referred = page
    .map((s) => ({ ...s, code: String(s.custom_fields?.[refField] ?? '').trim() }) as any)
    .filter((s) => /^[0-9a-z]{10}$/.test(s.code) && s.email)
  if (referred.length === 0) return 0

  const { data: referrers, error } = await admin
    .from('referrers')
    .select('id, created_at, external_id, share_code')
    .eq('program_id', program.id)
    .in('share_code', Array.from(new Set(referred.map((s) => s.code))))
  if (error) throw new Error(error.message)
  const byCode = new Map((referrers || []).map((r) => [r.share_code, r]))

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
      .select('id, conversion_count, aweber_subscriber_link')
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
          referrer.aweber_subscriber_link!, program.aweber_count_field!, String(referrer.conversion_count)
        )
      } catch (error) {
        // One deleted or unsubscribed person shouldn't block everyone else
        const personal = error instanceof AWeberError && [400, 404, 405].includes(error.status)
        if (!personal) throw error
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
