import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncReferralProgram } from '@/lib/referral-sync'

export const maxDuration = 60

/** Scheduled in vercel.json. Vercel sends CRON_SECRET as a bearer token. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const deadline = Date.now() + 40_000
  // Longest-waiting first, so every program gets a turn when time runs out
  const { data: programs, error } = await createAdminClient()
    .from('referral_programs')
    .select('id')
    .eq('provider', 'aweber')
    .eq('is_active', true)
    .order('last_synced_at', { ascending: true, nullsFirst: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const results: Record<string, string> = {}
  for (const { id } of programs || []) {
    if (Date.now() >= deadline) break
    try {
      results[id] = (await syncReferralProgram(id, deadline, 'scheduled')).status
    } catch (error) {
      console.error('Referral sync failed:', id, error)
      results[id] = 'error'
    }
  }
  return NextResponse.json({ results })
}
