'use client'

import { useEffect, useRef, useState } from 'react'
import { formatAnswerValue } from '@/lib/utils'

export type PublicSurvey = { id: string; question: string | null; require_name: boolean }
type Props = { survey: PublicSurvey; answerValue: string; hashMd5: string }

/** Records the answer they clicked in the email. Returns null if it couldn't be saved. */
async function recordClick({ survey, answerValue, hashMd5 }: Props): Promise<{ id: string; has_details: boolean } | null> {
  try {
    const response = await fetch('/api/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        survey_id: survey.id,
        answer_value: answerValue,
        hash_md5: hashMd5 || undefined,
      }),
      keepalive: true, // still save it if they close the page right away
    })
    return response.ok ? (await response.json()).response : null
  } catch {
    return null
  }
}

export function SurveyForm({ survey, answerValue, hashMd5 }: Props) {
  // The form shows right away, so submitting may have to wait for this
  const click = useRef<ReturnType<typeof recordClick> | null>(null)
  const [recorded, setRecorded] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  // Until the page's script is running, submitting would reload the page and lose their answer
  const [ready, setReady] = useState(false)

  useEffect(() => setReady(true), [])

  useEffect(() => {
    if (!answerValue || click.current) return
    click.current = recordClick({ survey, answerValue, hashMd5 })
    click.current.then((response) => {
      if (!response) return
      setRecorded(true)
      // If returning visitor already submitted details, show success state
      if (response.has_details) setSuccess(true)
    })
  }, [survey, answerValue, hashMd5])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // Read from the form, since they may have typed before the script was running
    const form = new FormData(e.currentTarget)
    const freeResponse = String(form.get('free_response') ?? '').trim()
    const respondentName = String(form.get('name') ?? '').trim()
    setError(null)
    setSubmitting(true)

    try {
      if (!freeResponse && !respondentName) {
        setError('Please add a response or your name before submitting.')
        setSubmitting(false)
        return
      }

      // Try again if saving the click failed
      let recordedClick = await click.current
      if (!recordedClick && answerValue) {
        click.current = recordClick({ survey, answerValue, hashMd5 })
        recordedClick = await click.current
      }
      if (!recordedClick) throw new Error('We could not save your answer. Please try again.')

      // Update existing response with additional details
      const response = await fetch('/api/responses', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          response_id: recordedClick.id,
          free_response: freeResponse,
          respondent_name: respondentName || undefined,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to update response')
      }

      setSuccess(true)
    } catch (err: any) {
      setError(err.message || 'An error occurred')
    } finally {
      setSubmitting(false)
    }
  }

  if (success) {
    return (
      <div className="min-h-screen flex flex-col items-start sm:items-center justify-center bg-white pt-8 sm:pt-0">
        <div className="max-w-md w-full px-6">
          <div className="border border-slate-200 rounded-xl shadow-sm p-8">
            <div className="text-center">
              <div className="mb-4">
                <svg
                  className="mx-auto h-16 w-16 text-green-500"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </div>
              <h1 className="text-2xl font-bold mb-2 text-gray-900">Thank You!</h1>
              <p className="text-gray-600">Your response has been submitted successfully.</p>
            </div>
          </div>
        </div>
        <div className="mt-12 mb-6">
          <span className="text-xs text-gray-400">Powered by Backtalk</span>
        </div>
      </div>
    )
  }

  const displayAnswer = formatAnswerValue(answerValue)

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white pt-8 sm:pt-0 sm:py-12 px-4">
      <div className="max-w-2xl w-full">

          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label className="block text-lg font-semibold text-gray-900 mb-3">
                {survey.question || `Tell me about your answer: ${displayAnswer}`}
              </label>
              <textarea
                name="free_response"
                rows={6}
                placeholder="Share your thoughts here... (optional)"
                className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#e66b67] focus:border-transparent resize-y text-slate-900"
              />
              <p className="mt-2 text-sm text-gray-500">{recorded && 'Your initial response has been recorded. '}You can optionally provide more details above.</p>
            </div>

            {survey.require_name && (
              <div>
                <label htmlFor="name" className="block text-sm font-semibold text-gray-900 mb-2">
                  Your Name <span className="font-normal text-gray-400">(optional)</span>
                </label>
                <input
                  id="name"
                  type="text"
                  name="name"
                  placeholder="Enter your name"
                  className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#e66b67] focus:border-transparent text-slate-900"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !ready}
              className="w-full py-3 px-4 bg-[#e66b67] text-white font-semibold rounded-lg hover:bg-[#c95551] focus:outline-none focus:ring-2 focus:ring-[#e66b67] focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition"
            >
              {submitting ? 'Submitting...' : 'Submit'}
            </button>
          </form>
      </div>
      <div className="mt-12 mb-6">
        <span className="text-xs text-gray-400">Powered by Backtalk</span>
      </div>
    </div>
  )
}
