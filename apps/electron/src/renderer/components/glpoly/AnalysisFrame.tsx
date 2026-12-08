/**
 * AnalysisFrame - 研发分析（服务端页面）
 *
 * 与 KbPane 同样走原生 WebContentsView 嵌入，理由见 KbPane 顶部注释：
 * iframe 的第三方 cookie 会让登录态时有时无。
 *
 * 服务端路由 /kb/analysis 实测存在（无票 401），历史上 `/api/analysis/*`
 * 曾因云网关剥前缀导致 404，已在 2026-12-07 修好。
 */
import type { CSSProperties, ReactNode } from 'react'
import { useDesktopTicketUrl } from './lib/useDesktopTicketUrl'
import { GlpolyEmbedView } from './GlpolyEmbedView'

export function AnalysisFrame(): ReactNode {
  const ticket = useDesktopTicketUrl('analysis')

  if (ticket.loading) {
    return <div style={S.hint}>正在换取页面登录…</div>
  }
  if (ticket.url === null) {
    return <div style={S.hint}>研发分析暂时无法打开：{ticket.error ?? '未知原因'}</div>
  }
  return (
    <div style={S.root}>
      <GlpolyEmbedView url={ticket.url} loadingLabel="正在加载研发分析…" />
    </div>
  )
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  hint: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%',
    fontSize: 12, color: '#a3a3a3',
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
