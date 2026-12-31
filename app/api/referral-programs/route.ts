import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ensureOrg } from '@/lib/org'
import { AWeberClient, AWeberError } from '@/lib/aweber'
import { createCode, parseHttpUrl } from '@/lib/referrals'

export async function GET() {
  try {
    const { orgId } = await ensureOrg()
    const supabase = await createClient()

    const { data, error } = await supabase
      .from('referral_programs')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const programs = await Promise.all(
      (data || []).map(async (program) => {
        const [referrers, conversions] = await Promise.all([
          supabase.from('referrers').select('id', { count: 'exact', head: true }).eq('program_id', program.id),
          supabase
            .from('referral_events')
            .select('id', { count: 'exact', head: true })
            .eq('program_id', program.id)
            .eq('type', 'conversion')
            .eq('is_suspected_bot', false),
        ])
        return { ...program, referrer_count: referrers.count ?? 0, conversion_count: conversions.count ?? 0 }
      })
    )
    return NextResponse.json({ programs })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { orgId } = await ensureOrg()
    const body = await request.json()

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    const destinationUrl = parseHttpUrl(body.destination_url)
    if (!destinationUrl) {
      return NextResponse.json({ error: 'Signup page must be a full http(s) URL' }, { status: 400 })
    }

    let aweberFields = {}
    if (body.provider === 'aweber') {
      const listId = String(body.aweber_list_id || '')
      const refField = String(body.aweber_ref_field || 'referred_by').trim()
      const countField = String(body.aweber_count_field || 'referral_count').trim()
      const shareField = String(body.aweber_share_field || 'share_code').trim()
      if (!/^\d+$/.test(listId)) {
        return NextResponse.json({ error: 'Choose an AWeber list' }, { status: 400 })
      }
      const fields = [refField, countField, shareField]
      if (!fields.every((f) => /^[\w -]{1,50}$/.test(f)) || new Set(fields).size < fields.length) {
        return NextResponse.json(
          { error: 'Custom field names must be different, using only letters, numbers, spaces, - and _' },
          { status: 400 }
        )
      }
      const aweber = await AWeberClient.forOrg(orgId)
      if (!aweber) return NextResponse.json({ error: 'Connect AWeber first' }, { status: 400 })
      await aweber.ensureCustomFields(listId, fields)
      aweberFields = {
        aweber_list_id: listId,
        aweber_ref_field: refField,
        aweber_count_field: countField,
        aweber_share_field: shareField,
      }
    }

    const supabase = await createClient()
    const { data: program, error } = await supabase
      .from('referral_programs')
      .insert({
        organization_id: orgId,
        name,
        destination_url: destinationUrl,
        link_id: createCode(),
        provider: body.provider === 'aweber' ? 'aweber' : 'pixel',
        ...aweberFields,
      })
      .select()
      .single()

    if (error?.code === '23505') {
      return NextResponse.json(
        { error: 'Another program already uses that count or share code field on this list. Pick different field names.' },
        { status: 409 }
      )
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ program }, { status: 201 })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (error instanceof AWeberError) {
      return NextResponse.json({ error: `AWeber: ${error.message}` }, { status: 502 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
