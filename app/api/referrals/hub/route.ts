import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { findHub, findHubProgram } from '@/lib/referral-hub'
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
    const program = await findHubProgram(supabase, body.program)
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

    const hub = await findHub(supabase, program, externalId, getAppUrl(request))
    if (!hub) throw new Error('Referrer missing after insert')
    return NextResponse.json(hub)
  } catch (error: any) {
    console.error('Unexpected error in POST /api/referrals/hub:', error)
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 })
  }
}
