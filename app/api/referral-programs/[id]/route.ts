import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ensureOrg } from '@/lib/org'
import { parseHttpUrl } from '@/lib/referrals'
import { csvCell } from '@/lib/utils'

type Context = { params: Promise<{ id: string }> }

const LEADERBOARD_SIZE = 100
const SYNC_HISTORY_SIZE = 10
const EXPORT_PAGE = 1000

function handleError(error: any) {
  if (error.message === 'Unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json({ error: error.message }, { status: 500 })
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { id } = await params
    const { orgId } = await ensureOrg()
    const supabase = await createClient()

    const { data: program } = await supabase
      .from('referral_programs')
      .select('*')
      .eq('id', id)
      .eq('organization_id', orgId)
      .maybeSingle()
    if (!program) return NextResponse.json({ error: 'Referral program not found' }, { status: 404 })

    const leaderboard = () =>
      supabase
        .from('referrers')
        .select('id, external_id, email, share_code, click_count, conversion_count, synced_count, aweber_lookup_failed_at, created_at')
        .eq('program_id', id)
        .order('conversion_count', { ascending: false })
        .order('click_count', { ascending: false })
        .order('id')

    if (new URL(request.url).searchParams.get('format') === 'csv') {
      const lines = [['Subscriber ID', 'Email', 'Share Code', 'Clicks', 'Referrals', 'Joined'].map(csvCell).join(',')]
      for (let from = 0; ; from += EXPORT_PAGE) {
        const { data, error } = await leaderboard().range(from, from + EXPORT_PAGE - 1)
        if (error) throw new Error(error.message)
        for (const r of data) {
          lines.push(
            [r.external_id, r.email ?? '', r.share_code, r.click_count, r.conversion_count, r.created_at].map(csvCell).join(',')
          )
        }
        if (data.length < EXPORT_PAGE) break
      }
      return new Response(lines.join('\n'), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="referrals-${program.link_id}.csv"`,
        },
      })
    }

    const countEvents = (type: string) =>
      supabase
        .from('referral_events')
        .select('id', { count: 'exact', head: true })
        .eq('program_id', id)
        .eq('type', type)
        .eq('is_suspected_bot', false)

    // AWeber programs give every subscriber a link, so leave out the ones nobody has used
    const top = program.provider === 'aweber'
      ? leaderboard().or('conversion_count.gt.0,click_count.gt.0')
      : leaderboard()

    const [referrers, total, clicks, conversions, syncRuns] = await Promise.all([
      top.limit(LEADERBOARD_SIZE),
      supabase.from('referrers').select('id', { count: 'exact', head: true }).eq('program_id', id),
      countEvents('click'),
      countEvents('conversion'),
      supabase
        .from('referral_sync_runs')
        .select('*')
        .eq('program_id', id)
        .order('started_at', { ascending: false })
        .limit(SYNC_HISTORY_SIZE),
    ])
    if (referrers.error) throw new Error(referrers.error.message)
    // The rest of the page is still useful without the history
    if (syncRuns.error) console.error('Could not load referral sync runs:', syncRuns.error)

    return NextResponse.json({
      program,
      referrers: referrers.data,
      sync_runs: syncRuns.data ?? [],
      stats: {
        referrers: total.count ?? 0,
        clicks: clicks.count ?? 0,
        conversions: conversions.count ?? 0,
      },
    })
  } catch (error: any) {
    return handleError(error)
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const { id } = await params
    const { orgId } = await ensureOrg()
    const body = await request.json()
    const updates: Record<string, any> = {}

    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 })
      }
      updates.name = body.name.trim()
    }
    if (body.destination_url !== undefined) {
      const url = parseHttpUrl(body.destination_url)
      if (!url) return NextResponse.json({ error: 'Signup page must be a full http(s) URL' }, { status: 400 })
      updates.destination_url = url
    }
    if (typeof body.is_active === 'boolean') updates.is_active = body.is_active
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const supabase = await createClient()
    const { data: program, error } = await supabase
      .from('referral_programs')
      .update(updates)
      .eq('id', id)
      .eq('organization_id', orgId)
      .select()
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!program) return NextResponse.json({ error: 'Referral program not found' }, { status: 404 })
    return NextResponse.json({ program })
  } catch (error: any) {
    return handleError(error)
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const { id } = await params
    const { orgId } = await ensureOrg()
    const supabase = await createClient()
    const { error } = await supabase
      .from('referral_programs')
      .delete()
      .eq('id', id)
      .eq('organization_id', orgId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    return handleError(error)
  }
}
