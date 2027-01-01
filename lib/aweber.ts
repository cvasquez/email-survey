import { createAdminClient } from '@/lib/supabase/admin'

const AUTH_URL = 'https://auth.aweber.com/oauth2'
const API_URL = 'https://api.aweber.com/1.0'

export const AWEBER_SCOPES = [
  'account.read',
  'list.read',
  'list.write',
  'subscriber.read',
  'subscriber.read-extended',
  'subscriber.write',
]

export type AWeberSubscriber = {
  self_link: string
  email: string
  status: string
  subscribed_at?: string | null
  custom_fields?: Record<string, string | null> | null
}

type Collection<T> = { entries: T[]; next_collection_link?: string }
type Tokens = { access_token: string; refresh_token?: string; expires_in: number }

export class AWeberError extends Error {
  constructor(message: string, public status: number, public rateLimited = false) {
    super(message)
  }
}

export function isAWeberConfigured() {
  return !!(process.env.AWEBER_CLIENT_ID && process.env.AWEBER_CLIENT_SECRET)
}

export function getAuthorizeUrl(redirectUri: string, state: string) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.AWEBER_CLIENT_ID!,
    redirect_uri: redirectUri,
    scope: AWEBER_SCOPES.join(' '),
    state,
  })
  return `${AUTH_URL}/authorize?${params}`
}

