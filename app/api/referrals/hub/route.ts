import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createCode, getAppUrl, normalizeSubscriberId } from '@/lib/referrals'

/** Public: get (or create) a subscriber's share link and referral count. */
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const externalId = normalizeSubscriberId(body.id)
    if (!body.program || typeof body.program !== 'string') {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const supabase = createAdminClient()
    const { data: program } = await supabase
      .from('referral_programs')
      .select('id, name, is_active, provider')
      .eq('link_id', body.program)
      .maybeSingle()

    if (!program) return NextResponse.json({ error: 'Referral program not found' }, { status: 404 })
    if (!program.is_active) {
      return NextResponse.json({ error: 'This referral program has ended' }, { status: 400 })
    }
    // No usable ID in the link: the page asks for an email instead
    if (!externalId) return NextResponse.json({ name: program.name, needs_email: true })

    const { error: insertError } = await supabase
      .from('referrers')
      .upsert(
        { program_id: program.id, external_id: externalId, share_code: createCode() },
        { onConflict: 'program_id,external_id', ignoreDuplicates: true }
      )
    if (insertError) throw new Error(insertError.message)

    const { data: referrer, error } = await supabase
      .from('referrers')
      .select('share_code, conversion_count')
      .eq('program_id', program.id)
      .eq('external_id', externalId)
      .single()
    if (error) throw new Error(error.message)

    return NextResponse.json({
      name: program.name,
      share_url: `${getAppUrl(request)}/r/${referrer.share_code}`,
      referral_count: referrer.conversion_count,
      // AWeber referrals are counted by the daily sync, others right away
      updates_daily: program.provider === 'aweber',
    })
  } catch (error: any) {
    console.error('Unexpected error in POST /api/referrals/hub:', error)
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 })
  }
}
