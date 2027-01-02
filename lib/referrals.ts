import { createHash } from 'crypto'
import { customAlphabet } from 'nanoid'

export const createCode = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10)

export const isCode = (value: string) => /^[0-9a-z]{10}$/.test(value)

const md5 = (value: string) => createHash('md5').update(value).digest('hex')

/** We can't tell whether an ESP lowercases before hashing, so match either form. */
export function emailHashes(email: string): string[] {
  const trimmed = email.trim()
  return Array.from(new Set([md5(trimmed.toLowerCase()), md5(trimmed)]))
}

// AWeber previews and test emails have no subscriber, so they hash an empty email
const EMPTY_MD5 = 'd41d8cd98f00b204e9800998ecf8427e'

/**
 * Clean up a subscriber ID from an email link. Emails are hashed so we never
 * store them. Returns null for blanks and merge tags the ESP didn't fill in.
 */
export function normalizeSubscriberId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value || value.length > 254) return null
  if (/[{}[\]<>]|\*\||\|\*|%%|^%.*%$/.test(value)) return null
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return emailHashes(value)[0]
  if (value.toLowerCase() === EMPTY_MD5) return null
  if (/^[0-9a-f]{32}$/i.test(value)) return value.toLowerCase()
  return value
}

export function parseHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

export function getClientIp(request: Request): string | null {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    null
  )
}

export function getAppUrl(request: { url: string }): string {
  return (process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/$/, '')
}
