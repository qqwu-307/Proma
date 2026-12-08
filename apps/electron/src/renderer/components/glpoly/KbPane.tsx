/**
 * KbPane - GLPOLY 知识库服务端页面容器
 *
 * 服务端渲染的视图（我的记忆 / AI 听记 / 文档清单）通过一次性 ticket 换取登录地址，
 * 再用**原生 WebContentsView** 嵌入（不是 iframe）。
 *
 * 为什么不用 iframe：登录靠 kb_sid cookie，iframe 里是第三方上下文，
 * SameSite=Lax 在跨站 frame 的 302 上不携带，登录态会时有时无。
 * 原生视图是顶层 WebContents，cookie 为一方，302 正常携带。
 */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { API_ORIGIN, signOut } from './lib/auth'
import type { KbView } from './lib/open'
import { useDesktopTicketUrl } from './lib/useDesktopTicketUrl'
import { GlpolyEmbedView } from './GlpolyEmbedView'

export const BASE = API_ORIGIN
export { TOKEN_KEY } from './lib/auth'

/**
 * 可切换的服务端视图。
 *
 * 不要加 `mail`：服务端 `/kb/mail` 实测 404（该页不存在），
 * 邮箱走原生 MailPane。
 * 2026-12-08 实测：/kb/memory 与 /kb/analysis 无票 401；
 * /kb/meeting 与 /kb/docs 无票 302 → /kb/。
 */
const VIEWS = [
  { id: 'memory', label: '我的记忆' },
  { id: 'meeting', label: 'AI 会议听记' },
  { id: 'docs', label: '文档清单' },
] as const

export function KbPane({ initialView = 'memory' }: { initialView?: KbView }): ReactNode {
  const [view, setView] = useState<KbView>(initialView)
  const [signOutError, setSignOutError] = useState('')
  const ticket = useDesktopTicketUrl(view)

  return (
    <div style={S.root}>
      <div style={S.bar}>
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            style={v.id === view ? S.chipActive : S.chip}
            onClick={() => setView(v.id)}
          >
            {v.label}
          </button>
        ))}
        <span style={S.spacer} />
        <button
          type="button"
          style={S.link}
          title="清除本机令牌"
          onClick={() => {
            void signOut().catch((e: unknown) => {
              setSignOutError(e instanceof Error ? e.message : String(e))
            })
          }}
        >
          换令牌
        </button>
      </div>

      {(signOutError !== '' || ticket.error !== null) && (
        <div style={S.errorBox} role="status">
          {signOutError !== '' ? signOutError : ticket.error}
        </div>
      )}

      <div style={S.frameWrap}>
        {ticket.loading && (
          <div style={S.hint}>正在换取页面登录…</div>
        )}
        {!ticket.loading && ticket.url !== null && (
          <GlpolyEmbedView
            url={ticket.url}
            loadingLabel="正在加载页面…"
            className="h-full"
          />
        )}
        {!ticket.loading && ticket.url === null && ticket.error !== null && (
          <div style={S.hint}>页面无法打开：{ticket.error}</div>
        )}
      </div>
    </div>
  )
}

/** Tab chip title shown in the sidebar header. */
export function KbTabTitle(): ReactNode {
  return <span>知识库</span>
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } as CSSProperties,
  bar: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
    borderBottom: '1px solid #e3e6eb', flex: 'none',
  } as CSSProperties,
  chip: {
    padding: '3px 10px', borderRadius: 999, border: '1px solid #e3e6eb',
    background: 'transparent', fontSize: 12, cursor: 'pointer', color: 'inherit',
  } as CSSProperties,
  chipActive: {
    padding: '3px 10px', borderRadius: 999, border: '1px solid #10B3A5',
    background: 'rgba(16,179,165,0.10)', color: '#0E8F84', fontSize: 12,
    fontWeight: 600, cursor: 'pointer',
  } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  link: {
    border: 'none', background: 'none', fontSize: 11, cursor: 'pointer',
    color: '#667085',
  } as CSSProperties,
  errorBox: {
    padding: '6px 10px', fontSize: 12, color: '#b91c1c', background: '#fef2f2', flex: 'none',
  } as CSSProperties,
  frameWrap: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' } as CSSProperties,
  hint: {
    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 12, color: '#a3a3a3',
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
