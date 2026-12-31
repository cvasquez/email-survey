import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ensureOrg, setCurrentOrgId } from '@/lib/org'

type Context = { params: Promise<{ id: string }> }

/** Invites are only visible to the inviting team under RLS, so check the email here. */
async function findMyInvite(id: string, email: string | undefined) {
  if (!email) return null
  const { data, error } = await createAdminClient()
    .from('organization_invites')
    .select('id, organization_id, email, role')
    .eq('id', id)
    .eq('email', email.toLowerCase())
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

async function deleteInvite(id: string) {
  const { error } = await createAdminClient().from('organization_invites').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

function handleError(error: any) {
  if (error.message === 'Unauthorized') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return NextResponse.json({ error: error.message }, { status: 500 })
}

/** Accept an invite and switch to that team. */
export async function POST(_request: Request, { params }: Context) {
  try {
    const { id } = await params
    const { user } = await ensureOrg()
    const invite = await findMyInvite(id, user.email)
    if (!invite) return NextResponse.json({ error: 'Invite not found' }, { status: 404 })

    // Existing members keep their role
    const { error } = await createAdminClient().from('organization_members').upsert(
      {
        organization_id: invite.organization_id,
        user_id: user.id,
        role: invite.role,
        invited_email: invite.email,
      },
      { onConflict: 'organization_id,user_id', ignoreDuplicates: true }
    )
    if (error) throw new Error(error.message)

    await deleteInvite(invite.id)
    await setCurrentOrgId(invite.organization_id)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    return handleError(error)
  }
}

/** Decline an invite. */
export async function DELETE(_request: Request, { params }: Context) {
  try {
    const { id } = await params
    const { user } = await ensureOrg()
    const invite = await findMyInvite(id, user.email)
    if (!invite) return NextResponse.json({ error: 'Invite not found' }, { status: 404 })
    await deleteInvite(invite.id)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    return handleError(error)
  }
}
