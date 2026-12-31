import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isSuspectedBot } from '@/lib/bot-detection'
import { getClientIp, isCode } from '@/lib/referrals'

/** Share link: log the click, then send the friend to the signup page. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const supabase = createAdminClient()

  // Checked first because the code goes into the filter
  const { data: referrer } = isCode(code)
    ? await supabase
        .from('referrers')
        .select('id, program_id, referral_programs(destination_url, is_active)')
        .or(`share_code.eq.${code},signup_code.eq.${code}`)
        .maybeSingle()
    : { data: null }
  const program = referrer?.referral_programs as unknown as
    { destination_url: string; is_active: boolean } | undefined

  if (!referrer || !program) {
    return new NextResponse('This referral link is not valid.', { status: 404 })
  }

  const destination = new URL(program.destination_url)
  if (program.is_active) {
    destination.searchParams.set('ref', code)
    const userAgent = request.headers.get('user-agent')
    const { error } = await supabase.from('referral_events').insert({
      program_id: referrer.program_id,
      referrer_id: referrer.id,
      type: 'click',
      ip_address: getClientIp(request),
      user_agent: userAgent,
      is_suspected_bot: isSuspectedBot(userAgent),
    })
    // Never strand the visitor over a stats failure
    if (error) console.error('Error recording referral click:', error)
  }

  return NextResponse.redirect(destination, { status: 302, headers: { 'Cache-Control': 'no-store' } })
}
