/**
 * 情报监控面板：竞品 / 标准 / 客户 / 招投标 / 行业 五类外部信息。
 *
 * 数据源 `/api/v1/intel`（读 intel.db），抓取由 `intel_fetch.py` 每天定时跑。
 * 2026-12-07 起按「事件」展示：同一件事的多条转载聚成一行，热度 = 48 小时内
 * 独立信源数（每 24 小时减半），不再按抓到多少条新闻排序。
 * 结果一律标「外网 · 非公司资料」，不混进内部资料可信区。
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface IntelItem {
  id: number
  source: string
  tier: number
  rel: string
  title: string
  url: string
  summary: string
  fetched_at: string
}

interface IntelEvent {
  event_key: string
  title: string
  category: string
  summary: string
  url: string
  rel: string
  heat: number
  source_count: number
  sources: string[]
  tier: number
  n: number
  first_at: string
  last_at: string
  is_new: boolean
  items: IntelItem[]
}

interface Payload {
  events: IntelEvent[]
  categories: { category: string; n: number }[]
  total: number
  event_total: number
}

const CARD: CSSProperties = {
  background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px',
}
const LABEL: CSSProperties = { fontSize: 12, color: '#64748b' }
const VAL: CSSProperties = { fontSize: 24, fontWeight: 700, marginTop: 4, fontVariantNumeric: 'tabular-nums' }

const CATS = [
  { key: '', label: '全部' },
  { key: '竞品', label: '竞品' },
  { key: '标准', label: '标准' },
  { key: '客户', label: '客户' },
  { key: '招标', label: '招投标' },
  { key: '行业', label: '行业' },
]

function relPill(rel: string): { bg: string; color: string } {
  if (rel === '高') return { bg: '#fef2f2', color: '#b91c1c' }
  if (rel === '中') return { bg: '#fffbeb', color: '#b45309' }
  return { bg: '#f1f5f9', color: '#475569' }
}

/** 信源分级：1 厂商官方一手，2 标准机构/行业媒体，3 代理商等二手。 */
function tierLabel(tier: number): { text: string; bg: string; color: string } {
  if (tier <= 1) return { text: '一手', bg: '#ecfdf5', color: '#047857' }
  if (tier === 2) return { text: '媒体', bg: '#eff6ff', color: '#1d4ed8' }
  return { text: '二手', bg: '#f8fafc', color: '#64748b' }
}

