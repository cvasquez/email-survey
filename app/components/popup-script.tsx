'use client'

import { useEffect, useRef } from 'react'
import Script from 'next/script'
import { usePathname } from 'next/navigation'

const PROD_SRC =
  'https://clickpop.optin.com/content.js?account=cafe8afa-5d70-4100-a8c8-feb3d8115a49'
const TEST_SRC =
  'https://cdn.optintest.com/content.js?account=8c3f3496-5006-4148-ab84-37066775e2df'

const MARKETING_PATHS = ['/', '/tutorials']
const FORM_TEST_PATHS = ['/once-visitor', '/once-session', '/once-1-day', '/every-page-load']

/** Outside code can read anything on the page, so keep it off login, the app and surveys. */
export default function PopupScript() {
  const pathname = usePathname() ?? ''
  const isTest = pathname.startsWith('/test-')
  const allowed = isTest || MARKETING_PATHS.includes(pathname) || FORM_TEST_PATHS.includes(pathname)
  const loaded = useRef(false)

  useEffect(() => {
    if (allowed) loaded.current = true
    // In-app links keep loaded scripts running; only a full page load removes them
    else if (loaded.current) window.location.reload()
  }, [allowed, pathname])

  if (!allowed) return null
  const src = isTest ? TEST_SRC : PROD_SRC
  return <Script key={src} src={src} strategy="afterInteractive" />
}
