'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AppShell } from '@/app/components/app-shell'

type AWeberStatus = {
  configured: boolean
  connected: boolean
  lists: { id: string; name: string }[]
  error?: string
}

export default function NewReferralProgramPage() {
  const router = useRouter()
  const [provider, setProvider] = useState<'pixel' | 'aweber'>('aweber')
  const [name, setName] = useState('')
  const [destinationUrl, setDestinationUrl] = useState('')
  const [aweber, setAWeber] = useState<AWeberStatus | null>(null)
  const [listId, setListId] = useState('')
  const [refField, setRefField] = useState('referred_by')
  const [countField, setCountField] = useState('referral_count')
  const [shareField, setShareField] = useState('share_code')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    // Set when returning from AWeber's sign-in page
    const returned = new URLSearchParams(window.location.search).get('aweber')
    if (returned === 'error') setError('Could not connect AWeber. Please try again.')

    fetch('/api/aweber')
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        setAWeber(data)
      })
      .catch((err) => setError(err.message))
  }, [])

  const disconnect = async () => {
    if (!confirm('Disconnect AWeber? Existing AWeber programs will stop syncing until you reconnect.')) return
    const response = await fetch('/api/aweber', { method: 'DELETE' })
    if (response.ok) setAWeber((prev) => prev && { ...prev, connected: false, lists: [], error: undefined })
    else setError((await response.json()).error)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const response = await fetch('/api/referral-programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          destination_url: destinationUrl,
          provider,
          ...(provider === 'aweber' && {
            aweber_list_id: listId,
            aweber_ref_field: refField,
            aweber_count_field: countField,
            aweber_share_field: shareField,
          }),
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to create program')
      router.push(`/referrals/${data.program.id}`)
    } catch (err: any) {
      setError(err.message)
      setSaving(false)
    }
  }

  const providerOption = (value: 'pixel' | 'aweber', label: string, hint: string) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
      <input
        type="radio"
        name="provider"
        checked={provider === value}
        onChange={() => setProvider(value)}
        style={{ accentColor: 'var(--accent)', marginTop: 4 }}
      />
      <span>
        <span className="wmd-form-label">{label}</span>
        <span className="wmd-form-hint" style={{ display: 'block', marginTop: 2 }}>{hint}</span>
      </span>
    </label>
  )

  return (
    <AppShell active="referrals">
      <header className="wmd-pagehead">
        <div>
          <div className="wmd-crumbs">
            <Link href="/referrals">Referrals</Link>
            <span className="wmd-crumb-sep">/</span>
            <span style={{ color: 'var(--ink-2)', textTransform: 'none', letterSpacing: 0, fontSize: 13 }}>New</span>
          </div>
          <h1 className="wmd-pageh">Start a referral program.</h1>
        </div>
      </header>

      <section className="wmd-card" style={{ maxWidth: 640 }}>
        <form onSubmit={handleSubmit} className="wmd-form">
          {error && <div className="wmd-form-error">{error}</div>}

          <div className="wmd-form-row" style={{ gap: 12 }}>
            {providerOption('aweber', 'AWeber', 'Counts confirmed subscribers from your list and saves each referrer’s total to a custom field.')}
            {providerOption('pixel', 'Another email provider', 'A snippet on your thank-you page counts signups.')}
          </div>

          <div className="wmd-form-row">
            <label className="wmd-form-label" htmlFor="name">Program name</label>
            <input id="name" className="wmd-form-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Share the Saturday Memo" />
            <span className="wmd-form-hint">Subscribers see this above their personal link.</span>
          </div>

          <div className="wmd-form-row">
            <label className="wmd-form-label" htmlFor="destination">Signup page</label>
            <input id="destination" type="url" className="wmd-form-input" required value={destinationUrl} onChange={(e) => setDestinationUrl(e.target.value)} placeholder="https://example.com/subscribe" />
            <span className="wmd-form-hint">Where friends land. You need to be able to add a script to it.</span>
          </div>

          {provider === 'aweber' && !aweber && !error && <span className="wmd-form-hint">Checking AWeber…</span>}
          {provider === 'aweber' && aweber && !aweber.configured && (
            <div className="wmd-form-error">
              AWeber isn&apos;t set up on this server. Add AWEBER_CLIENT_ID and AWEBER_CLIENT_SECRET (see SETUP.md).
            </div>
          )}
          {provider === 'aweber' && aweber?.configured && (!aweber.connected || aweber.error) && (
            <div className="wmd-form-row">
              {aweber.error && <div className="wmd-form-error">{aweber.error}</div>}
              <a href="/api/aweber/connect" className="wmd-btn-ghost" style={{ alignSelf: 'flex-start' }}>
                {aweber.connected ? 'Reconnect AWeber' : 'Connect AWeber'}
              </a>
            </div>
          )}
          {provider === 'aweber' && aweber?.connected && !aweber.error && (
            <>
              <div className="wmd-form-row">
                <label className="wmd-form-label" htmlFor="list">AWeber list</label>
                <select id="list" className="wmd-form-input" required value={listId} onChange={(e) => setListId(e.target.value)}>
                  <option value="">Choose a list</option>
                  {aweber.lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
                </select>
                <span className="wmd-form-hint">
                  Both your current subscribers and the people they refer must be on this list.{' '}
                  <button type="button" onClick={disconnect} style={{ color: 'var(--accent)', fontWeight: 600 }}>Disconnect AWeber</button>
                </span>
              </div>
              <div className="wmd-form-row">
                <label className="wmd-form-label" htmlFor="count-field">Custom field for the referral count</label>
                <input id="count-field" className="wmd-form-input" required value={countField} onChange={(e) => setCountField(e.target.value)} />
              </div>
              <div className="wmd-form-row">
                <label className="wmd-form-label" htmlFor="ref-field">Custom field for who referred them</label>
                <input id="ref-field" className="wmd-form-input" required value={refField} onChange={(e) => setRefField(e.target.value)} />
              </div>
              <div className="wmd-form-row">
                <label className="wmd-form-label" htmlFor="share-field">Custom field for their share code</label>
                <input id="share-field" className="wmd-form-input" required value={shareField} onChange={(e) => setShareField(e.target.value)} />
                <span className="wmd-form-hint">We&apos;ll add these fields to your AWeber list if they don&apos;t exist yet.</span>
              </div>
            </>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
            <button
              type="submit"
              className="wmd-btn-primary"
              disabled={saving || (provider === 'aweber' && (!aweber?.connected || !!aweber.error))}
            >
              {saving ? 'Creating…' : 'Create program'}
            </button>
            <Link href="/referrals" className="wmd-btn-ghost">Cancel</Link>
          </div>
        </form>
      </section>
    </AppShell>
  )
}
