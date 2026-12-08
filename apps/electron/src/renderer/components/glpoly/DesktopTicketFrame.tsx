import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { onAuthChange, readToken } from './lib/auth'
import { desktopTicket, type DesktopView } from './lib/desktopTicket'

type Load = { token: string; view: DesktopView; url: string } | { token: string; view: DesktopView; error: string }

export function DesktopTicketFrame({ view, title, style, allow }: {
  view: DesktopView
  title: string
  style: CSSProperties
  allow?: string
}): ReactNode {
  const token = useSyncExternalStore(onAuthChange, readToken)
  const [load, setLoad] = useState<Load | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (token === '') return
    const request = new AbortController()
    void desktopTicket(view, request.signal).then(
      url => { if (!request.signal.aborted) setLoad({ token, view, url }) },
      error => {
        if (!request.signal.aborted) setLoad({ token, view, error: error instanceof Error ? error.message : '页面暂时无法打开' })
      },
    )
    return () => { request.abort() }
  }, [token, view, attempt])

  if (token === '') return null
  if (load?.token !== token || load.view !== view) return <div role="status">正在打开{title}…</div>
  if ('error' in load) {
    return (
      <div role="status">
        {load.error} <button type="button" onClick={() => { setLoad(null); setAttempt(value => value + 1) }}>重试</button>
      </div>
    )
  }
  return <iframe src={load.url} title={title} style={style} allow={allow} referrerPolicy="no-referrer" />
}
