'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { AppShell } from '@/app/components/app-shell'
import { formatDate } from '@/lib/utils'
import {
  aweberSignupSnippet, countSnippet, facebookLink, hubLink, pixelSignupSnippet, pixelThankYouSnippet,
  shareLinkSnippet,
} from '@/lib/referral-snippets'
import type { ReferralProgram, ReferralSyncRun, Referrer } from '@/types/database'

type Data = {
  program: ReferralProgram
  referrers: Pick<Referrer, 'id' | 'external_id' | 'email' | 'aweber_lookup_failed_at' | 'share_code' | 'click_count' | 'conversion_count' | 'synced_count'>[]
  sync_runs: ReferralSyncRun[]
  stats: { referrers: number; clicks: number; conversions: number }
}

export default function ReferralProgramPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [baseUrl, setBaseUrl] = useState(process.env.NEXT_PUBLIC_APP_URL || '')

  const load = useCallback(async () => {
    const response = await fetch(`/api/referral-programs/${id}`)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Failed to load program')
    setData(body)
  }, [id])

  useEffect(() => {
    setBaseUrl((prev) => (prev || window.location.origin).replace(/\/$/, ''))
    load().catch((err) => setError(err.message))
  }, [load])

  const sync = async () => {
    setSyncing(true)
    setError(null)
    try {
      // Big lists take several requests; each one continues where the last stopped
      let result: { status: string; error?: string; rateLimited?: boolean }
      do {
        const response = await fetch(`/api/referral-programs/${id}/sync`, { method: 'POST' })
        result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Sync failed')
        if (result.rateLimited) {
          // AWeber's limit is per minute
          setWaiting(true)
          await new Promise((resolve) => setTimeout(resolve, 60_000))
          setWaiting(false)
        }
      } while (result.status === 'partial' && (!result.error || result.rateLimited))
      if (result.status === 'busy') setError('A sync is already running.')
      await load()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSyncing(false)
      setWaiting(false)
    }
  }

  const toggleActive = async () => {
    const response = await fetch(`/api/referral-programs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: !data!.program.is_active }),
    })
    if (!response.ok) setError((await response.json()).error)
    else load().catch((err) => setError(err.message))
  }

  const remove = async () => {
    if (!confirm(`Delete "${data!.program.name}"? Its share links will stop working and all referral data will be lost.`)) return
    const response = await fetch(`/api/referral-programs/${id}`, { method: 'DELETE' })
    if (!response.ok) setError((await response.json()).error)
    else router.push('/referrals')
  }

  if (!data) {
    return (
      <AppShell active="referrals">
        {error ? <div className="wmd-form-error">{error}</div> : <div className="wmd-list-empty wmd-card">Loading…</div>}
      </AppShell>
    )
  }

  const { program, referrers, stats, sync_runs: syncRuns } = data
  const isAWeber = program.provider === 'aweber'

  return (
    <AppShell active="referrals">
      <header className="wmd-pagehead">
        <div>
          <div className="wmd-crumbs"><Link href="/referrals">Referrals</Link></div>
          <h1 className="wmd-pageh">{program.name}</h1>
          <p className="wmd-pagedeck">{program.is_active ? 'Live' : 'Paused'} · sends friends to {program.destination_url}</p>
        </div>
        <div className="wmd-pageactions">
          <a className="wmd-btn-ghost" href={`/api/referral-programs/${id}?format=csv`}>Export CSV</a>
          <button className="wmd-btn-ghost" onClick={toggleActive}>{program.is_active ? 'Pause' : 'Resume'}</button>
          <button className="wmd-btn-ghost wmd-btn-warn" onClick={remove}>Delete</button>
        </div>
      </header>

      {error && <div className="wmd-form-error">{error}</div>}

      <section className="wmd-stat-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Stat label="Referrals" value={stats.conversions} note={isAWeber ? 'confirmed subscribers' : 'signups'} />
        <Stat label="Clicks" value={stats.clicks} note={isAWeber ? 'on share page links, bots excluded' : 'on share links, bots excluded'} />
        <Stat label="Referrers" value={stats.referrers} note={isAWeber ? 'have a personal link' : 'opened their personal link'} />
      </section>

      {isAWeber && (
        <section className="wmd-card">
          <div className="wmd-card-head">
            <div>
              <h2 className="wmd-card-h">AWeber sync</h2>
              <div className="wmd-card-meta">
                {program.last_synced_at ? `Last synced ${formatDate(program.last_synced_at)}` : 'Not synced yet'} · runs daily while live
              </div>
            </div>
            <button className="wmd-btn-ghost" onClick={sync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
          </div>
          {waiting && (
            <p className="wmd-card-body" style={{ fontSize: 13, color: 'var(--ink-2)' }}>
              AWeber limits how fast we can update subscribers. Keep this page open; the sync continues in a minute.
            </p>
          )}
          {program.sync_error && !syncing && (
            <div className="wmd-card-body">
              <div className="wmd-form-error">
                {program.sync_error}{' '}
                <a href="/api/aweber/connect" style={{ fontWeight: 600, textDecoration: 'underline' }}>Reconnect AWeber</a>
              </div>
            </div>
          )}
          {syncRuns.length > 0 && <SyncHistory runs={syncRuns} />}
        </section>
      )}

      <section className="wmd-listcard">
        <div className="wmd-card-head">
          <h2 className="wmd-card-h">Top referrers</h2>
          {stats.referrers > referrers.length && (
            <div className="wmd-card-meta">Showing {referrers.length} of {stats.referrers.toLocaleString()}. Export for the rest.</div>
          )}
        </div>
        {referrers.length === 0 ? (
          <div className="wmd-list-empty">{isAWeber ? 'No clicks or referrals yet.' : 'Nobody has opened their personal link yet.'}</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--ink-3)', fontSize: 12 }}>
                  {isAWeber && <th style={{ ...cell, textAlign: 'left' }}>Email</th>}
                  <th style={{ ...cell, textAlign: 'left' }}>Subscriber ID</th>
                  <th style={{ ...cell, textAlign: 'left' }}>Share code</th>
                  <th style={cell}>Clicks</th>
                  <th style={cell}>Referrals</th>
                  {isAWeber && <th style={cell}>In AWeber</th>}
                </tr>
              </thead>
              <tbody>
                {referrers.map((r) => (
                  <tr key={r.id} style={{ borderTop: '1px solid var(--line-2)' }}>
                    {isAWeber && (
                      <td style={{ ...cell, textAlign: 'left', color: r.email ? undefined : 'var(--ink-3)' }}>
                        {r.email ?? (r.aweber_lookup_failed_at ? 'Not on the list' : 'Added at next sync')}
                      </td>
                    )}
                    <td style={{ ...cell, ...mono }}>{r.external_id}</td>
                    <td style={{ ...cell, ...mono }}>{r.share_code}</td>
                    <td style={cell}>{r.click_count.toLocaleString()}</td>
                    <td style={{ ...cell, fontWeight: 700 }}>{r.conversion_count.toLocaleString()}</td>
                    {isAWeber && <td style={cell}>{r.synced_count.toLocaleString()}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="wmd-card">
        <div className="wmd-card-head"><h2 className="wmd-card-h">Setup</h2></div>
        <div className="wmd-form">
          {isAWeber ? (
            <>
              <Snippet
                title="1. Add this to your signup page"
                hint="It passes the referral along with your AWeber form, and gives each new subscriber their own link in time for your welcome email. Replace any older version. The form must be part of the page, not in an iframe."
                code={aweberSignupSnippet(program)}
              />
              <Snippet
                title="2. Show their share link in your emails"
                hint="Current subscribers get their link from the sync. Until then, this shows their share page instead."
                code={shareLinkSnippet(baseUrl, program)}
              />
              <Snippet
                title="3. Add a “Share on Facebook” button"
                hint="Use this as the button’s link. Clicks on links shared from emails aren’t counted, but signups are."
                code={facebookLink(program)}
              />
              <Snippet
                title="4. Link to their share page"
                hint="It has copy and share buttons, and shows how many friends have joined."
                code={hubLink(baseUrl, program, 'aweber')}
              />
              <Snippet
                title="5. Show the count in an email"
                hint="The field is blank until someone’s first referral, so this shows nothing for them. At that point the sync also tags them first-referral, which you can use to start an automation."
                code={countSnippet(program)}
              />
            </>
          ) : (
            <>
              <Snippet
                title="1. Link to this in your emails"
                hint="Replace SUBSCRIBER_ID with your provider’s merge tag for a unique subscriber ID. Without one, the page asks for their email."
                code={hubLink(baseUrl, program, 'other')}
              />
              <Snippet
                title="Sending with AWeber? Use this link instead"
                hint="It has AWeber’s subscriber variable filled in. To save referral counts to AWeber too, create an AWeber program."
                code={hubLink(baseUrl, program, 'aweber')}
              />
              <Snippet
                title="2. Add this to your signup page"
                hint="It remembers who referred the visitor."
                code={pixelSignupSnippet(program)}
              />
              <Snippet
                title="3. Add this to your thank-you page"
                hint="It must be on the same domain as the signup page, or receive ?ref= in its URL."
                code={pixelThankYouSnippet(baseUrl, program)}
              />
            </>
          )}
        </div>
      </section>
    </AppShell>
  )
}

const cell: React.CSSProperties = { padding: '12px 22px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
const mono: React.CSSProperties = { textAlign: 'left', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12 }

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

function describeRun(run: ReferralSyncRun) {
  const parts = [
    `Checked ${plural(run.subscribers_checked, 'recent subscriber')}`,
    run.referrals_found ? `found ${plural(run.referrals_found, 'new referral')}` : 'no new referrals',
  ]
  if (run.counts_updated) parts.push(`updated ${plural(run.counts_updated, 'count')} in AWeber`)
  if (run.links_added) parts.push(`saved ${plural(run.links_added, 'share code')} to AWeber`)
  if (run.referrers_not_found) parts.push(`couldn’t find ${plural(run.referrers_not_found, 'referrer')} on the list`)
  return `${parts.join(', ')}.`
}

function SyncHistory({ runs }: { runs: ReferralSyncRun[] }) {
  const [last, ...earlier] = runs
  return (
    <div className="wmd-card-body" style={{ fontSize: 13, color: 'var(--ink-2)' }}>
      <p>{describeRun(last)}{last.status === 'partial' && ' Not finished yet; the next sync continues from here.'}</p>
      {earlier.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Earlier syncs</summary>
          <ul>
            {earlier.map((run) => (
              <li key={run.id} style={{ borderTop: '1px solid var(--line-2)', padding: '10px 0', marginTop: 10 }}>
                <div style={{ color: 'var(--ink-3)', fontSize: 12 }}>
                  {formatDate(run.started_at)} · {run.trigger === 'manual' ? 'Sync now' : 'Daily sync'}
                  {run.status === 'partial' && ' · Not finished'}
                </div>
                {describeRun(run)}
                {run.error && <div style={{ color: '#b8401e' }}>{run.error}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="wmd-stat-card">
      <div className="wmd-stat-lbl">{label}</div>
      <div className="wmd-stat-num">{value.toLocaleString()}</div>
      <div className="wmd-stat-trend">{note}</div>
    </div>
  )
}

function Snippet({ title, hint, code }: { title: string; hint: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div className="wmd-form-row">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="wmd-form-label">{title}</span>
        <button type="button" className="wmd-link-copy" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <span className="wmd-form-hint">{hint}</span>
      <pre style={{ background: 'var(--bg-2)', borderRadius: 10, padding: '12px 14px', fontSize: 12, overflow: 'auto', maxHeight: 180 }}>{code}</pre>
    </div>
  )
}
