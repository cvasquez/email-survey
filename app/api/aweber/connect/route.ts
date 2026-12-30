import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { ensureOrg } from '@/lib/org'
import { getAuthorizeUrl, isAWeberConfigured } from '@/lib/aweber'
import { getAppUrl } from '@/lib/referrals'

export async function GET(request: Request) {
  const appUrl = getAppUrl(request)
  try {
    const { orgId } = await ensureOrg()
    if (!isAWeberConfigured()) return NextResponse.redirect(`${appUrl}/referrals/new?aweber=error`)

    const state = randomBytes(24).toString('hex')
    const response = NextResponse.redirect(getAuthorizeUrl(`${appUrl}/api/aweber/callback`, state))
    // Remember the org too, in case they switch while signing in to AWeber
    response.cookies.set('aweber-oauth', `${state}.${orgId}`, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/aweber',
      maxAge: 600,
    })
    return response
  } catch {
    return NextResponse.redirect(`${appUrl}/login`)
  }
}
