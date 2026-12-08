import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { desktopTicket, type DesktopView } from './lib/desktopTicket'

export function DeskFrame({ view, title, style, allow }: {
  view: DesktopView; title: string; style: CSSProperties; allow?: string
}): ReactNode {
  const [result, setResult] = useState<{ view: string; url?: string; message?: string }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void desktopTicket(view, controller.signal).then(url => {
      if (!controller.signal.aborted) setResult({ view, url })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ view, message: String(error.message ?? error) })
    })
    return () => controller.abort()
  }, [view, attempt])

  if (result?.view !== view) return <div role="status" style={{ padding: 16 }}>正在连接 {title}…</div>
  if (result.url === undefined) return (
    <div role="status" style={{ padding: 16 }}>
      {result.message} <button type="button" onClick={() => { setResult(undefined); retry(n => n + 1) }}>重试</button>
    </div>
  )
  return <iframe src={result.url} title={title} style={style} allow={allow} referrerPolicy="no-referrer" />
}