export function IntelPane(): ReactNode {
  const [data, setData] = useState<Payload>({ events: [], categories: [], total: 0, event_total: 0 })
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState('')
  const [cat, setCat] = useState('')
  const [kw, setKw] = useState('')
  const [detail, setDetail] = useState<IntelEvent | null>(null)

  const load = useCallback((): void => {
    setBusy(true)
    setErr('')
    const qs = new URLSearchParams()
    if (cat) qs.set('category', cat)
    if (kw.trim()) qs.set('q', kw.trim())
    qs.set('limit', '200')
    fetch(`${API}/intel?${qs.toString()}`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(r => r.json())
      .then((d: Payload & { error?: string }) => {
        if (d.error) { setErr(d.error); return }
        setData({
          events: Array.isArray(d.events) ? d.events : [],
          categories: Array.isArray(d.categories) ? d.categories : [],
          total: d.total ?? 0,
          event_total: d.event_total ?? 0,
        })
      })
      .catch((e: unknown) => setErr(String(e).slice(0, 160)))
      .finally(() => setBusy(false))
  }, [cat, kw])

  useEffect(() => { load() }, [load])

  const hot = data.events.filter(e => e.heat >= 2).length
  const fresh = data.events.filter(e => e.is_new).length
  const lastFetch = data.events[0]?.last_at ?? '—'

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 20, boxSizing: 'border-box', background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}>情报监控</h2>
        <span style={{ fontSize: 12, color: '#64748b' }}>竞品 / 标准 / 客户 / 招投标 / 行业</span>
        <span style={{ flex: 1 }} />
        <button onClick={load} disabled={busy}
          style={{ all: 'unset', cursor: 'pointer', fontSize: 13, padding: '6px 14px', borderRadius: 8, background: '#10B3A5', color: '#fff', opacity: busy ? 0.6 : 1 }}>
          {busy ? '加载中…' : '刷新'}
        </button>
      </div>

      {err && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 16 }}>
          {err}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, marginBottom: 16 }}>
        <div style={CARD}><div style={LABEL}>事件数</div><div style={VAL}>{data.event_total.toLocaleString()}</div><div style={{ ...LABEL, marginTop: 2 }}>{data.total.toLocaleString()} 条原始情报</div></div>
        <div style={CARD}><div style={LABEL}>多源事件</div><div style={{ ...VAL, color: hot > 0 ? '#b91c1c' : undefined }}>{hot}</div><div style={{ ...LABEL, marginTop: 2 }}>≥2 个独立信源</div></div>
        <div style={CARD}><div style={LABEL}>6 小时内新增</div><div style={VAL}>{fresh}</div><div style={{ ...LABEL, marginTop: 2 }}>{data.categories.map(c => `${c.category || '未分类'} ${c.n}`).join(' · ') || '暂无'}</div></div>
        <div style={CARD}><div style={LABEL}>最近抓取</div><div style={{ ...VAL, fontSize: 16 }}>{lastFetch}</div><div style={{ ...LABEL, marginTop: 2 }}>外网 · 非公司资料</div></div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {CATS.map(c => (
          <button key={c.key} onClick={() => setCat(c.key)}
            style={{
              all: 'unset', cursor: 'pointer', fontSize: 12.5, padding: '5px 12px', borderRadius: 99,
              background: cat === c.key ? '#10B3A5' : '#f1f5f9', color: cat === c.key ? '#fff' : '#475569',
              fontWeight: cat === c.key ? 600 : 400,
            }}>{c.label}</button>
        ))}
        <span style={{ flex: 1 }} />
        <input value={kw} onChange={e => setKw(e.target.value)} placeholder="搜索标题 / 摘要…"
          style={{ fontSize: 13, padding: '7px 12px', border: '1px solid #e2e8f0', borderRadius: 8, outline: 'none', width: 220 }} />
      </div>

      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
        {data.events.map(ev => {
          const p = relPill(ev.rel)
          const t = tierLabel(ev.tier)
          return (
            <div key={ev.event_key} onClick={() => setDetail(ev)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #f1f5f9', cursor: 'pointer' }}>
              <span style={{ flex: 'none', fontSize: 10.5, padding: '1px 7px', borderRadius: 99, background: p.bg, color: p.color, fontWeight: 500 }}>{ev.rel}</span>
              <span style={{ flex: 'none', fontSize: 10.5, padding: '1px 7px', borderRadius: 99, background: t.bg, color: t.color }}>{t.text}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#1e293b' }}>{ev.title}</span>
              {ev.is_new && <span style={{ flex: 'none', fontSize: 10.5, padding: '1px 7px', borderRadius: 99, background: '#ecfeff', color: '#0e7490' }}>新</span>}
              {ev.source_count >= 2 && (
                <span style={{ flex: 'none', fontSize: 10.5, padding: '1px 7px', borderRadius: 99, background: '#fff7ed', color: '#c2410c', fontWeight: 600 }}
                  title={ev.sources.join('、')}>{ev.source_count} 源</span>
              )}
              <span style={{ flex: 'none', fontSize: 11, color: '#94a3b8' }}>{ev.last_at.split(' ')[0] || ev.last_at}</span>
            </div>
          )
        })}
        {!busy && data.events.length === 0 && (
          <div style={{ padding: 30, textAlign: 'center', color: '#94a3b8', fontSize: 12.5 }}>
            还没有情报。抓取任务首次运行后这里会有内容。
          </div>
        )}
      </div>

      {detail && (
        <div onClick={() => setDetail(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,32,.42)', zIndex: 50, display: 'grid', placeItems: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ width: 'min(760px, 94vw)', maxHeight: '82vh', overflow: 'auto', background: '#fff', borderRadius: 14, padding: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 99, background: relPill(detail.rel).bg, color: relPill(detail.rel).color, fontWeight: 500 }}>{detail.rel}</span>
              <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 99, background: tierLabel(detail.tier).bg, color: tierLabel(detail.tier).color }}>{tierLabel(detail.tier).text}</span>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>
                {detail.source_count} 个信源 · {detail.n} 条报道 · 热度 {detail.heat} · 首见 {detail.first_at}
              </span>
              <span style={{ flex: 1 }} />
              <button onClick={() => setDetail(null)} style={{ all: 'unset', cursor: 'pointer', color: '#94a3b8', fontSize: 18 }}>✕</button>
            </div>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 10px', lineHeight: 1.5 }}>{detail.title}</h3>
            {detail.summary && <p style={{ fontSize: 13, lineHeight: 1.75, color: '#475569', margin: '0 0 16px', whiteSpace: 'pre-wrap' }}>{detail.summary}</p>}
            <div style={{ fontSize: 12, color: '#64748b', margin: '0 0 8px' }}>各来源报道</div>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}>
              {detail.items.map(it => (
                <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ flex: 'none', fontSize: 10.5, padding: '1px 6px', borderRadius: 99, background: tierLabel(it.tier).bg, color: tierLabel(it.tier).color }}>{tierLabel(it.tier).text}</span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12.5, color: '#334155' }}>{it.title}</span>
                  <span style={{ flex: 'none', fontSize: 11, color: '#94a3b8' }}>{it.source} · {it.fetched_at.split(' ')[1] || it.fetched_at}</span>
                  {it.url && <a href={it.url} target="_blank" rel="noreferrer"
                    style={{ flex: 'none', fontSize: 12, color: '#10B3A5', textDecoration: 'none' }}>原文 ↗</a>}
                </div>
              ))}
            </div>
            {detail.url && (
              <a href={detail.url} target="_blank" rel="noreferrer"
                style={{ display: 'inline-block', fontSize: 13, padding: '7px 16px', borderRadius: 8, background: '#10B3A5', color: '#fff', textDecoration: 'none' }}>
                打开首条原文 ↗
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
