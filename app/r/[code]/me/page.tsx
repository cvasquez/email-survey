'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'

type Hub = {
  name: string
  share_url?: string
  referral_count?: number
  updates_daily?: boolean
  needs_email?: boolean
}

const inputClass =
  'w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#e66b67] focus:border-transparent text-slate-900'
const buttonClass =
  'w-full py-3 px-4 bg-[#e66b67] text-white font-semibold rounded-lg hover:bg-[#c95551] focus:outline-none focus:ring-2 focus:ring-[#e66b67] focus:ring-offset-2 disabled:opacity-50 transition'
const secondaryButtonClass =
  'w-full py-3 px-4 border border-gray-200 text-gray-900 font-semibold rounded-lg hover:bg-gray-50 transition'

function ReferralHub() {
  // This folder shares its URL segment with share links; here it's the program's link ID
  const { code: program } = useParams<{ code: string }>()
  const subscriberId = useSearchParams().get('id') || ''

  const [hub, setHub] = useState<Hub | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [copied, setCopied] = useState(false)
  const [canShare, setCanShare] = useState(false)
  const [isTouch, setIsTouch] = useState(false)

  const load = useCallback(async (id: string) => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/referrals/hub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ program, id }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Something went wrong')
      setHub(data)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [program])

  useEffect(() => {
    setCanShare(typeof navigator.share === 'function')
    setIsTouch(window.matchMedia('(pointer: coarse)').matches)
    load(subscriberId)
  }, [load, subscriberId])

  const copy = async () => {
    await navigator.clipboard.writeText(hub!.share_url!)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  let content
  if (!hub) {
    content = loading
      ? <p className="text-gray-500 text-center">Just one sec...</p>
      : <p className="text-gray-600 text-center">{error}</p>
  } else if (hub.share_url) {
    const count = hub.referral_count ?? 0
    // Phones share with a tap; on computers copying is easier
    const shareFirst = canShare && isTouch
    const copyButton = (
      <button key="copy" onClick={copy} className={shareFirst ? secondaryButtonClass : buttonClass}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    )
    const shareButton = canShare && (
      <button
        key="share"
        onClick={() => navigator.share({ url: hub.share_url }).catch(() => {})}
        className={shareFirst ? buttonClass : secondaryButtonClass}
      >
        Share
      </button>
    )
    content = (
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-gray-900">Share {hub.name} with a friend</h1>
          <p className="text-gray-600">
            Send this link to anyone who&apos;d like it. We&apos;ll keep track of who signs up.
          </p>
        </div>
        <div className="rounded-lg bg-[#fff4ec] px-4 py-3">
          <p className="font-semibold text-gray-900">
            {count === 0
              ? 'When a friend signs up, you’ll see it here.'
              : `${count.toLocaleString()} ${count === 1 ? 'friend has' : 'friends have'} joined through your link. Thank you!`}
          </p>
          {hub.updates_daily && <p className="mt-1 text-sm text-gray-600">Updated daily</p>}
        </div>
        <div>
          <label htmlFor="share-url" className="block text-sm font-semibold text-gray-900 mb-2">
            Your personal link
          </label>
          <input id="share-url" readOnly value={hub.share_url} onFocus={(e) => e.target.select()} className={inputClass} />
        </div>
        <div className="space-y-3">{shareFirst ? [shareButton, copyButton] : [copyButton, shareButton]}</div>
      </div>
    )
  } else {
    content = (
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault()
          load(email)
        }}
      >
        <h1 className="text-2xl font-bold text-gray-900">{hub.name}</h1>
        <div>
          <label htmlFor="email" className="block text-sm font-semibold text-gray-900 mb-2">
            Enter the email address you&apos;re subscribed with to get your link
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
          />
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={loading} className={buttonClass}>Get my link</button>
      </form>
    )
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white px-4 py-8">
      <div className="max-w-md w-full">{content}</div>
      <p className="mt-12 text-xs text-gray-500">
        Powered by{' '}
        <a href="https://www.backtalk.to" target="_blank" rel="noopener" className="underline hover:text-gray-700">
          Backtalk
        </a>
      </p>
    </div>
  )
}

export default function ReferralHubPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white" />}>
      <ReferralHub />
    </Suspense>
  )
}
