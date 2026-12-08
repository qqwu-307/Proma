/**
 * 安全审计面板：谁、何时、做了什么、结果如何。
 *
 * 数据源 `/api/v1/audit/summary` + `/api/v1/audit/query`（仅管理员/总经理）。
 * audit.db 已有 1.6 万条记录，这里只做查询与展示，不写审计。
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface AuditItem {
  id: number
  ts: string
  uid: string
  name: string
  action: string
  target: string
  targetName: string
  scope: string
  result: string
  detail: Record<string, unknown>
}

interface Summary {
  since: string
  total: number
  denies: number
  sensitive: number
  actions: { action: string; result: string; n: number }[]
  users: { uid: string; name: string; n: number }[]
}

const CARD: CSSProperties = {
  background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px',
}
const LABEL: CSSProperties = { fontSize: 12, color: '#64748b' }
const VAL: CSSProperties = { fontSize: 24, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums' }

function resultPill(result: string): { text: string; bg: string; color: string } {
  if (result === 'deny') return { text: '拒绝', bg: '#fef2f2', color: '#b91c1c' }
  if (result === 'fail') return { text: '失败', bg: '#fffbeb', color: '#b45309' }
  return { text: '放行', bg: '#ecfdf5', color: '#047857' }
}

export function AuditPane(): ReactNode {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [items, setItems] = useState<AuditItem[]>([])
  const [total, setTotal] = useState(0)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState('')
  const [kw, setKw] = useState('')
  const [result, setResult] = useState('')
  const [days, setDays] = useState(7)

  const load = useCallback((): void => {
    setBusy(true)
    setErr('')
    const token = readToken()
    const qs = new URLSearchParams()
    if (kw.trim()) qs.set('keyword', kw.trim())
    if (result) qs.set('result', result)
    qs.set('limit', '200')
    Promise.all([
      fetch(`${API}/audit/summary?days=${days}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
      fetch(`${API}/audit/query?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
    ])
      .then(([s, q]: [Summary & { error?: string }, { items?: AuditItem[]; total?: number; error?: string }]) => {
        if (s.error) { setErr(s.error); return }
        if (q.error) { setErr(q.error); return }
        setSummary(s)
        setItems(q.items || [])
        setTotal(q.total || 0)
      })
      .catch((e: unknown) => setErr(String(e).slice(0, 160)))
      .finally(() => setBusy(false))
  }, [kw, result, days])

  useEffect(() => { load() }, [load])

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 20, boxSizing: 'border-box', background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}>安全审计</h2>
        <span style={{ fontSize: 12, color: '#64748b' }}>敏感数据访问可追溯</span>
        <span style={{ flex: 1 }} />
        <select value={days} onChange={e => setDays(Number(e.target.value))}
          style={{ fontSize: 13, padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff' }}>
          <option value={1}>今天</option>
          <option value={7}>近 7 天</option>
          <option value={30}>近 30 天</option>
          <option value={90}>近 90 天</option>
        </select>
        <button onClick={load} disabled={busy}
          style={{ all: 'unset', cursor: 'pointer', fontSize: 13, padding: '6px 14px', borderRadius: 8, background: '#10B3A5', color: '#fff', opacity: busy ? 0.6 : 1 }}>
          {busy ? '查询中…' : '刷新'}
        </button>
      </div>

      {err && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 16 }}>
          {err}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, marginBottom: 16 }}>
        <div style={CARD}><div style={LABEL}>查询总数</div><div style={VAL}>{summary?.total?.toLocaleString() ?? '—'}</div><div style={{ ...LABEL, marginTop: 2 }}>自 {summary?.since ?? '—'}</div></div>
        <div style={CARD}><div style={LABEL}>越权尝试</div><div style={{ ...VAL, color: (summary?.denies ?? 0) > 0 ? '#b91c1c' : undefined }}>{summary?.denies ?? '—'}</div><div style={{ ...LABEL, marginTop: 2 }}>已拦截</div></div>
        <div style={CARD}><div style={LABEL}>敏感库访问</div><div style={VAL}>{summary?.sensitive?.toLocaleString() ?? '—'}</div><div style={{ ...LABEL, marginTop: 2 }}>文档/邮件/权限</div></div>
        <div style={CARD}><div style={LABEL}>活跃用户</div><div style={VAL}>{summary?.users?.length ?? '—'}</div><div style={{ ...LABEL, marginTop: 2 }}>按操作次数</div></div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input value={kw} onChange={e => setKw(e.target.value)} placeholder="搜索对象 / 详情…"
          style={{ fontSize: 13, padding: '7px 12px', border: '1px solid #e2e8f0', borderRadius: 8, outline: 'none', width: 240 }} />
        <select value={result} onChange={e => setResult(e.target.value)}
          style={{ fontSize: 13, padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff' }}>
          <option value="">全部结果</option>
          <option value="ok">放行</option>
          <option value="deny">拒绝</option>
          <option value="fail">失败</option>
        </select>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: '#64748b', alignSelf: 'center' }}>共 {total.toLocaleString()} 条</span>
      </div>

      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr>
              {['时间', '员工', '动作', '对象', '结果'].map(h => (
                <th key={h} style={{ textAlign: 'left', fontWeight: 600, color: '#64748b', fontSize: 11.5, padding: '9px 12px', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map(it => {
              const p = resultPill(it.result)
              return (
                <tr key={it.id}>
                  <td style={{ padding: '9px 12px', borderBottom: '1px solid #f1f5f9', color: '#64748b', whiteSpace: 'nowrap', fontFamily: 'ui-monospace,Consolas,monospace' }}>{it.ts}</td>
                  <td style={{ padding: '9px 12px', borderBottom: '1px solid #f1f5f9' }}>{it.name || it.uid}</td>
                  <td style={{ padding: '9px 12px', borderBottom: '1px solid #f1f5f9', fontFamily: 'ui-monospace,Consolas,monospace' }}>{it.action}</td>
                  <td style={{ padding: '9px 12px', borderBottom: '1px solid #f1f5f9', color: '#475569', maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.targetName || it.target}>
                    {it.targetName || it.target || '—'}
                  </td>
                  <td style={{ padding: '9px 12px', borderBottom: '1px solid #f1f5f9' }}>
                    <span style={{ display: 'inline-block', fontSize: 11, padding: '2px 8px', borderRadius: 99, background: p.bg, color: p.color, fontWeight: 500 }}>{p.text}</span>
                  </td>
                </tr>
              )
            })}
            {!busy && items.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 30, textAlign: 'center', color: '#94a3b8', fontSize: 12.5 }}>没有符合条件的记录</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
