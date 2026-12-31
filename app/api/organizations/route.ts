import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { ensureOrg, getCurrentOrgId } from '@/lib/org'

export async function GET() {
  try {
    const { user } = await ensureOrg()
    const supabase = await createClient()
    const currentOrgId = await getCurrentOrgId()

    const [{ data: memberships, error }, { data: invites, error: invitesError }] = await Promise.all([
      supabase
        .from('organization_members')
        .select('organization_id, role, organizations(id, name)')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true }),
      // RLS only shows invites to the team that sent them
      createAdminClient()
        .from('organization_invites')
        .select('id, organizations(name)')
        .eq('email', user.email!.toLowerCase())
        .order('created_at', { ascending: true }),
    ])
    if (invitesError) console.error('Could not load invites:', invitesError)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Deduplicate by org ID (in case of duplicate membership rows)
    const seen = new Set<string>()
    const organizations: { id: string; name: string; role: string }[] = []
    for (const m of memberships || []) {
      const org = (m as any).organizations
      if (!seen.has(org.id)) {
        seen.add(org.id)
        organizations.push({ id: org.id, name: org.name, role: m.role })
      }
    }

    return NextResponse.json({
      organizations,
      currentOrgId,
      pendingInvites: (invites || []).map((i: any) => ({ id: i.id, team: i.organizations.name })),
    })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { user } = await ensureOrg()
    const supabase = await createClient()
    const body = await request.json()

    if (!body.name || typeof body.name !== 'string' || body.name.trim().length === 0) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    }

    const { data: org, error } = await supabase
      .from('organizations')
      .insert({ name: body.name.trim(), created_by: user.id })
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Use admin client to add owner (RLS requires existing membership)
    const admin = createAdminClient()
    await admin
      .from('organization_members')
      .insert({ organization_id: org.id, user_id: user.id, role: 'owner' })

    // Switch to the new org
    const { setCurrentOrgId } = await import('@/lib/org')
    await setCurrentOrgId(org.id)

    return NextResponse.json({ organization: org }, { status: 201 })
  } catch (error: any) {
    if (error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
