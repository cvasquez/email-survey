import { createHash } from 'crypto'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const ORG_COOKIE = 'org-id'

export async function getCurrentOrgId(): Promise<string | null> {
  const cookieStore = await cookies()
  return cookieStore.get(ORG_COOKIE)?.value || null
}

export async function setCurrentOrgId(orgId: string): Promise<void> {
  const cookieStore = await cookies()
  cookieStore.set(ORG_COOKIE, orgId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 60 * 24 * 365,
  })
}

/**
 * Ensures the current authenticated user has a valid org context.
 * Creates a default org if none exists. Accepts pending invites.
 * Returns { orgId, user } or throws if not authenticated.
 */
export async function ensureOrg() {
  const supabase = await createClient()
  const admin = createAdminClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user) {
    throw new Error('Unauthorized')
  }

  // Accept any pending invites for this user's email
  await acceptPendingInvites(user.id, user.email!)

  // Check if cookie has a valid org
  let orgId = await getCurrentOrgId()
  if (orgId) {
    // Use admin client to check membership (avoids self-referencing RLS issue)
    const { data: membership } = await admin
      .from('organization_members')
      .select('id')
      .eq('organization_id', orgId)
      .eq('user_id', user.id)
      .single()

    if (membership) return { orgId, user }
  }

  // No valid org in cookie — find user's first org
  const { data: memberships } = await admin
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1)

  if (memberships && memberships.length > 0) {
    const foundOrgId = memberships[0].organization_id
    await setCurrentOrgId(foundOrgId)
    return { orgId: foundOrgId, user }
  }

  const newOrgId = await createDefaultOrg(user.id, user.email!)
  await setCurrentOrgId(newOrgId)

  return { orgId: newOrgId, user }
}

/**
 * Create a new user's first org. Pages make several API calls at once, so the
 * org ID is derived from the user: only one call can insert it, and the others
 * use the winner's.
 */
async function createDefaultOrg(userId: string, email: string): Promise<string> {
  const admin = createAdminClient()
  const org = { name: `${email}'s Team`, created_by: userId }
  const hash = createHash('md5').update(`default-org:${userId}`).digest('hex')

  let { data: newOrg, error: orgError } = await admin
    .from('organizations')
    .insert({ id: hash, ...org })
    .select('id')
    .single()

  if (orgError?.code === '23505') {
    // Another call created it; wait for that call to add the membership
    for (let attempt = 0; attempt < 10; attempt++) {
      const { data: membership } = await admin
        .from('organization_members')
        .select('organization_id')
        .eq('user_id', userId)
        .limit(1)
        .maybeSingle()
      if (membership) return membership.organization_id
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    // They were removed from their original org. Don't let them back in.
    ;({ data: newOrg, error: orgError } = await admin
      .from('organizations')
      .insert(org)
      .select('id')
      .single())
  }

  if (orgError || !newOrg) {
    console.error('Failed to create organization:', orgError)
    throw new Error(`Failed to create organization: ${orgError?.message || 'unknown error'}`)
  }

  const { error: memberError } = await admin
    .from('organization_members')
    .insert({ organization_id: newOrg.id, user_id: userId, role: 'owner' })

  if (memberError) {
    console.error('Failed to add owner membership:', memberError)
    throw new Error(`Failed to set up organization: ${memberError.message}`)
  }

  return newOrg.id
}

async function acceptPendingInvites(userId: string, email: string) {
  const admin = createAdminClient()

  const { data: invites } = await admin
    .from('organization_invites')
    .select('*')
    .eq('email', email.toLowerCase())

  if (!invites || invites.length === 0) return

  for (const invite of invites) {
    await admin
      .from('organization_members')
      .upsert({
        organization_id: invite.organization_id,
        user_id: userId,
        role: invite.role,
        invited_email: invite.email,
      }, { onConflict: 'organization_id,user_id' })

    await admin
      .from('organization_invites')
      .delete()
      .eq('id', invite.id)
  }
}
