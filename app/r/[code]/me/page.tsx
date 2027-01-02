import { headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { findHub, findHubProgram, type Hub } from '@/lib/referral-hub'
import { getAppUrl, normalizeSubscriberId } from '@/lib/referrals'
import { ReferralHub } from './referral-hub'

type Props = {
  // This folder shares its URL segment with share links; here it's the program's link ID
  params: Promise<{ code: string }>
  searchParams: Promise<{ id?: string | string[] }>
}

/**
 * Only reads, because email scanners open links too. Anyone without a share
 * link yet gets one from the browser, through /api/referrals/hub.
 */
async function loadHub(linkId: string, subscriberId: string): Promise<Hub | null> {
  try {
    const supabase = createAdminClient()
    const program = await findHubProgram(supabase, linkId)
    if (!program?.is_active) return null
    const externalId = normalizeSubscriberId(subscriberId)
    if (!externalId) return { name: program.name, needs_email: true }

    const requestHeaders = await headers()
    const origin = `${requestHeaders.get('x-forwarded-proto') ?? 'http'}://${requestHeaders.get('host')}`
    return await findHub(supabase, program, externalId, getAppUrl({ url: origin }))
  } catch (error) {
    // The browser tries again and shows any error
    console.error('Error loading referral hub:', error)
    return null
  }
}

export default async function ReferralHubPage({ params, searchParams }: Props) {
  const [{ code: program }, { id }] = await Promise.all([params, searchParams])
  const subscriberId = (Array.isArray(id) ? id[0] : id) ?? ''
  return (
    <ReferralHub program={program} subscriberId={subscriberId} initialHub={await loadHub(program, subscriberId)} />
  )
}
