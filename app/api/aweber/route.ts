import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ensureOrg } from '@/lib/org'
import { AWeberClient, isAWeberConfigured } from '@/lib/aweber'

/** Connection status, plus the account's lists when connected. */
export async function GET() {
  try {
    const { orgId } = await ensureOrg()
    if (!isAWeberConfigured()) return NextResponse.json({ configured: false, connected: false, lists: [] })
    const aweber = await AWeberClient.forOrg(orgId)
    if (!aweber) return NextResponse.json({ configured: true, connected: false, lists: [] })
    try {
      return NextResponse.json({ configured: true, connected: true, lists: await aweber.getLists() })
    } catch (error: any) {
      return NextResponse.json({ configured: true, connected: true, lists: [], error: error.message })
    }
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const { orgId } = await ensureOrg()
    const { error } = await createAdminClient().from('aweber_connections').delete().eq('organization_id', orgId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
