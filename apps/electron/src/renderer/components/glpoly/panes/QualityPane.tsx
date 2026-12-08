/**
 * 品质分析面板：客诉/制程异常总览 + 型号速查。
 *
 * 数据源是 complaints.db（236 条，2026-11-27 汇入）与 index.db 的文档台账；
 * 只读，不改库。后端接口 /api/v1/quality/overview 与 /quality/model。
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BASE } from '../KbPane'
import { readToken } from '../lib/auth'
import { saveBlob } from '../lib/save'
import { openMail } from '../lib/navigation'

const API = `${BASE}/kbmcp/api/v1`

interface CountItem { readonly name: string; readonly count: number }

interface Overview {
  readonly total: number
  readonly byKind: Record<string, number>
  readonly thisMonth: number
  readonly lastMonth: number
  readonly models: number
  readonly customers: number
  readonly avgBadRate: number
  readonly monthly: ReadonlyArray<{ month: string; count: number }>
  readonly topIssues: ReadonlyArray<CountItem>
  readonly topModels: ReadonlyArray<CountItem>
  readonly topCustomers: ReadonlyArray<CountItem>
  readonly topDepts: ReadonlyArray<CountItem>
  readonly recent: ReadonlyArray<{ date?: string; kind?: string; customer?: string; model?: string; issue?: string; desc?: string; docId?: string }>
}

interface Insights {
  readonly equipments: ReadonlyArray<CountItem>
  readonly closure: {
    readonly total: number; readonly closed: number; readonly open: number
    readonly rate: number; readonly avgDays: number; readonly medianDays: number
    readonly oldestOpen: ReadonlyArray<{ date?: string; model?: string; issue?: string; days: number }>
  }
  readonly cost: {
    readonly total: number; readonly priced: number
    readonly topModels: ReadonlyArray<{ model: string; cost: number }>
  }
  readonly clusters: ReadonlyArray<{
    readonly issue: string; readonly count: number
    readonly models: ReadonlyArray<string>; readonly samples: ReadonlyArray<string>
  }>
}

interface ReportRow {
  readonly docId: string
  readonly filename: string
  readonly model: string
  readonly customer: string
  readonly problem: string
  readonly cause: string
  readonly action: string
}interface ReportsData {
  readonly total: number
  readonly withCause: number
  readonly withAction: number
  readonly items: ReadonlyArray<ReportRow>
}

interface EffectRow {
  readonly issue: string
  readonly split: string
  readonly before: number
  readonly after: number
  readonly beforeRate: number
  readonly afterRate: number
  readonly change: number
}

interface CauseData {
  readonly total: number
  readonly fiveM1E: ReadonlyArray<{ name: string; count: number; pct: number }>
  readonly topCauses: ReadonlyArray<CountItem>
  readonly byDept: ReadonlyArray<CountItem>
  readonly byIssueCause: ReadonlyArray<{
    readonly issue: string; readonly total: number
    readonly top: ReadonlyArray<CountItem>
  }>
}

interface Certs {
  readonly scanned: number; readonly found: number; readonly hint: string
  readonly items: ReadonlyArray<{ id?: string; filename: string; expiry: string; daysLeft: number }>
}

interface Iqc {
  readonly total: number; readonly hint: string
  readonly recent: ReadonlyArray<{ id?: string; filename: string }>
}

interface Followup {
  readonly uid: number
  readonly subject: string
  readonly from: string
  readonly date: string
  readonly replied: boolean
}

interface BatchData {
  readonly batch: string
  readonly count: number
  readonly complaints: ReadonlyArray<Complaint>
  readonly documents: ReadonlyArray<{ filename: string; scope: string }>
  readonly orders: ReadonlyArray<{ so_no?: string; customer?: string; model?: string; qty?: number }>
}

interface Complaint {
  readonly date?: string
  readonly kind?: string
  readonly customer?: string
  readonly model?: string
  readonly batch?: string
  readonly bad_rate?: number
  readonly desc?: string
  readonly issue_class?: string
  readonly issue?: string
  readonly docId?: string
  readonly src_doc?: string
  readonly action?: string
}

interface ModelDetail {
  readonly model: string
  readonly count: number
  readonly batches: number
  readonly customers: number
  readonly byIssue: ReadonlyArray<CountItem>
  readonly complaints: ReadonlyArray<Complaint>
  readonly documents: ReadonlyArray<{ id: string; scope: string; filename: string }>
}

interface QualityHistoryRecord {
  readonly date?: string
  readonly kind?: string
  readonly model?: string
  readonly batch?: string
  readonly qty?: string
  readonly bad_qty?: string
  readonly bad_rate?: number
  readonly desc?: string
  readonly issue_class?: string
  readonly cause?: string
  readonly cause_class?: string
  readonly action?: string
  readonly dept?: string
  readonly status?: string
  readonly code?: string
  readonly src_doc?: string
  readonly docId?: string
  readonly kws?: string[]
}

interface QualityHistory {
  readonly model: string
  readonly count: number
  readonly batches: number
  readonly byKind: Record<string, number>
  readonly topIssues: ReadonlyArray<CountItem>
  readonly records: ReadonlyArray<QualityHistoryRecord>
}

/** 按上限算条形宽度。 */
function pct(n: number, max: number): string {
  if (max <= 0) return '0%'
  return `${Math.max(4, Math.round((n / max) * 100))}%`
}

