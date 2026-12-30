import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { ensureOrg } from '@/lib/org'
import { connectAWeber } from '@/lib/aweber'
import { getAppUrl } from '@/lib/referrals'

export async function GET(request: Request) {
  const appUrl = getAppUrl(request)
  const { searchParams } = new URL(request.url)
  const [state, startedOrgId] = ((await cookies()).get('aweber-oauth')?.value || '').split('.')

  let result = 'error'
  try {
    const { orgId } = await ensureOrg()
    const code = searchParams.get('code')
    if (code && state && state === searchParams.get('state') && startedOrgId === orgId) {
      await connectAWeber(orgId, code, `${appUrl}/api/aweber/callback`)
      result = 'connected'
    }
  } catch (error) {
    console.error('AWeber connection failed:', error)
  }

  const response = NextResponse.redirect(`${appUrl}/referrals/new?aweber=${result}`)
  response.cookies.set('aweber-oauth', '', { path: '/api/aweber', maxAge: 0 })
  return response
}
