import { createAdminClient } from '@/lib/supabase/admin'
import { pixelResponse, recordClick } from '@/lib/referral-events'
import { isCode } from '@/lib/referrals'

/**
 * Public tracking pixel for the signup page: counts visits from links that go
 * straight there with ?ref=, without passing through /r/. Always returns an image.
 */
export async function GET(request: Request) {
  try {
    return pixelResponse(await recordVisit(request))
  } catch (error) {
    console.error('Unexpected error in GET /api/referrals/visit:', error)
    return pixelResponse('error')
  }
}

async function recordVisit(request: Request): Promise<string> {
  const { searchParams } = new URL(request.url)
  const linkId = searchParams.get('program')
  const code = searchParams.get('ref')
  if (!linkId || !code) return 'missing-params'
  // Checked first because the code goes into the filter
  if (!isCode(code)) return 'unknown-ref'

  const supabase = createAdminClient()
  const { data: program } = await supabase
    .from('referral_programs')
    .select('id, is_active')
    .eq('link_id', linkId)
    .maybeSingle()
  if (!program || !program.is_active) return 'not-accepted'

  const { data: referrer } = await supabase
    .from('referrers')
    .select('id, program_id')
    .eq('program_id', program.id)
    .or(`share_code.eq.${code},signup_code.eq.${code}`)
    .maybeSingle()
  if (!referrer) return 'unknown-ref'

  return recordClick(supabase, request, referrer, { skipRepeats: true })
}
