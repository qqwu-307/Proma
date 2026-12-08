/**
 * Right-sidebar body for the GLPOLY knowledge-base pane.
 *
 * Three server-rendered views are embedded through the desk-login bridge, so
 * the pane never talks to the database and permissions stay on the server.
 * The employee token lives in localStorage: the renderer cannot read the
 * profile's .env, and a first-run prompt is clearer than a silent empty frame.
 */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { API_ORIGIN, signOut } from './lib/auth'
import { DeskFrame } from './DeskFrame'
import type { KbView } from './lib/open'

export const BASE = API_ORIGIN
export { TOKEN_KEY } from './lib/auth'

/** Views offered by the pane, in display order. */
/**
 * 可切换的服务端视图。
 *
 * 不要加 `mail`：服务端 `/kb/mail` 实测 404（该页不存在），
 * 邮箱走原生 MailPane，不需要这里的「邮箱导入」入口。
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
  const [error, setError] = useState('')

  return (
    <div style={S.root}>
      <div style={S.bar}>
        {VIEWS.map(v => (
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
          onClick={() => { void signOut().catch(e => setError(String(e.message ?? e))) }}
        >
          换令牌
        </button>
      </div>
      {error === '' ? null : <div role="status">{error}</div>}
      <DeskFrame view={view} title="GLPOLY 知识库" style={S.frame} allow="microphone; display-capture; clipboard-read; clipboard-write" />
    </div>
  )
}

/**
 * Tab chip title shown in the sidebar header.
 * @returns the pane label.
 */
export function KbTabTitle(): ReactNode {
  return <span>知识库</span>
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } as CSSProperties,
  bar: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
    borderBottom: '1px solid var(--dsh-line, #e3e6eb)', flex: 'none',
  } as CSSProperties,
  chip: {
    padding: '3px 10px', borderRadius: 999, border: '1px solid var(--dsh-line, #e3e6eb)',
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
    color: 'var(--dsh-muted, #667085)',
  } as CSSProperties,
  frame: { flex: 1, width: '100%', border: 'none', background: '#fff' } as CSSProperties,
  gate: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: 16 } as CSSProperties,
  gateCard: {
    width: '100%', maxWidth: 380, display: 'grid', gap: 10,
    border: '1px solid var(--dsh-line, #e3e6eb)', borderRadius: 12, padding: 16,
  } as CSSProperties,
  gateTitle: { fontSize: 14, fontWeight: 600 } as CSSProperties,
  gateText: { fontSize: 12, lineHeight: 1.6, color: 'var(--dsh-muted, #667085)' } as CSSProperties,
  input: {
    width: '100%', padding: '7px 9px', fontSize: 12, borderRadius: 8,
    border: '1px solid var(--dsh-line, #d0d5dd)', boxSizing: 'border-box',
  } as CSSProperties,
  primary: {
    padding: '7px 14px', borderRadius: 8, border: 'none', fontSize: 12,
    background: '#10B3A5', color: '#fff', cursor: 'pointer', fontWeight: 600,
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
