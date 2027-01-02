import { after, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { recordClick } from '@/lib/referral-events'
import { isCode } from '@/lib/referrals'

/** Share link: send the friend to the signup page, and log the click. */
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
    // The visitor doesn't wait for this, and isn't stranded if it fails
    after(async () => {
      try {
        await recordClick(supabase, request, referrer)
      } catch (error) {
        console.error('Error recording referral click:', error)
      }
    })
  }

  return NextResponse.redirect(destination, { status: 302, headers: { 'Cache-Control': 'no-store' } })
}
