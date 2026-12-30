'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { AppShell } from '@/app/components/app-shell'
import { formatDate } from '@/lib/utils'
import type { ReferralProgram } from '@/types/database'

type ProgramRow = ReferralProgram & { referrer_count: number; conversion_count: number }

export default function ReferralsPage() {
  const [programs, setPrograms] = useState<ProgramRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/referral-programs')
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Failed to fetch referral programs')
        setPrograms(data.programs)
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <AppShell active="referrals">
      <header className="wmd-pagehead">
        <div>
          <div className="wmd-crumbs">Referrals</div>
          <h1 className="wmd-pageh">Referral programs.</h1>
          <p className="wmd-pagedeck">Give every subscriber a personal link and see who brings in new people.</p>
        </div>
        <div className="wmd-pageactions">
          <Link className="wmd-btn-primary" href="/referrals/new">+ New program</Link>
        </div>
      </header>

      {error && <div className="wmd-form-error">{error}</div>}

      <section className="wmd-listcard">
        {loading && <div className="wmd-list-empty">Loading programs…</div>}
        {!loading && !error && programs.length === 0 && (
          <div className="wmd-list-empty">
            No referral programs yet.{' '}
            <Link href="/referrals/new" style={{ color: 'var(--accent)', fontWeight: 600 }}>Create your first one →</Link>
          </div>
        )}
        {programs.map((program) => (
          <Link
            key={program.id}
            href={`/referrals/${program.id}`}
            className="wmd-list-row"
            style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '16px 22px' }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="wmd-row-title">{program.name}</div>
              <div className="wmd-row-sub">
                {program.is_active ? 'Live' : 'Paused'} · {program.provider === 'aweber' ? 'AWeber' : 'Any ESP'} · {formatDate(program.created_at)}
              </div>
            </div>
            <div className="wmd-c-num">
              <div className="wmd-row-mid">{program.referrer_count.toLocaleString()}</div>
              <div className="wmd-row-sub">referrers</div>
            </div>
            <div className="wmd-c-num">
              <div className="wmd-row-mid">{program.conversion_count.toLocaleString()}</div>
              <div className="wmd-row-sub">referrals</div>
            </div>
          </Link>
        ))}
      </section>
    </AppShell>
  )
}
