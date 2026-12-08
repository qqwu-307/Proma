/**
 * 「今日工作」首页：把散落在各个面板里的事实汇总成一屏。
 *
 * 数据全部复用已有接口（员工 JWT 鉴权，权限仍在服务端）：
 *   · 我的待办   —— /meeting/todos/mine，可就地勾选
 *   · 客户跟进   —— /customers?scope=all（服务端按权限降级），超过 14 天没跟进或从未跟进的排前面
 *   · 最近会议   —— /meetings
 *   · 最近产物   —— 会话工作区（48 小时）
 *   · 待审记忆   —— /memory?kind=pending
 *
 * 业务数据使用员工身份，最近产物来自当前会话的本机工作区。
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { currentLocalSession, recentLocalFiles } from '../lib/localFiles'
import { readToken } from '../lib/auth'
import { BASE } from '../KbPane'
import { openKnowledgeBase } from '../lib/open'
import { openCustomer, openPanel, openWorkspace } from '../lib/navigation'

const API = `${BASE}/kbmcp/api/v1`

/** 超过这个天数没跟进就进提醒。 */
const FOLLOW_DAYS = 14

interface TodoRow {
  readonly id: number
  readonly meeting_id: string
  readonly meeting_title?: string
  readonly text: string
  readonly due?: string
  readonly done: number
  readonly created_at?: number
}

interface CustomerRow {
  readonly name: string
  readonly owner?: string
  readonly ownerName?: string
  readonly unassigned?: boolean
  readonly level?: string
  readonly lastFollowAt?: number | null
  readonly last_follow_at?: number
}

interface MeetingRow {
  readonly id: string
  readonly title: string
  readonly createdText?: string
  readonly status?: string
  readonly segments?: number
}

interface FileRow {
  readonly name: string
  readonly rel: string
  readonly size: number
  readonly mtime: number
}

interface MemoryRow {
  readonly id: number
  readonly text: string
  readonly updatedAt?: string
}

interface HomeData {
  readonly libraries: number
  readonly todos: TodoRow[]
  readonly customers: CustomerRow[]
  readonly meetings: MeetingRow[]
  readonly files: FileRow[]
  readonly pending: MemoryRow[]
  readonly facts: MemoryRow[]
  readonly name: string
  readonly org: string
}

/** 带令牌的 GET；失败返回 null，让每张卡片各自降级。 */
async function getJson<T>(path: string): Promise<T | null> {
  const token = readToken()
  if (token === '') return null
  try {
    const response = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) return null
    return await response.json() as T
  } catch {
    return null
  }
}

/** 相对时间。 */
function ago(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || seconds <= 0) return '从未跟进'
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  if (diff < 3600) return '刚刚'
  if (diff < 86400) return `${Math.round(diff / 3600)} 小时前`
  return `${Math.round(diff / 86400)} 天前`
}

/** 文件大小。 */
function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 按天比较的问候语。 */
function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 19) return '下午好'
  return '晚上好'
}

/** 未完成的待办，按到期文本排序（没写日期的排后面）。 */
function pendingTodos(rows: readonly TodoRow[]): TodoRow[] {
  return rows.filter(row => row.done === 0)
    .slice()
    .sort((a, b) => {
      const da = (a.due ?? '').trim()
      const db = (b.due ?? '').trim()
      if (da === db) return (a.created_at ?? 0) - (b.created_at ?? 0)
      if (da === '') return 1
      if (db === '') return -1
      return da.localeCompare(db)
    })
}

/** 需要跟进的客户：从未跟进，或超过 FOLLOW_DAYS 天。 */
function attentionCustomers(rows: readonly CustomerRow[]): CustomerRow[] {
  const cutoff = Date.now() / 1000 - FOLLOW_DAYS * 86400
  return rows.filter(row => {
    const at = row.lastFollowAt ?? row.last_follow_at ?? 0
    return !at || at < cutoff
  }).sort((a, b) => {
    const aa = a.lastFollowAt ?? a.last_follow_at ?? 0
    const bb = b.lastFollowAt ?? b.last_follow_at ?? 0
    return aa - bb
  })
}

