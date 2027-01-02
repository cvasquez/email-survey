import type { SupabaseClient } from '@supabase/supabase-js'

export type Hub = {
  name: string
  share_url?: string
  referral_count?: number
  updates_daily?: boolean
  needs_email?: boolean
}

export async function findHubProgram(supabase: SupabaseClient, linkId: string) {
  const { data, error } = await supabase
    .from('referral_programs')
    .select('id, name, is_active, provider')
    .eq('link_id', linkId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

export async function findHub(
  supabase: SupabaseClient,
  program: { id: string; name: string; provider: string },
  externalId: string,
  appUrl: string
): Promise<Hub | null> {
  const { data: referrer, error } = await supabase
    .from('referrers')
    .select('share_code, conversion_count')
    .eq('program_id', program.id)
    .eq('external_id', externalId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!referrer) return null

  return {
    name: program.name,
    share_url: `${appUrl}/r/${referrer.share_code}`,
    referral_count: referrer.conversion_count,
    // AWeber referrals are counted by the daily sync, others right away
    updates_daily: program.provider === 'aweber',
  }
}
