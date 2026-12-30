import { createAdminClient } from '@/lib/supabase/admin'
import { isSuspectedBot } from '@/lib/bot-detection'
import { getClientIp, normalizeSubscriberId } from '@/lib/referrals'

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/**
 * Public tracking pixel for the thank-you page (any ESP). Always returns an
 * image; X-Referral-Result says what happened, for debugging an install.
 */
export async function GET(request: Request) {
  let result: string
  try {
    result = await recordConversion(request)
  } catch (error) {
    console.error('Unexpected error in GET /api/referrals/convert:', error)
    result = 'error'
  }
  return new Response(GIF, {
    headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store', 'X-Referral-Result': result },
  })
}

async function recordConversion(request: Request): Promise<string> {
  const { searchParams } = new URL(request.url)
  const linkId = searchParams.get('program')
  const code = searchParams.get('ref')
  const referredId = normalizeSubscriberId(searchParams.get('id'))
  if (!linkId || !code) return 'missing-params'

  const supabase = createAdminClient()
  const { data: program } = await supabase
    .from('referral_programs')
    .select('id, is_active, provider')
    .eq('link_id', linkId)
    .maybeSingle()
  // AWeber programs only trust the list itself; this endpoint can be faked
  if (!program || !program.is_active || program.provider !== 'pixel') return 'not-accepted'

  const { data: referrer } = await supabase
    .from('referrers')
    .select('id, external_id')
    .eq('program_id', program.id)
    .eq('share_code', code)
    .maybeSingle()
  if (!referrer) return 'unknown-ref'
  if (referredId && referredId === referrer.external_id) return 'self-referral'

  const ip = getClientIp(request)
  const userAgent = request.headers.get('user-agent')

  // Without an ID, fall back to one conversion per IP per day, like survey responses
  if (!referredId && ip) {
    const { data: recent } = await supabase
      .from('referral_events')
      .select('id')
      .eq('program_id', program.id)
      .eq('type', 'conversion')
      .eq('ip_address', ip)
      .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .limit(1)
    if (recent && recent.length > 0) return 'duplicate'
  }

  const { error } = await supabase.from('referral_events').insert({
    program_id: program.id,
    referrer_id: referrer.id,
    type: 'conversion',
    referred_id: referredId,
    ip_address: ip,
    user_agent: userAgent,
    is_suspected_bot: isSuspectedBot(userAgent),
  })
  if (error?.code === '23505') return 'duplicate'
  if (error) throw new Error(error.message)
  return 'recorded'
}
