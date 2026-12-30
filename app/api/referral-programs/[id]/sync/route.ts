import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ensureOrg } from '@/lib/org'
import { syncReferralProgram } from '@/lib/referral-sync'

export const maxDuration = 60

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { orgId } = await ensureOrg()
    const supabase = await createClient()
    const { data: program } = await supabase
      .from('referral_programs')
      .select('id, provider')
      .eq('id', id)
      .eq('organization_id', orgId)
      .maybeSingle()
    if (!program || program.provider !== 'aweber') {
      return NextResponse.json({ error: 'Referral program not found' }, { status: 404 })
    }

    const result = await syncReferralProgram(id, Date.now() + 40_000, 'manual')
    return NextResponse.json(result)
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