/**
 * 首页。
 * @returns the pane content.
 */
export function HomePane(): ReactNode {
  const [data, setData] = useState<HomeData | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [filesError, setFilesError] = useState('')
  const [toggling, setToggling] = useState<number[]>([])

  const flash = useCallback((text: string) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 2400)
  }, [])

  const load = useCallback(async (): Promise<void> => {
    setBusy(true)
    setError('')
    setFilesError('')
    const sessionId = currentLocalSession()
    const [me, todos, customers, meetings, files, pending, facts] = await Promise.all([
      getJson<{ uid?: string; org?: string; libraries?: number }>('/me'),
      getJson<{ todos?: TodoRow[] }>('/meeting/todos/mine'),
      getJson<{ customers?: CustomerRow[]; me?: { name?: string }; scope?: 'mine' | 'all' }>('/customers?scope=all&limit=200'),
      getJson<{ items?: MeetingRow[] }>('/meetings?limit=6'),
      recentLocalFiles(sessionId, 48).then(items => ({ items })).catch((error: unknown) => {
        setFilesError(error instanceof Error ? error.message : '本机文件读取失败')
        return null
      }),
      getJson<{ items?: MemoryRow[] }>('/memory?kind=pending&limit=20'),
      getJson<{ items?: MemoryRow[] }>('/memory?kind=fact&limit=30'),
    ])
    if (me === null && todos === null && customers === null && meetings === null
      && files === null && pending === null) {
      setError(readToken() === '' ? '未登录：请先在「知识库」页签完成企微扫码' : '数据加载失败，点右上角刷新重试')
    }
    setData({
      libraries: me?.libraries ?? 0,
      todos: todos?.todos ?? [],
      customers: customers?.customers ?? [],
      meetings: meetings?.items ?? [],
      files: files?.items ?? [],
      pending: pending?.items ?? [],
      facts: facts?.items ?? [],
      name: customers?.me?.name ?? me?.uid ?? '',
      org: me?.org ?? '',
    })
    setBusy(false)
  }, [])

  useEffect(() => { void load() }, [load])

  const toggle = (row: TodoRow): void => {
    const token = readToken()
    if (token === '') return
    const done = row.done === 0 ? 1 : 0
    setToggling(list => [...list, row.id])
    setData(prev => prev === null ? prev : {
      ...prev,
      todos: prev.todos.map(t => t.id === row.id ? { ...t, done } : t),
    })
    fetch(`${API}/meeting/todos/toggle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: row.id, done }),
    }).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
    }).catch(() => {
      setData(prev => prev === null ? prev : {
        ...prev,
        todos: prev.todos.map(t => t.id === row.id ? { ...t, done: row.done } : t),
      })
      flash('勾选没有保存成功，请稍后重试')
    }).finally(() => {
      setToggling(list => list.filter(id => id !== row.id))
    })
  }

  if (data === null) {
    return <div style={S.empty}>{error === '' ? '正在汇总…' : error}</div>
  }

  const todos = pendingTodos(data.todos)
  const weekAgo = Date.now() - 7 * 86400 * 1000
  const recentFacts = data.facts.filter(item => {
    const at = Date.parse((item.updatedAt ?? '').replace(' ', 'T'))
    return Number.isFinite(at) && at >= weekAgo
  }).slice(0, 5)
  const attention = attentionCustomers(data.customers)
  const today = new Date()
  const dateText = `${today.getMonth() + 1} 月 ${today.getDate()} 日 · 周${'日一二三四五六'.charAt(today.getDay())}`

  return (
    <div style={S.root}>
      <div style={S.top}>
        <div>
          <div style={S.hello}>{greeting()}{data.name === '' ? '' : `，${data.name}`}</div>
          <div style={S.sub}>{dateText}</div>
        </div>
        <span style={S.row}>
          {notice === '' ? null : <span style={S.notice}>{notice}</span>}
          <button type="button" style={S.ghost} disabled={busy} onClick={() => { void load() }}>
            {busy ? '刷新中…' : '刷新'}
          </button>
        </span>
      </div>

      <div style={S.shortcuts}>
        {([['meeting', 'AI 听记', '会议转写与纪要', '▤'], ['customer', '客户罗盘', '客户画像与跟进', '◎'],
           ['quality', '品质分析', '客诉与制程异常', '⚑'], ['analysis', '研发分析', '实验数据、对比与报告', '⚗']] as const)
          .map(([panel, label, hint, icon]) => (
            <button key={label} type="button" style={S.sc} title={hint} onClick={() => openPanel(panel)}>
              <span style={S.scIcon}>{icon}</span>
              <span style={S.scBody}>
                <span style={S.scTitle}>{label}</span>
                <span style={S.scHint}>{hint}</span>
              </span>
            </button>
          ))}
      </div>

      <div style={S.kpis}>
        <Kpi label="会议待办" value={todos.length} hint="我的未完成会议动作" onClick={() => { openPanel('todo') }} />
        <Kpi label="可见知识库" value={data.libraries} hint="问答能引用的资料范围" onClick={() => { openKnowledgeBase('docs') }} />
        <Kpi label="客户待跟进" value={attention.length} hint={`超过 ${FOLLOW_DAYS} 天或从未跟进`} onClick={() => { openPanel('customer') }} />

      </div>

      <div style={S.cols}>
        <section style={S.card}>
          <Head title="我的待办" hint={`${todos.length} 条未完成`} action={{ label: '听记', onClick: () => { openPanel('meeting') } }} />
          {todos.length === 0
            ? <div style={S.empty}>没有待办。会议纪要生成后，待办会自动出现在这里。</div>
            : todos.slice(0, 8).map(row => (
              <label key={row.id} style={S.todo}>
                <input
                  type="checkbox"
                  checked={false}
                  disabled={toggling.includes(row.id)}
                  onChange={() => toggle(row)}
                />
                <span style={S.todoBody}>
                  <span style={S.todoText}>{row.text}</span>
                  <span style={S.todoMeta}>
                    {row.meeting_title === undefined || row.meeting_title === '' ? '会议待办' : row.meeting_title}
                    {row.due === undefined || row.due === '' ? '' : ` · 到期 ${row.due}`}
                  </span>
                </span>
              </label>
            ))}
          {todos.length > 8 ? <div style={S.more}>还有 {todos.length - 8} 条，在「记忆库」里查看全部</div> : null}
        </section>

        <section style={S.card}>
          <Head title="客户跟进" hint={`${data.customers.length} 位客户`} action={{ label: '客户罗盘', onClick: () => { openPanel('customer') } }} />
          {data.customers.length === 0
            ? <div style={S.empty}>客户台账还没有数据。把客户 Excel 放进 <code>/srv/kb/inbox/sales</code>，或在「客户罗盘」里从归档邮件发现客户。</div>
            : attention.length === 0
            ? <div style={S.empty}>客户的跟进节奏都在 {FOLLOW_DAYS} 天内。</div>
            : attention.slice(0, 6).map(row => (
              <button key={row.name} type="button" style={S.line} onClick={() => { openCustomer(row.name) }}>
                <span style={S.lineMain}>
                  <b style={S.lineTitle}>{row.name}</b>
                  <span style={S.lineSub}>
                    {row.unassigned === true ? '未分配' : (row.ownerName ?? row.owner ?? '')}
                    {row.level === undefined || row.level === '' ? '' : ` · ${row.level}`}
                  </span>
                </span>
                <span style={S.badge}>{ago(row.lastFollowAt ?? row.last_follow_at)}</span>
              </button>
            ))}
          {attention.length > 6 ? <div style={S.more}>还有 {attention.length - 6} 位需要跟进</div> : null}
        </section>

        <section style={S.card}>
          <Head title="最近会议" hint="AI 听记" action={{ label: '全部', onClick: () => { openPanel('meeting') } }} />
          {data.meetings.length === 0
            ? <div style={S.empty}>还没有会议记录。到「AI 听记」上传录音或从企微会议同步。</div>
            : data.meetings.slice(0, 4).map(row => (
              <button key={row.id} type="button" style={S.line} onClick={() => { openPanel('meeting') }}>
                <span style={S.lineMain}>
                  <b style={S.lineTitle}>{row.title === '' ? '（无标题会议）' : row.title}</b>
                  <span style={S.lineSub}>{row.createdText ?? ''}{row.status === '' ? '' : ` · ${row.status}`}</span>
                </span>
                <span style={S.chev}>›</span>
              </button>
            ))}
        </section>

        <section style={S.card}>
          <Head title="最近产物" hint="48 小时" action={{ label: '文档清单', onClick: () => { openKnowledgeBase('docs') } }} />
          {data.files.length === 0
            ? <div style={S.empty}>{filesError || '这两天还没有新文件。'}</div>
            : data.files.slice(0, 6).map(row => (
              <button key={row.rel} type="button" style={S.line} onClick={() => { openWorkspace(row.rel) }} title={row.rel}>
                <span style={S.lineMain}>
                  <b style={S.lineTitle}>{row.name}</b>
                  <span style={S.lineSub}>{row.rel} · {humanSize(row.size)}</span>
                </span>
                <span style={S.chev}>›</span>
              </button>
            ))}
        </section>
      </div>

      <section style={{ ...S.card, marginTop: 12 }}>
        <Head
          title="最近知识更新"
          hint="确认过的事实，7 天内"
          action={{ label: '文档清单', onClick: () => { openKnowledgeBase('docs') } }}
        />
        {recentFacts.length === 0
          ? <div style={S.empty}>最近 7 天还没有确认的新事实。</div>
          : recentFacts.map((item, index) => (
            <button key={`${item.id}-${index}`} type="button" style={S.line} onClick={() => { openKnowledgeBase('docs') }}>
              <span style={S.lineMain}>
                <b style={S.lineTitle}>{item.text}</b>
                <span style={S.lineSub}>{item.updatedAt === undefined ? '' : item.updatedAt}</span>
              </span>
              <span style={S.chev}>›</span>
            </button>
          ))}
      </section>
    </div>
  )
}

/** 一个指标格。 */
function Kpi({ label, value, hint, onClick }: {
  label: string
  value: number
  hint: string
  onClick: () => void
}): ReactNode {
  return (
    <button type="button" style={S.kpi} onClick={onClick}>
      <span style={S.kpiLabel}>{label}</span>
      <span style={S.kpiValue}>{value}</span>
      <span style={S.kpiHint}>{hint}</span>
    </button>
  )
}

/** 卡片标题行。 */
function Head({ title, hint, action }: {
  title: string
  hint?: string
  action?: { label: string; onClick: () => void }
}): ReactNode {
  return (
    <div style={S.head}>
      <b style={S.headTitle}>{title}</b>
      {hint === undefined ? null : <span style={S.headHint}>{hint}</span>}
      <span style={S.spacer} />
      {action === undefined ? null : (
        <button type="button" style={S.link} onClick={action.onClick}>{action.label}</button>
      )}
    </div>
  )
}

const S = {
  root: { height: '100%', overflow: 'auto', background: '#F7F9FA', padding: '18px 22px 28px' } as CSSProperties,
  top: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 } as CSSProperties,
  hello: { fontSize: 20, fontWeight: 700, color: '#101828' } as CSSProperties,
  sub: { fontSize: 12, color: '#667085', marginTop: 4 } as CSSProperties,
  row: { display: 'inline-flex', alignItems: 'center', gap: 8 } as CSSProperties,
  notice: { fontSize: 11.5, color: '#0E8F84', background: '#E7F7F4', borderRadius: 6, padding: '3px 8px' } as CSSProperties,
  ghost: {
    height: 28, padding: '0 12px', borderRadius: 8, border: '1px solid #E4E7EC',
    background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer',
  } as CSSProperties,
  chips: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 12 } as CSSProperties,
  shortcuts: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10, marginBottom: 12 } as CSSProperties,
  sc: {
    display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderRadius: 12,
    border: '1px solid #E4E7EC', background: '#fff', cursor: 'pointer', textAlign: 'left', minWidth: 0,
  } as CSSProperties,
  scIcon: {
    width: 32, height: 32, borderRadius: 9, background: 'rgba(16,179,165,.10)', color: '#0E8F84',
    display: 'grid', placeItems: 'center', fontSize: 15, flex: 'none',
  } as CSSProperties,
  scBody: { display: 'grid', gap: 1, minWidth: 0 } as CSSProperties,
  scTitle: { fontSize: 12.5, fontWeight: 600, color: '#101828' } as CSSProperties,
  scHint: { fontSize: 10.5, color: '#98A2B3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  chip: {
    height: 28, padding: '0 12px', borderRadius: 999, border: '1px solid #E4E7EC',
    background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer',
  } as CSSProperties,
  chipHint: { fontSize: 10.5, color: '#98A2B3', marginLeft: 4 } as CSSProperties,
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10, marginBottom: 12 } as CSSProperties,
  kpi: {
    display: 'grid', gap: 2, textAlign: 'left', padding: '12px 14px', borderRadius: 12,
    border: '1px solid #E4E7EC', background: '#fff', cursor: 'pointer',
  } as CSSProperties,
  kpiLabel: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  kpiValue: { fontSize: 24, fontWeight: 700, color: '#0E8F84', lineHeight: 1.2 } as CSSProperties,
  kpiHint: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  cols: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 } as CSSProperties,
  card: {
    border: '1px solid #E4E7EC', borderRadius: 12, background: '#fff',
    padding: '12px 14px 10px', minWidth: 0,
  } as CSSProperties,
  head: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } as CSSProperties,
  headTitle: { fontSize: 13.5, color: '#101828' } as CSSProperties,
  headHint: { fontSize: 11, color: '#98A2B3' } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  link: {
    border: 'none', background: 'transparent', color: '#0E8F84', fontSize: 11.5,
    cursor: 'pointer', padding: 0,
  } as CSSProperties,
  todo: {
    display: 'flex', gap: 9, alignItems: 'flex-start', padding: '7px 4px',
    borderTop: '1px solid #F2F4F7', cursor: 'pointer',
  } as CSSProperties,
  todoBody: { display: 'grid', gap: 2, minWidth: 0 } as CSSProperties,
  todoText: { fontSize: 12.5, color: '#101828', lineHeight: 1.45 } as CSSProperties,
  todoMeta: { fontSize: 10.5, color: '#98A2B3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  line: {
    display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
    padding: '7px 4px', border: 'none', borderTop: '1px solid #F2F4F7',
    background: 'transparent', cursor: 'pointer',
  } as CSSProperties,
  lineMain: { display: 'grid', gap: 2, minWidth: 0, flex: 1 } as CSSProperties,
  lineTitle: { fontSize: 12.5, color: '#101828', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  lineSub: { fontSize: 10.5, color: '#98A2B3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  badge: {
    fontSize: 10.5, color: '#B54708', background: '#FEF3E7', borderRadius: 999,
    padding: '2px 8px', whiteSpace: 'nowrap',
  } as CSSProperties,
  chev: { color: '#C4CBD5', fontSize: 14 } as CSSProperties,
  more: { fontSize: 11, color: '#98A2B3', padding: '6px 4px 0' } as CSSProperties,
  empty: { padding: '14px 4px', fontSize: 12, color: '#667085' } as CSSProperties,
} satisfies Record<string, CSSProperties>
