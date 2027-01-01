import type { SupabaseClient } from '@supabase/supabase-js'
import { isSuspectedBot } from '@/lib/bot-detection'
import { getClientIp } from '@/lib/referrals'

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/** 1x1 image for public tracking endpoints; X-Referral-Result is for debugging an install. */
export function pixelResponse(result: string) {
  return new Response(GIF, {
    headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store', 'X-Referral-Result': result },
  })
}

// A page view this soon after a click by the same visitor is the same visit
const VISIT_WINDOW_MS = 30 * 60 * 1000

/**
 * Record a click on a share link. With skipRepeats, a recent click by the same
 * visitor isn't counted again: /r/ links land on the signup page, which reports
 * the visit too, and people reload.
 */
export async function recordClick(
  supabase: SupabaseClient,
  request: Request,
  referrer: { id: string; program_id: string },
  { skipRepeats = false } = {}
): Promise<'recorded' | 'duplicate'> {
  const ip = getClientIp(request)
  const userAgent = request.headers.get('user-agent')

  if (skipRepeats && ip && userAgent) {
    const { data: recent, error } = await supabase
      .from('referral_events')
      .select('id')
      .eq('referrer_id', referrer.id)
      .eq('type', 'click')
      .eq('ip_address', ip)
      .eq('user_agent', userAgent)
      .gte('created_at', new Date(Date.now() - VISIT_WINDOW_MS).toISOString())
      .limit(1)
    if (error) throw new Error(error.message)
    if (recent.length > 0) return 'duplicate'
  }

  const { error } = await supabase.from('referral_events').insert({
    program_id: referrer.program_id,
    referrer_id: referrer.id,
    type: 'click',
    ip_address: ip,
    user_agent: userAgent,
    is_suspected_bot: isSuspectedBot(userAgent),
  })
  if (error) throw new Error(error.message)
  return 'recorded'
}