export function QualityPane(): ReactNode {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [overviewError, setOverviewError] = useState('')
  const [q, setQ] = useState('')
  const [detail, setDetail] = useState<ModelDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [ins, setIns] = useState<Insights | null>(null)
  const [cause, setCause] = useState<CauseData | null>(null)
  const [reports, setReports] = useState<ReportsData | null>(null)
  const [effect, setEffect] = useState<ReadonlyArray<EffectRow>>([])
  const [askQ, setAskQ] = useState('')
  const [askA, setAskA] = useState('')
  const [askBusy, setAskBusy] = useState(false)
  const [askSources, setAskSources] = useState<ReadonlyArray<{ docId?: string; filename: string; cause: string }>>([])
  const [certs, setCerts] = useState<Certs | null>(null)
  const [iqc, setIqc] = useState<Iqc | null>(null)
  const [batchNo, setBatchNo] = useState('')
  const [batch, setBatch] = useState<BatchData | null>(null)
  const [fups, setFups] = useState<ReadonlyArray<Followup>>([])
  const [fuNote, setFuNote] = useState('')
  const [pv, setPv] = useState<{
    id?: string; title: string; kind: string
    text: string | undefined; dataUrl: string | undefined; images: string[] | undefined
  } | null>(null)
  const [report, setReport] = useState<{ label: string; markdown: string } | null>(null)
  const [histView, setHistView] = useState<{ name: string; tab: 'issues' | 'history'; data: QualityHistory | null; busy: boolean } | null>(null)
  const [repBusy, setRepBusy] = useState(false)

  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({})
  const refresh = useRef<AbortController | null>(null)
  const load = useCallback((): void => {
    refresh.current?.abort()
    const request = new AbortController()
    refresh.current = request
    const headers = { Authorization: `Bearer ${readToken()}` }
    setError('')
    setOverviewError('')
    setSectionErrors({})
    const read = <T,>(path: string, accept: (value: T) => void, fail: (message: string) => void): void => {
      fetch(`${API}${path}`, { headers, signal: request.signal })
        .then(async r => {
          const d = await r.json() as T & { error?: string }
          if (!r.ok || d === null || typeof d !== 'object' || d.error !== undefined) {
            throw new Error(d?.error ?? `HTTP ${r.status}`)
          }
          if (!request.signal.aborted) accept(d)
        })
        .catch(e => { if (!request.signal.aborted) fail(String(e.message ?? e)) })
    }
    const failed = (section: string) => (message: string): void => {
      setSectionErrors(prev => ({ ...prev, [section]: message }))
    }
    read<Overview>('/quality/overview?months=12', d => {
      if (![d.monthly, d.topModels, d.topIssues, d.topCustomers, d.recent].every(Array.isArray) || d.byKind == null) {
        throw new Error('概览响应格式异常')
      }
      setData(d)
    }, setOverviewError)
    read<Insights>('/quality/insights', d => {
      if (d.closure == null || d.cost == null || !Number.isFinite(d.cost.total) ||
        ![d.closure.oldestOpen, d.cost.topModels, d.equipments, d.clusters].every(Array.isArray)) {
        throw new Error('统计响应格式异常')
      }
      setIns(d)
    }, failed('闭环、设备、成本与聚类'))
    read<CauseData>('/quality/cause', d => {
      if (![d.fiveM1E, d.topCauses, d.byIssueCause].every(Array.isArray)) throw new Error('原因分析响应格式异常')
      setCause(d)
    }, failed('原因分析'))
    read<ReportsData>('/quality/reports?limit=6', d => {
      if (!Array.isArray(d.items)) throw new Error('报告库响应格式异常')
      setReports(d)
    }, failed('8D / 客诉分析报告库'))
    read<{ items?: EffectRow[] }>('/quality/effect', d => setEffect(d.items ?? []), failed('措施有效性'))
    read<Certs>('/quality/certs', setCerts, failed('认证资料'))
    read<Iqc>('/quality/iqc', setIqc, failed('IQC'))
    read<{ items?: Followup[] }>('/mail/followups', d => { setFups(d.items ?? []); setFuNote('') }, setFuNote)
  }, [])
  useEffect(() => { load(); return () => refresh.current?.abort() }, [load])

  const openDoc = async (id: string | undefined, title: string): Promise<void> => {
    if (id === undefined || id === '') return
    try {
      const r = await fetch(`${API}/quality/doc?id=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      const d = await r.json() as { kind?: string; text?: string; dataUrl?: string; images?: string[]; error?: string }
      if (d.error !== undefined) { setError(d.error); return }
      setPv({ id, title, kind: d.kind ?? 'unsupported', text: d.text, dataUrl: d.dataUrl, images: d.images })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  /** 下载原件：带令牌取二进制，再用临时 a[download] 交给系统保存。 */
  const downloadDoc = async (id: string | undefined, title: string): Promise<void> => {
    if (id === undefined || id === '') return
    try {
      const r = await fetch(`${API}/quality/download?id=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      if (!r.ok) {
        const d = await r.json().catch(() => ({})) as { error?: string }
        setError(d.error ?? `下载失败（${r.status}）`)
        return
      }
      const blob = await r.blob()
      const ok = await saveBlob(blob, title)
      if (!ok) setError('已取消保存')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const ask = async (): Promise<void> => {
    const q = askQ.trim()
    if (q === '' || askBusy) return
    setAskBusy(true)
    setAskA('')
    setAskSources([])
    try {
      const r = await fetch(`${API}/quality/ask`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }),
      })
      const d = await r.json() as {
        answer?: string; error?: string
        sources?: ReadonlyArray<{ docId?: string; filename: string; cause: string }>
      }
      if (d.error !== undefined) { setError(d.error); return }
      setAskA(d.answer ?? '')
      setAskSources(d.sources ?? [])
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setAskBusy(false) }
  }

  const searchBatch = async (): Promise<void> => {
    const no = batchNo.trim()
    if (no === '') return
    setBatch(null)
    try {
      const r = await fetch(`${API}/quality/batch?no=${encodeURIComponent(no)}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      const d = await r.json() as BatchData & { error?: string }
      if (d.error !== undefined) { setError(d.error); return }
      setBatch(d)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const genReport = async (period: 'week' | 'month'): Promise<void> => {
    setRepBusy(true)
    try {
      const r = await fetch(`${API}/quality/report?period=${period}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      const d = await r.json() as { label?: string; markdown?: string; error?: string }
      if (d.error !== undefined) { setError(d.error); return }
      setReport({ label: d.label ?? '', markdown: d.markdown ?? '' })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setRepBusy(false) }
  }

  const search = async (): Promise<void> => {
    const name = q.trim().toUpperCase()
    if (name === '') return
    setBusy(true)
    setDetail(null)
    try {
      const r = await fetch(`${API}/quality/model?name=${encodeURIComponent(name)}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      const d = await r.json() as ModelDetail & { error?: string }
      if (d.error !== undefined) { setError(d.error); return }
      setDetail(d)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  /** 打开某型号的问题履历 / 时间履历弹窗。 */
  const openHist = (name: string, tab: 'issues' | 'history'): void => {
    const n = name.trim().toUpperCase()
    if (n === '') return
    setHistView({ name: n, tab, data: null, busy: true })
    fetch(`${API}/quality/history?name=${encodeURIComponent(n)}`, {
      headers: { Authorization: `Bearer ${readToken()}` },
    })
      .then(async r => {
        const d = await r.json() as QualityHistory & { error?: string }
        if (!r.ok || d.error !== undefined || !Array.isArray(d.records)) throw new Error(d.error ?? '履历加载失败')
        setHistView(current => current?.name === n ? { ...current, data: d, busy: false } : current)
      })
      .catch(() => setHistView(current => current?.name === n ? { ...current, busy: false } : current))
  }

  if (data === null) {
    return <div style={S.empty}>{overviewError === '' ? '加载中…' : <>{overviewError} <button type="button" style={S.ghost} onClick={load}>重试</button></>}</div>
  }
  const maxMonth = Math.max(1, ...data.monthly.map(m => m.count))
  const maxIssue = data.topIssues[0]?.count ?? 1
  const maxModel = data.topModels[0]?.count ?? 1
  const maxCust = data.topCustomers[0]?.count ?? 1

  return (
    <div style={S.root}>
      <div style={S.bar}>
        <b style={S.title}>品质分析</b>
        <span style={S.meta}>客诉与制程异常 · 近 12 个月</span>
        <span style={S.spacer} />
        <button type="button" style={S.ghost} onClick={load}>刷新</button>
      </div>
      <div style={S.nav}>
        {([['sec-overview', '概览'], ['sec-trace', '追溯与成本'], ['sec-cause', '原因与报告'], ['sec-action', '跟进与报表']] as ReadonlyArray<[string, string]>).map(([sid, label]) => (
          <button key={sid} type="button" style={S.navBtn}
            onClick={() => document.getElementById(sid)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{label}</button>
        ))}
        <span style={S.spacer} />
        <span style={S.meta}>{fups.filter(f => !f.replied).length} 封待回复邮件</span>
      </div>
      <div style={S.body}>
        {overviewError === '' ? null : <div role="status">概览刷新失败，保留上次数据 · {overviewError}</div>}
        {error === '' ? null : <div role="status">{error}</div>}
        {Object.entries(sectionErrors).map(([section, message]) => (
          <div key={section} role="status">{section}加载失败 · {message}</div>
        ))}
        <div id="sec-overview" style={S.group}>现状概览</div>
        <div style={S.kpis}>
          <Kpi label="异常总数" value={data.total} hint={`客诉 ${data.byKind.customer ?? 0} · 制程 ${data.byKind.process ?? 0}`} />
          <Kpi label="本月新增" value={data.thisMonth} hint={`上月 ${data.lastMonth}`} />
          <Kpi label="涉及型号" value={data.models} hint="按型号去重" />
          <Kpi label="涉及客户" value={data.customers} hint="有客户名的记录" />
          <Kpi label="平均不良率" value={`${data.avgBadRate}%`} hint="有不良率记录的均值" />
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>月度趋势</b><span style={S.meta}>近 12 个月</span></div>
          <div style={S.trend}>
            {data.monthly.map(m => (
              <div key={m.month} style={S.trendCol} title={`${m.month}：${m.count} 条`}>
                <div style={{ ...S.barFill, height: `${Math.max(4, Math.round((m.count / maxMonth) * 72))}px` }} />
                <span style={S.trendLabel}>{m.month.slice(5)}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={S.cols}>
          <Rank title="问题类型 Top" items={data.topIssues} max={maxIssue} />
          <Rank title="型号 Top" items={data.topModels} max={maxModel} onPick={name => openHist(name, 'issues')} pickLabel="履历" pickHint="点型号名看履历" />
          <Rank title="客户 Top" items={data.topCustomers} max={maxCust} />
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>型号速查</b><span style={S.meta}>输入型号看它的异常、批次与资料</span></div>
          <div style={S.row}>
            <input style={S.input} value={q} placeholder="例如 XK-P80" onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void search() }} />
            <button type="button" style={S.primary} disabled={busy} onClick={() => { void search() }}>
              {busy ? '查询中…' : '查询'}
            </button>
          </div>
          {detail === null ? null : (
            <div style={S.detail}>
              <div style={S.meta}>
                {detail.model}：异常 {detail.count} 条 · 涉及批次 {detail.batches} 个 · 客户 {detail.customers} 个
              </div>
              <div style={S.row}>
                <button type="button" style={S.primary} onClick={() => openHist(detail.model, 'issues')}>📋 问题履历</button>
                <button type="button" style={S.ghost} onClick={() => openHist(detail.model, 'history')}>🕐 时间履历</button>
              </div>
              <div style={S.chips}>
                {detail.byIssue.map(x => <span key={x.name} style={S.chip}>{x.name} {x.count}</span>)}
              </div>
              {detail.complaints.slice(0, 6).map((c, i) => (
                <div key={i} style={S.issueRow}>
                  <span style={S.issueDate}>{c.date ?? ''}</span>
                  <span style={S.issueText}>{c.desc ?? ''}</span>
                  {c.docId !== undefined && c.docId !== '' ? (
                    <button type="button" style={S.linkBtn} onClick={() => { void openDoc(c.docId, '异常原件') }}>原件</button>
                  ) : null}
                </div>
              ))}
              {detail.documents.length > 0 ? (
                <div style={S.chips}>
                  {detail.documents.slice(0, 8).map(d => (
                    <button key={d.id} type="button" style={S.docChip} title={d.filename}
                      onClick={() => { void openDoc(d.id, d.filename) }}>{d.scope} · {d.filename.slice(0, 22)}</button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div id="sec-trace" style={S.group}>追溯与成本</div>
        <div style={S.cols}>
          <div style={S.card}>
            <div style={S.cardHead}><b>整改闭环</b><span style={S.meta}>有完成日期的记录</span></div>
            <div style={S.meta}>{ins === null ? '暂无统计' : `已闭环 ${ins.closure.closed} / ${ins.closure.total}（${ins.closure.rate}%），平均 ${ins.closure.avgDays} 天，中位 ${ins.closure.medianDays} 天`}</div>
            {(ins?.closure.oldestOpen ?? []).slice(0, 4).map((o, i) => (
              <div key={i} style={S.issueRow}>
                <span style={S.issueDate}>{o.date ?? ''}</span>
                <span style={S.issueKind}>{o.days} 天</span>
                <span style={S.issueText}>{[o.model, o.issue].filter(Boolean).join(' · ')}</span>
              </div>
            ))}
          </div>
          <div style={S.card}>
            <div style={S.cardHead}><b>设备不良排名</b><span style={S.meta}>描述里的「N#机」</span></div>
            {(ins?.equipments ?? []).map(e => (
              <div key={e.name} style={S.rankRow}>
                <span style={S.rankName}>{e.name}</span>
                <span style={S.rankBar}><i style={{ ...S.rankFill, width: pct(e.count, ins?.equipments[0]?.count ?? 1) }} /></span>
                <span style={S.rankCount}>{e.count}</span>
              </div>
            ))}
            {(ins?.equipments ?? []).length === 0 ? <div style={S.meta}>描述里没有设备号</div> : null}
          </div>
          <div style={S.card}>
            <div style={S.cardHead}><b>质量成本（估算）</b><span style={S.meta}>不良数 × 订单均价</span></div>
            <div style={S.meta}>{ins === null ? '暂无统计' : `合计约 ¥${ins.cost.total.toLocaleString()}（${ins.cost.priced} 条可估价）`}</div>
            {(ins?.cost.topModels ?? []).map(m => (
              <div key={m.model} style={S.rankRow}>
                <span style={S.rankName}>{m.model}</span>
                <span style={S.rankBar}><i style={{ ...S.rankFill, width: pct(m.cost, ins?.cost.topModels[0]?.cost ?? 1) }} /></span>
                <span style={S.rankCount}>¥{Math.round(m.cost).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>

        <div id="sec-cause" style={S.group}>原因与报告</div>
        <div style={S.card}>
          <div style={S.cardHead}>
            <b>原因分析（5M1E）</b>
            <span style={S.meta}>全部型号 · {cause === null ? '暂无数据' : `${cause.total} 条`}</span>
          </div>
          {(cause?.fiveM1E ?? []).map(c => (
            <div key={c.name} style={S.rankRow}>
              <span style={S.rankName}>{c.name}</span>
              <span style={S.rankBar}><i style={{ ...S.rankFill, width: `${Math.min(100, c.pct)}%` }} /></span>
              <span style={S.rankCount}>{c.count} · {c.pct}%</span>
            </div>
          ))}
          <div style={S.meta}>原因句（按原文提取，最多 8 条）</div>
          {(cause?.topCauses ?? []).slice(0, 8).map(c => (
            <div key={c.name} style={S.issueRow}>
              <span style={S.issueKind}>{c.count}</span>
              <span style={S.issueText} title={c.name}>{c.name}</span>
            </div>
          ))}
          {(cause?.byIssueCause ?? []).slice(0, 5).map(b => (
            <div key={b.issue} style={S.issueRow}>
              <span style={S.issueDate}>{b.issue}</span>
              <span style={S.issueText}>{b.top.map(t => `${t.name} ${t.count}`).join(' · ')}</span>
            </div>
          ))}
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>根因问答</b><span style={S.meta}>本地模型，基于上面的统计与报告原文</span></div>
          <div style={S.row}>
            <input style={S.input} value={askQ} placeholder="例如：XK-P20 气泡多的原因和改善措施"
              onChange={e => setAskQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void ask() }} />
            <button type="button" style={S.primary} disabled={askBusy} onClick={() => { void ask() }}>
              {askBusy ? '分析中…' : '分析'}
            </button>
          </div>
          {askA === '' ? null : <pre style={S.report}>{askA}</pre>}
          {askSources.length === 0 ? null : (
            <div style={S.chips}>
              {askSources.map(s2 => (
                <button key={s2.filename} type="button" style={S.docChip} title={`${s2.cause}\n点击预览原件`}
                  onClick={() => { void openDoc(s2.docId, s2.filename) }}>{s2.filename.slice(0, 28)}</button>
              ))}
            </div>
          )}
        </div>

        <div style={S.card}>
          <div style={S.cardHead}>
            <b>8D / 客诉分析报告库</b>
            <span style={S.meta}>{reports === null ? '暂无统计' : `${reports.total} 份 · 有原因 ${reports.withCause} · 有措施 ${reports.withAction}`}</span>
          </div>
          {(reports?.items ?? []).map(r => (
            <div key={r.filename} style={S.cluster}>
              <div style={S.clusterHead}>
                <span style={S.issueKind}>{r.model || '未识别型号'}</span>
                <button type="button" style={S.fileLink} title="预览原件"
                  onClick={() => { void openDoc(r.docId, r.filename) }}>{r.filename}</button>
              </div>
              {r.cause === '' ? null : <div style={S.clusterSample}>原因：{r.cause.slice(0, 90)}</div>}
              {r.action === '' ? null : <div style={S.clusterSample}>措施：{r.action.slice(0, 90)}</div>}
            </div>
          ))}
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>措施有效性（参考）</b><span style={S.meta}>按完成日期前后，月均发生率变化</span></div>
          {effect.map(e2 => (
            <div key={e2.issue} style={S.issueRow}>
              <span style={S.issueDate}>{e2.issue}</span>
              <span style={S.issueText}>{e2.split} 前 {e2.before} 条（{e2.beforeRate}/月）→ 后 {e2.after} 条（{e2.afterRate}/月）</span>
              <span style={{ ...S.issueKind, background: e2.change <= 0 ? '#E7F7F4' : '#FEF3F2', color: e2.change <= 0 ? '#0E8F84' : '#B42318' }}>
                {e2.change > 0 ? '+' : ''}{e2.change}%
              </span>
            </div>
          ))}
          {effect.length === 0 ? <div style={S.meta}>记录不足，无法对比</div> : null}
        </div>

        <div id="sec-action" style={S.group}>跟进与报表</div>
        <div style={S.card}>
          <div style={S.cardHead}><b>异常邮件跟进</b><span style={S.meta}>收件箱主题含 异常/客诉/投诉，点开可直接回复</span></div>
          {fuNote !== '' ? <div style={S.meta}>{fuNote}{fuNote.includes('绑定邮箱') ? '，绑定后这里会自动出现异常类邮件' : ''}</div> : null}
          {fuNote === '' && fups.length === 0 ? <div style={S.meta}>近 200 封里没有识别到异常类邮件</div> : null}
          {fups.slice(0, 10).map(it => (
            <div key={it.uid} style={S.issueRow}>
              <span style={{ ...S.issueKind, background: it.replied ? '#E7F7F4' : '#FEF3F2', color: it.replied ? '#0E8F84' : '#B42318' }}>
                {it.replied ? '已回复' : '待回复'}
              </span>
              <span style={S.issueText} title={it.subject}>{it.subject}</span>
              <span style={S.meta}>{it.date.slice(0, 10)}</span>
              <button type="button" style={S.linkBtn} onClick={() => openMail(it.uid, true)}>打开并回复</button>
            </div>
          ))}
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>相似问题聚类</b><span style={S.meta}>按描述文本聚类，找重复发生</span></div>
          {(ins?.clusters ?? []).map((c, i) => (
            <div key={i} style={S.cluster}>
              <div style={S.clusterHead}>
                <span style={S.issueKind}>{c.issue}</span>
                <b style={S.clusterCount}>{c.count} 条</b>
                <span style={S.meta}>{c.models.join('、')}</span>
              </div>
              {c.samples.map((t, j) => <div key={j} style={S.clusterSample}>{t}</div>)}
            </div>
          ))}
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>批次追溯</b><span style={S.meta}>批次号 → 客诉 / 文档 / 订单</span></div>
          <div style={S.row}>
            <input style={S.input} value={batchNo} placeholder="例如 202101090203"
              onChange={e => setBatchNo(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void searchBatch() }} />
            <button type="button" style={S.primary} onClick={() => { void searchBatch() }}>追溯</button>
          </div>
          {batch === null ? null : (
            <div style={S.detail}>
              <div style={S.meta}>{batch.batch}：客诉 {batch.count} 条 · 文档 {batch.documents.length} 份 · 订单 {batch.orders.length} 条</div>
              {batch.complaints.slice(0, 4).map((c, i) => (
                <div key={i} style={S.issueRow}>
                  <span style={S.issueDate}>{c.date ?? ''}</span>
                  <span style={S.issueText}>{[c.model, c.issue, (c.desc ?? '').slice(0, 50)].filter(Boolean).join(' · ')}</span>
                  {c.docId !== undefined && c.docId !== '' ? (
                    <button type="button" style={S.linkBtn} onClick={() => { void openDoc(c.docId, '异常原件') }}>原件</button>
                  ) : null}
                </div>
              ))}
              {batch.documents.slice(0, 6).map(d => (
                <div key={d.filename} style={S.issueRow}><span style={S.issueKind}>{d.scope}</span><span style={S.issueText}>{d.filename}</span></div>
              ))}
              {batch.orders.slice(0, 4).map((o, i) => (
                <div key={i} style={S.issueRow}><span style={S.issueDate}>{o.so_no ?? ''}</span><span style={S.issueText}>{[o.customer, o.model, o.qty].filter(Boolean).join(' · ')}</span></div>
              ))}
            </div>
          )}
        </div>

        <div style={S.cols}>
          <div style={S.card}>
            <div style={S.cardHead}><b>证书到期</b><span style={S.meta}>扫描 {certs?.scanned ?? 0} 份，识别 {certs?.found ?? 0} 份</span></div>
            {(certs?.items ?? []).map(c => (
              <div key={c.filename} style={S.issueRow}>
                <span style={{ ...S.issueKind, background: c.daysLeft < 0 ? '#FEF3F2' : c.daysLeft < 30 ? '#FFFAEB' : '#E7F7F4', color: c.daysLeft < 0 ? '#B42318' : c.daysLeft < 30 ? '#B54708' : '#0E8F84' }}>
                  {c.daysLeft < 0 ? `已过期 ${-c.daysLeft} 天` : `${c.daysLeft} 天`}
                </span>
                <button type="button" style={{ ...S.fileLink, flex: 1, minWidth: 0, textAlign: 'left' }} title={c.filename}
                  onClick={() => { void openDoc(c.id, c.filename) }}>{c.filename}</button>
                <span style={{ ...S.meta, flex: 'none' }}>{c.expiry}</span>
                {c.id === undefined ? null : (
                  <button type="button" style={S.miniLink} onClick={() => { void downloadDoc(c.id, c.filename) }}>下载</button>
                )}
              </div>
            ))}
            {(certs?.items ?? []).length === 0 ? <div style={S.meta}>{certs?.hint ?? '暂无识别到到期日'}</div> : null}
          </div>
          <div style={S.card}>
            <div style={S.cardHead}><b>来料检验（IQC）</b><span style={S.meta}>共 {iqc?.total ?? 0} 份</span></div>
            {(iqc?.recent ?? []).slice(0, 6).map(r => (
              <div key={r.filename} style={S.issueRow}>
                <button type="button" style={{ ...S.fileLink, flex: 1, minWidth: 0, textAlign: 'left' }} title={r.filename}
                  onClick={() => { void openDoc(r.id, r.filename) }}>{r.filename}</button>
                {r.id === undefined ? null : (
                  <button type="button" style={S.miniLink} onClick={() => { void downloadDoc(r.id, r.filename) }}>下载</button>
                )}
              </div>
            ))}
            <div style={S.meta}>{iqc?.hint ?? ''}</div>
          </div>
          <div style={S.card}>
            <div style={S.cardHead}><b>质量报表</b><span style={S.meta}>周报 / 月报</span></div>
            <div style={S.row}>
              <button type="button" style={S.ghost} disabled={repBusy} onClick={() => { void genReport('week') }}>生成周报</button>
              <button type="button" style={S.ghost} disabled={repBusy} onClick={() => { void genReport('month') }}>生成月报</button>
            </div>
            {report === null ? null : (
              <>
                <div style={S.cardHead}><b>{report.label}</b></div>
                <pre style={S.report}>{report.markdown}</pre>
              </>
            )}
          </div>
        </div>

        <div style={S.card}>
          <div style={S.cardHead}><b>最近异常</b><span style={S.meta}>{data.recent.length} 条</span></div>
          {data.recent.map((r, i) => (
            <div key={i} style={S.issueRow}>
              <span style={S.issueDate}>{r.date ?? ''}</span>
              <span style={S.issueKind}>{r.kind === 'customer' ? '客诉' : r.kind === 'process' ? '制程' : '异常'}</span>
              <span style={S.issueText}>
                {[r.customer, r.model, r.issue, (r.desc ?? '').slice(0, 60)].filter(Boolean).join(' · ')}
              </span>
              {r.docId !== undefined && r.docId !== '' ? (
                <button type="button" style={S.linkBtn} onClick={() => { void openDoc(r.docId, `异常原件 · ${r.date ?? ''}`) }}>原件</button>
              ) : null}
            </div>
          ))}
        </div>
      </div>
      {pv === null ? null : (
        <div style={S.mask} onClick={() => setPv(null)}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>{pv.title}</b>
              <span style={{ display: 'inline-flex', gap: 8 }}>
                {pv.id === undefined ? null : (
                  <button type="button" style={S.primary} onClick={() => { void downloadDoc(pv.id, pv.title) }}>下载原件</button>
                )}
                <button type="button" style={S.ghost} onClick={() => setPv(null)}>关闭</button>
              </span>
            </div>
            {pv.kind === 'image' && pv.dataUrl !== undefined ? <img src={pv.dataUrl} alt={pv.title} style={S.pvImg} /> : null}
            {pv.kind === 'images' ? (pv.images ?? []).map((u, i) => (
              <div key={i} style={S.pvPage}>
                <div style={S.pvPageNo}>源文件版式 · 第 {i + 1} 页{(pv.images ?? []).length > 1 ? ` / 共 ${(pv.images ?? []).length} 页` : ''}</div>
                <img src={u} alt={`${pv.title} 第${i + 1}页`} style={S.pvImg} />
              </div>
            )) : null}
            {pv.kind === 'text' ? <pre style={S.pvText}>{pv.text ?? ''}</pre> : null}
            {pv.kind === 'unsupported' ? <div style={S.meta}>{pv.text ?? '这种格式不能预览'}</div> : null}
          </div>
        </div>
      )}
      {histView === null ? null : (
        <div style={S.hMask} onClick={() => setHistView(null)}>
          <div style={S.hModal} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>{histView.name} · 品质履历</b>
              <span style={S.meta}>从客诉 + 制程异常记录汇总</span>
              <span style={S.spacer} />
              <div style={S.tabRow}>
                <button type="button" style={histView.tab === 'issues' ? S.tabOn : S.tab} onClick={() => setHistView({ ...histView, tab: 'issues' })}>📋 问题履历</button>
                <button type="button" style={histView.tab === 'history' ? S.tabOn : S.tab} onClick={() => setHistView({ ...histView, tab: 'history' })}>🕐 时间履历</button>
              </div>
              <button type="button" style={S.ghost} onClick={() => setHistView(null)}>关闭</button>
            </div>
            {histView.busy ? <div style={S.empty}>加载中…</div>
              : histView.data === null ? <div style={S.empty}>加载失败</div>
                : (histView.data.records ?? []).length === 0 ? <div style={S.empty}>这个型号暂无品质记录</div>
                  : histView.tab === 'issues' ? (
                    <div style={S.hBody}>
                      <div style={S.hStats}>
                        <div style={S.stat}><span style={S.statB}>{histView.data.count}</span>个问题</div>
                        <div style={S.stat}><span style={S.statB}>{histView.data.batches}</span>个批次</div>
                        <div style={S.stat}><span style={S.statB}>{histView.data.byKind.customer ?? 0}</span>客诉</div>
                        <div style={S.stat}><span style={S.statB}>{histView.data.byKind.process ?? 0}</span>制程</div>
                      </div>
                      {Object.entries(histView.data.records.reduce<Record<string, Array<QualityHistory['records'][number]>>>((groups, row) => {
                        const issue = row.kws?.[0] ?? '未分类'
                        ;(groups[issue] ??= []).push(row)
                        return groups
                      }, {})).sort((a, b) => b[1].length - a[1].length).map(([issue, group]) => {
                        return (
                          <div key={issue}>
                            <div style={S.hGroup}><span style={S.groupBar} />{issue}<span style={S.groupN}>{group.length} 次</span></div>
                            <table style={S.table}>
                              <thead><tr><th style={S.th}>日期</th><th style={S.th}>类型</th><th style={S.th}>问题描述</th><th style={S.th}>原因</th><th style={S.th}>措施</th><th style={S.th}>状态</th></tr></thead>
                              <tbody>
                                {group.map((c, i) => (
                                  <tr key={i}>
                                    <td style={S.td}>{c.date ?? ''}</td>
                                    <td style={S.td}><span style={S.kindTag}>{c.kind === 'customer' ? '客诉' : c.kind === 'process' ? '制程' : '异常'}</span></td>
                                    <td style={S.td}>{c.desc ?? ''}</td>
                                    <td style={S.td}>{c.cause ?? ''}</td>
                                    <td style={S.td}>{c.action ?? ''}</td>
                                    <td style={S.td}>{c.status ?? '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )
                      })}
                      <div style={S.hNote}><b>分组口径</b>：问题类型从「问题描述」提取关键词（气泡/砂眼/色差/污染/边缘不齐/褶皱/厚度不良…），一个问题归到首个关键词；原因/措施来自经验教训清单，状态多为结案日期。</div>
                    </div>
                  ) : (
                    <div style={S.hBody}>
                      <div style={S.hist}>
                        {(histView.data.records ?? []).map((c, i) => (
                          <div key={i} style={S.hItem}>
                            <span style={{ ...S.hDot, borderColor: c.kind === 'customer' ? '#B42318' : '#175CD3', color: c.kind === 'customer' ? '#B42318' : '#175CD3' }}>{c.kind === 'customer' ? '客' : '制'}</span>
                            <div style={S.hCard}>
                              <div style={S.hTop}>
                                <span style={S.hDate}>{c.date ?? ''}</span>
                                <span style={S.kindTag}>{c.kind === 'customer' ? '客诉' : c.kind === 'process' ? '制程' : '异常'}</span>
                                {(c.kws ?? []).slice(0, 2).map(k => <span key={k} style={S.chip}>{k}</span>)}
                              </div>
                              <div style={S.hTitle}>{c.desc ?? ''}</div>
                              <div style={S.hEv}>
                                {c.cause ? <span>原因：<b>{c.cause.slice(0, 40)}</b></span> : null}
                                {c.action ? <span>措施：<b>{c.action.slice(0, 40)}</b></span> : null}
                                {c.status ? <span>状态：<b>{c.status}</b></span> : null}
                                {c.batch ? <span>批次：<b>{c.batch}</b></span> : null}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div style={S.hNote}><b>节点来源</b>：客诉 + 制程异常记录（经验教训清单），按时间倒序，每个节点带问题描述、原因、措施、状态、批次。客诉=红点、制程=蓝点。</div>
                    </div>
                  )}
          </div>
        </div>
      )}
    </div>
  )
}

function Kpi({ label, value, hint }: { label: string; value: number | string; hint: string }): ReactNode {
  return (
    <div style={S.kpi}>
      <span style={S.kpiLabel}>{label}</span>
      <b style={S.kpiValue}>{value}</b>
      <span style={S.kpiHint}>{hint}</span>
    </div>
  )
}

function Rank({ title, items, max, onPick, pickLabel, pickHint }: {
  title: string
  items: ReadonlyArray<CountItem>
  max: number
  onPick?: (name: string) => void
  pickLabel?: string
  pickHint?: string
}): ReactNode {
  return (
    <div style={S.card}>
      <div style={S.cardHead}><b>{title}</b>{onPick !== undefined && pickHint !== undefined ? <span style={S.meta}>{pickHint}</span> : null}</div>
      {items.length === 0 ? <div style={S.meta}>暂无数据</div> : items.map(it => (
        <div key={it.name} style={S.rankRow}>
          {onPick !== undefined ? (
            <button type="button" style={S.rankNameBtn} title={it.name} onClick={() => onPick(it.name)}>{it.name || '未填'}</button>
          ) : (
            <span style={S.rankName} title={it.name}>{it.name || '未填'}</span>
          )}
          <span style={S.rankBar}><i style={{ ...S.rankFill, width: pct(it.count, max) }} /></span>
          <span style={S.rankCount}>{it.count}</span>
          {onPick !== undefined && pickLabel !== undefined ? (
            <button type="button" style={S.rankPick} onClick={() => onPick(it.name)}>{pickLabel}</button>
          ) : null}
        </div>
      ))}
    </div>
  )
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  bar: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', borderBottom: '1px solid #E4E7EC', flex: 'none' } as CSSProperties,
  title: { fontSize: 14 } as CSSProperties,
  meta: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  ghost: { height: 28, padding: '0 11px', borderRadius: 7, border: '1px solid #E4E7EC', background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer' } as CSSProperties,
  body: { flex: 1, overflow: 'auto', padding: '14px 18px', display: 'grid', gap: 12, alignContent: 'start' } as CSSProperties,
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 } as CSSProperties,
  kpi: { border: '1px solid #EFF2F5', borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 2 } as CSSProperties,
  kpiLabel: { fontSize: 11, color: '#667085' } as CSSProperties,
  kpiValue: { fontSize: 20, color: '#101828' } as CSSProperties,
  kpiHint: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  card: { border: '1px solid #EFF2F5', borderRadius: 10, padding: '10px 12px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6, minWidth: 0 } as CSSProperties,
  cardHead: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 12.5, color: '#344054' } as CSSProperties,
  trend: { display: 'flex', alignItems: 'flex-end', gap: 6, height: 96, paddingTop: 6 } as CSSProperties,
  trendCol: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4 } as CSSProperties,
  barFill: { width: '70%', borderRadius: '3px 3px 0 0', background: '#10B3A5', minHeight: 3 } as CSSProperties,
  trendLabel: { fontSize: 9.5, color: '#98A2B3' } as CSSProperties,
  cols: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 } as CSSProperties,
  rankRow: { display: 'grid', gridTemplateColumns: '84px 1fr 30px auto', alignItems: 'center', gap: 6, fontSize: 11.5 } as CSSProperties,
  rankName: { color: '#344054', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  rankNameBtn: {
    color: '#0E8F84', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    border: 'none', background: 'transparent', padding: 0, fontSize: 11.5, cursor: 'pointer',
    textAlign: 'left' as const, textDecoration: 'underline',
  } as CSSProperties,
  rankPick: {
    border: '1px solid #10B3A5', background: '#fff', color: '#0E8F84', borderRadius: 6,
    fontSize: 10.5, padding: '1px 7px', cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  rankBar: { height: 6, background: '#F2F4F7', borderRadius: 3, overflow: 'hidden' } as CSSProperties,
  rankFill: { display: 'block', height: '100%', background: '#10B3A5', borderRadius: 3 } as CSSProperties,
  rankCount: { color: '#667085', textAlign: 'right' } as CSSProperties,
  row: { display: 'flex', gap: 8, alignItems: 'center' } as CSSProperties,
  input: { flex: '0 1 240px', height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  primary: { height: 30, padding: '0 14px', borderRadius: 7, border: '1px solid #10B3A5', background: '#10B3A5', color: '#fff', fontSize: 12, cursor: 'pointer' } as CSSProperties,
  detail: { display: 'grid', gap: 6, borderTop: '1px dashed #E4E7EC', paddingTop: 8 } as CSSProperties,
  chips: { display: 'flex', flexWrap: 'wrap', gap: 6 } as CSSProperties,
  chip: { fontSize: 10.5, color: '#0E8F84', background: '#E7F7F4', borderRadius: 4, padding: '1px 6px' } as CSSProperties,
  fileLink: { border: 'none', background: 'transparent', padding: 0, color: '#0E8F84', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  docChip: { fontSize: 10.5, color: '#475467', background: '#F2F4F7', borderRadius: 4, padding: '1px 6px', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  issueRow: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '4px 0', borderBottom: '1px dashed #F2F4F7', fontSize: 12 } as CSSProperties,
  issueDate: { fontSize: 10.5, color: '#98A2B3', flex: 'none', width: 70 } as CSSProperties,
  issueKind: { fontSize: 10.5, color: '#B54708', background: '#FFFAEB', borderRadius: 4, padding: '0 5px', flex: 'none' } as CSSProperties,
  issueText: { color: '#344054', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  cluster: { borderTop: '1px dashed #EFF2F5', paddingTop: 6, display: 'grid', gap: 3 } as CSSProperties,
  clusterHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  clusterCount: { fontSize: 12.5, color: '#101828' } as CSSProperties,
  clusterSample: { fontSize: 11.5, color: '#667085', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  nav: { position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 6, padding: '8px 18px', background: '#fff', borderBottom: '1px solid #EAECF0' } as CSSProperties,
  navBtn: { border: '1px solid #E4E7EC', background: '#FBFCFD', color: '#344054', borderRadius: 999, fontSize: 11.5, padding: '3px 10px', cursor: 'pointer' } as CSSProperties,
  group: { fontSize: 11.5, fontWeight: 700, color: '#0E8F84', letterSpacing: 0.3, margin: '2px 0 -4px' } as CSSProperties,
  mask: { position: 'fixed', inset: 0, background: 'rgba(16,24,40,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 } as CSSProperties,
  modal: { width: 'min(880px, 88vw)', maxHeight: '82vh', overflow: 'auto', background: '#fff', borderRadius: 12, padding: 14, display: 'grid', gap: 8 } as CSSProperties,
  modalHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 } as CSSProperties,
  modalTitle: { fontSize: 13.5, color: '#101828' } as CSSProperties,
  pvPage: { display: 'grid', gap: 4 } as CSSProperties,
  pvPageNo: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  pvImg: { maxWidth: '100%', borderRadius: 8, border: '1px solid #EAECF0', background: '#fff' } as CSSProperties,
  pvText: { margin: 0, fontSize: 11.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', background: '#FBFCFD', padding: 10, borderRadius: 8, maxHeight: '64vh', overflow: 'auto' } as CSSProperties,
  miniLink: { border: 'none', background: 'transparent', color: '#0E8F84', fontSize: 11, cursor: 'pointer', flex: 'none', padding: 0 } as CSSProperties,
  linkBtn: { marginLeft: 'auto', border: '1px solid #10B3A5', background: '#fff', color: '#0E8F84', borderRadius: 6, fontSize: 11.5, padding: '2px 8px', cursor: 'pointer' } as CSSProperties,
  report: { margin: 0, fontSize: 11.5, lineHeight: 1.7, color: '#344054', whiteSpace: 'pre-wrap', background: '#FBFCFD', borderRadius: 8, padding: '8px 10px', maxHeight: 220, overflow: 'auto' } as CSSProperties,
  empty: { padding: 24, fontSize: 12.5, color: '#667085' } as CSSProperties,
  hMask: { position: 'fixed', inset: 0, background: 'rgba(16,24,40,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 70, padding: 24 } as CSSProperties,
  hModal: { width: 'min(1080px, 94vw)', maxHeight: '88vh', overflow: 'auto', background: '#fff', borderRadius: 14, padding: '16px 18px 14px', display: 'grid', gap: 10, boxShadow: '0 24px 80px rgba(16,24,40,.28)' } as CSSProperties,
  hBody: { display: 'grid', gap: 4, alignContent: 'start' } as CSSProperties,
  hStats: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } as CSSProperties,
  stat: { border: '1px solid #E4E7EC', borderRadius: 9, padding: '7px 11px', fontSize: 11.5, color: '#475467', background: '#FCFDFD' } as CSSProperties,
  statB: { fontSize: 14, color: '#101828', fontWeight: 600, marginRight: 3 } as CSSProperties,
  hGroup: { fontSize: 12, fontWeight: 700, color: '#344054', margin: '12px 0 4px', display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  groupBar: { width: 3, height: 13, background: '#10B3A5', borderRadius: 2, flex: 'none' } as CSSProperties,
  groupN: { fontWeight: 400, color: '#667085', fontSize: 11 } as CSSProperties,
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 12 } as CSSProperties,
  th: { textAlign: 'left' as const, padding: '6px 8px', color: '#667085', fontWeight: 500, borderBottom: '1px solid #E4E7EC', background: '#F9FAFB', whiteSpace: 'nowrap' } as CSSProperties,
  td: { padding: '7px 8px', borderBottom: '1px solid #F4F6F8', color: '#344054', verticalAlign: 'top' } as CSSProperties,
  kindTag: { fontSize: 10, color: '#B54708', background: '#FFFAEB', borderRadius: 4, padding: '0 5px', flex: 'none', whiteSpace: 'nowrap' } as CSSProperties,
  hist: { position: 'relative', paddingLeft: 26, marginTop: 4 } as CSSProperties,
  hItem: { position: 'relative', padding: '0 0 12px 0' } as CSSProperties,
  hDot: { position: 'absolute', left: -26, top: 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', border: '2px solid #D0D5DD', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#667085' } as CSSProperties,
  hCard: { border: '1px solid #E4E7EC', borderRadius: 10, padding: '10px 12px', background: '#fff' } as CSSProperties,
  hTop: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } as CSSProperties,
  hDate: { fontSize: 12, fontWeight: 700, fontVariantNumeric: 'tabular-nums' } as CSSProperties,
  hTitle: { fontSize: 12.5, color: '#101828', marginTop: 4 } as CSSProperties,
  hEv: { fontSize: 11, color: '#667085', marginTop: 6, paddingTop: 6, borderTop: '1px dashed #EFF2F5', display: 'flex', gap: 12, flexWrap: 'wrap' } as CSSProperties,
  hNote: { marginTop: 8, fontSize: 11, color: '#667085', lineHeight: 1.8, borderTop: '1px dashed #E4E7EC', paddingTop: 8 } as CSSProperties,
  tabRow: { display: 'flex', gap: 4, flex: 'none' } as CSSProperties,
  tab: {
    border: '1px solid #E4E7EC', background: '#fff', color: '#475467', borderRadius: 999,
    fontSize: 11.5, padding: '3px 12px', cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  tabOn: {
    border: '1px solid #10B3A5', background: '#E7F7F4', color: '#0E8F84', borderRadius: 999,
    fontSize: 11.5, padding: '3px 12px', cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: 600,
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