async function requestTokens(params: Record<string, string>): Promise<Tokens> {
  const credentials = Buffer.from(
    `${process.env.AWEBER_CLIENT_ID}:${process.env.AWEBER_CLIENT_SECRET}`
  ).toString('base64')
  const res = await fetch(`${AUTH_URL}/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
    cache: 'no-store',
  })
  if (!res.ok) throw new AWeberError(`AWeber sign-in failed (${res.status})`, res.status)
  return res.json()
}

const expiresAt = (tokens: Tokens) => new Date(Date.now() + tokens.expires_in * 1000).toISOString()

/** Finish the OAuth flow and store the connection for an org. */
export async function connectAWeber(orgId: string, code: string, redirectUri: string) {
  const tokens = await requestTokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
  if (!tokens.refresh_token) throw new AWeberError('AWeber did not return a refresh token', 502)

  const res = await fetch(`${API_URL}/accounts`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    cache: 'no-store',
  })
  if (!res.ok) throw new AWeberError(`Could not read the AWeber account (${res.status})`, res.status)
  const account = ((await res.json()) as Collection<{ id: number }>).entries[0]
  if (!account) throw new AWeberError('No AWeber account found', 502)

  const { error } = await createAdminClient().from('aweber_connections').upsert({
    organization_id: orgId,
    account_id: String(account.id),
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: expiresAt(tokens),
  })
  if (error) throw new Error(error.message)
}

export class AWeberClient {
  private constructor(
    private orgId: string,
    private accountId: string,
    private accessToken: string,
    private refreshToken: string,
    private expires: number
  ) {}

  /** Returns null when the org hasn't connected AWeber. */
  static async forOrg(orgId: string): Promise<AWeberClient | null> {
    const { data, error } = await createAdminClient()
      .from('aweber_connections')
      .select('*')
      .eq('organization_id', orgId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    return new AWeberClient(
      orgId, data.account_id, data.access_token, data.refresh_token, Date.parse(data.expires_at)
    )
  }

  private async refresh() {
    const admin = createAdminClient()
    try {
      const tokens = await requestTokens({ grant_type: 'refresh_token', refresh_token: this.refreshToken })
      this.accessToken = tokens.access_token
      this.refreshToken = tokens.refresh_token || this.refreshToken
      this.expires = Date.now() + tokens.expires_in * 1000
      const { error } = await admin
        .from('aweber_connections')
        .update({
          access_token: this.accessToken,
          refresh_token: this.refreshToken,
          expires_at: expiresAt(tokens),
        })
        .eq('organization_id', this.orgId)
      if (error) throw new Error(error.message)
    } catch (error) {
      if (!(error instanceof AWeberError)) throw error
      // Another request may have refreshed (and invalidated our token) first
      const { data } = await admin
        .from('aweber_connections')
        .select('*')
        .eq('organization_id', this.orgId)
        .maybeSingle()
      if (!data || data.access_token === this.accessToken) {
        throw new AWeberError('AWeber connection expired. Reconnect your account.', 401)
      }
      this.accessToken = data.access_token
      this.refreshToken = data.refresh_token
      this.expires = Date.parse(data.expires_at)
    }
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    // Links are stored and come from API responses; never send the token elsewhere
    if (!url.startsWith(`${API_URL}/`)) throw new Error('Refusing to call a non-AWeber URL')
    if (this.expires < Date.now() + 60_000) await this.refresh()

    const send = () =>
      fetch(url, {
        ...init,
        headers: { ...init.headers, Accept: 'application/json', Authorization: `Bearer ${this.accessToken}` },
        cache: 'no-store',
      })

    let res = await send()
    if (res.status === 401) {
      await this.refresh()
      res = await send()
    }
    if (!res.ok) {
      const body = await res.text()
      let message = ''
      try {
        message = JSON.parse(body)?.error?.message || ''
      } catch {
        // Not JSON; the status code will have to do
      }
      const rateLimited = res.status === 429 || (res.status === 403 && /rate limit/i.test(body))
      throw new AWeberError(message || `AWeber request failed (${res.status})`, res.status, rateLimited)
    }
    return res
  }

  private async getAll<T>(url: string): Promise<T[]> {
    const entries: T[] = []
    let next: string | undefined = url
    while (next) {
      const page: Collection<T> = await (await this.request(next)).json()
      entries.push(...page.entries)
      next = page.next_collection_link
    }
    return entries
  }

  private listUrl(listId: string) {
    return `${API_URL}/accounts/${this.accountId}/lists/${encodeURIComponent(listId)}`
  }

  async getLists(): Promise<{ id: string; name: string }[]> {
    const lists = await this.getAll<{ id: number; name: string }>(`${API_URL}/accounts/${this.accountId}/lists`)
    return lists.map((l) => ({ id: String(l.id), name: l.name }))
  }

  /** Create any of these custom fields that the list doesn't have yet. */
  async ensureCustomFields(listId: string, names: string[]) {
    const url = `${this.listUrl(listId)}/custom_fields`
    const existing = new Set((await this.getAll<{ name: string }>(url)).map((f) => f.name))
    for (const name of names) {
      if (existing.has(name)) continue
      await this.request(url, {
        method: 'POST',
        body: new URLSearchParams({ 'ws.op': 'create', name }),
      })
    }
  }

  /** One page of confirmed subscribers, oldest first. */
  async findSubscribers(listId: string, start: number, size: number, subscribedAfter?: string) {
    const params = new URLSearchParams({
      'ws.op': 'find',
      'ws.start': String(start),
      'ws.size': String(size),
      status: 'subscribed',
      sort_key: 'subscribed_at',
      sort_order: 'asc',
    })
    if (subscribedAfter) params.set('subscribed_after', subscribedAfter)
    const page: Collection<AWeberSubscriber> = await (
      await this.request(`${this.listUrl(listId)}/subscribers?${params}`)
    ).json()
    return page.entries
  }

  /**
   * Set one custom field. AWeber may clear custom fields that are missing from
   * an update, so read the current ones and send them all back. Can add a tag
   * in the same update; AWeber keeps the subscriber's other tags.
   */
  async setCustomField(subscriberLink: string, name: string, value: string, addTag?: string) {
    const subscriber: AWeberSubscriber = await (await this.request(subscriberLink)).json()
    await this.request(subscriberLink, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        custom_fields: { ...subscriber.custom_fields, [name]: value },
        ...(addTag && { tags: { add: [addTag] } }),
      }),
    })
  }
}
