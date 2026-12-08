/**
 * Personal profile pane: who is signed in, from which department, and what the
 * knowledge base grants them. Permissions are read from the server on every
 * open, so a role change takes effect without reinstalling anything.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken, signIn, signOut } from '../lib/auth'
import { openKnowledgeBase } from '../lib/open'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

/** 6 位纯数字＝安装码（与服务端一致）。 */
const CODE_RE = /^\d{6}$/

interface TodoRow {
  readonly id: number
  readonly meeting_id: string
  readonly meeting_title?: string
  readonly text: string
  readonly done: number
}

interface Me {
  readonly uid?: string
  readonly org?: string
  readonly scope?: string
  readonly libraries?: number
  readonly mailConnected?: boolean
  readonly isAdmin?: boolean
}

/**
 * Profile card with a re-login action.
 * @returns the pane content.
 */
export function MyPane(): ReactNode {
  const [me, setMe] = useState<Me | null>(null)
  const [err, setErr] = useState('')
  const [todos, setTodos] = useState<TodoRow[]>([])
  const [codeOpen, setCodeOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [codeMsg, setCodeMsg] = useState('')

  useEffect(() => {
    const token = readToken()
    if (token === '') { setErr('未登录'); return }
    const auth = { headers: { Authorization: `Bearer ${token}` } }
    fetch(`${API}/me`, auth).then(r => r.json()).then(setMe).catch(e => setErr(String(e)))
    fetch(`${API}/meeting/todos/mine`, auth).then(r => r.json())
      .then((d: { todos?: TodoRow[] }) => setTodos(d.todos ?? []))
      .catch(() => setTodos([]))
  }, [])

  const toggle = (row: TodoRow): void => {
    const token = readToken()
    const done = row.done ? 0 : 1
    setTodos(prev => prev.map(t => (t.id === row.id ? { ...t, done } : t)))
    fetch(`${API}/meeting/todos/toggle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: row.id, done }),
    }).catch(() => setTodos(prev => prev.map(t => (t.id === row.id ? { ...t, done: row.done } : t))))
  }

  const logout = (): void => {
    void signOut().catch(e => setErr(String(e.message ?? e)))
  }

  /**
   * 2026-12-07：令牌被服务端判失效（如 TOKEN_VER 升级）后，用户以前只能重装
   * 或重装驱动 安装.cmd 才能恢复。这里给一个自助入口：管理员给 6 位安装码，
   * 员工在本页填一下即可换新凭证，不用重装、不用退出。
   */
  const reauthorize = async (): Promise<void> => {
    const code = draft.trim()
    if (!CODE_RE.test(code)) { setCodeMsg('请输入 6 位数字安装码'); return }
    setCodeBusy(true)
    setCodeMsg('')
    try {
      const response = await fetch(`${API}/pack/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
        credentials: 'omit',
        cache: 'no-store',
      })
      const body = await response.json().catch(() => ({})) as { token?: unknown; error?: unknown }
      if (!response.ok) {
        throw new Error(typeof body.error === 'string' ? body.error : `验证失败（HTTP ${response.status}）`)
      }
      const token = typeof body.token === 'string' ? body.token : ''
      if (token === '') throw new Error('安装码已失效，请向管理员重新索取')
      await signIn(token)
      setDraft('')
      setCodeOpen(false)
      setCodeMsg('已更新凭证，正在重新加载…')
      // 整页重载：让所有面板用新令牌重新拉数据，避免旧响应混在页面上。
      window.setTimeout(() => window.location.reload(), 600)
    } catch (error) {
      setCodeMsg(error instanceof Error ? error.message : '验证失败')
    } finally {
      setCodeBusy(false)
    }
  }

  return (
    <div style={S.root}>
      <div style={S.bar}><b style={S.title}>我的档案</b></div>
      {err !== '' ? <div style={S.err}>{err}</div> : null}
      <div style={S.body}>
        <div style={S.card}>
          <div style={S.head}>
            <span style={S.avatar}>{(me?.uid ?? '?').slice(0, 1).toUpperCase()}</span>
            <div>
              <div style={S.name}>{me?.uid ?? '（未识别）'}</div>
              <div style={S.sub}>{me?.org ?? '—'} · {me?.scope ?? '—'}</div>
            </div>
            {me?.isAdmin ? <span style={S.admin}>管理员</span> : null}
          </div>

          <div style={S.grid}>
            <div style={S.cell}><small>可见知识库</small><b>{me?.libraries ?? '—'} 个</b></div>
            <div style={S.cell}><small>邮箱归档</small><b>{me?.mailConnected ? '已连接' : '未连接'}</b></div>
            <div style={S.cell}><small>权限来源</small><b>企微组织架构</b></div>
          </div>

          <div style={S.note}>
            权限与企微工作台一致：按部门、岗位与个人授权计算可见库，每次请求服务端重算；
            调岗或离职后旧令牌立即失效。
          </div>

          {me?.isAdmin ? (
            <div style={S.adminBox}>
              <div style={S.adminHead}>管理员工具</div>
              <button type="button" style={S.adminLink} onClick={() => openKnowledgeBase('pack-admin')}>
                📋 授权登记（给员工发安装码）
              </button>
            </div>
          ) : null}

          <div style={S.todoHead}>
            <b style={S.todoTitle}>我的待办</b>
            <span style={S.todoCount}>
              {todos.filter(t => !t.done).length} 条未完成 / 共 {todos.length} 条
            </span>
          </div>
          {todos.length === 0 ? (
            <div style={S.note}>还没有待办。在「AI 听记」的会议纪要里点「待办转清单」，条目会出现在这里。</div>
          ) : (
            <div style={S.todoList}>
              {groupByMeeting(todos).map(group => (
                <div key={group.meetingId} style={S.group}>
                  <div style={S.groupHead}>{group.title || group.meetingId}</div>
                  {group.rows.map(row => (
                    <label key={row.id} style={S.todoRow}>
                      <input type="checkbox" checked={row.done === 1} onChange={() => toggle(row)} />
                      <span style={row.done === 1 ? S.todoDone : S.todoText}>{row.text}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          )}

          <button type="button" style={S.btn} onClick={logout}>退出登录</button>

          <div style={S.reauthBox}>
            <button
              type="button"
              style={S.reauthToggle}
              onClick={() => { setCodeOpen(v => !v); setCodeMsg('') }}
            >
              {codeOpen ? '收起' : '常用问题：提示「API 密钥无效」或令牌失效？'}
            </button>
            {codeOpen ? (
              <div style={S.reauthBody}>
                <div style={S.note}>
                  向管理员要一个 6 位安装码，填在下面即可换新凭证，不用重装。
                </div>
                <div style={S.reauthRow}>
                  <input
                    style={S.reauthInput}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="off"
                    value={draft}
                    disabled={codeBusy}
                    placeholder="6 位数字"
                    onChange={e => setDraft(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={e => { if (e.key === 'Enter' && draft !== '') void reauthorize() }}
                  />
                  <button
                    type="button"
                    style={S.reauthBtn}
                    disabled={codeBusy || draft === ''}
                    onClick={() => { void reauthorize() }}
                  >
                    {codeBusy ? '验证中…' : '更新凭证'}
                  </button>
                </div>
                {codeMsg !== '' ? <div style={S.reauthMsg}>{codeMsg}</div> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Group todo rows by the meeting they came from. */
function groupByMeeting(rows: TodoRow[]): Array<{ meetingId: string; title: string; rows: TodoRow[] }> {
  const map = new Map<string, { meetingId: string; title: string; rows: TodoRow[] }>()
  for (const row of rows) {
    const g = map.get(row.meeting_id) ?? { meetingId: row.meeting_id, title: row.meeting_title ?? '', rows: [] }
    g.rows.push(row)
    map.set(row.meeting_id, g)
  }
  return [...map.values()]
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  bar: { display: 'flex', alignItems: 'center', padding: '12px 18px', borderBottom: '1px solid #E4E7EC' } as CSSProperties,
  title: { fontSize: 14 } as CSSProperties,
  err: { padding: '8px 18px', fontSize: 12, color: '#B42318', background: '#FEF3F2' } as CSSProperties,
  body: { padding: 20 } as CSSProperties,
  card: { maxWidth: 560, border: '1px solid #E4E7EC', borderRadius: 14, padding: 20, display: 'grid', gap: 16 } as CSSProperties,
  head: { display: 'flex', alignItems: 'center', gap: 12 } as CSSProperties,
  avatar: {
    width: 44, height: 44, borderRadius: 12, background: 'rgba(16,179,165,.12)',
    color: '#0E8F84', display: 'grid', placeItems: 'center', fontSize: 18, fontWeight: 700,
  } as CSSProperties,
  name: { fontSize: 16, fontWeight: 600 } as CSSProperties,
  sub: { fontSize: 12, color: '#667085', marginTop: 2 } as CSSProperties,
  admin: {
    marginLeft: 'auto', fontSize: 11, color: '#B54708', background: '#FFFAEB',
    borderRadius: 999, padding: '2px 9px',
  } as CSSProperties,
  grid: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 } as CSSProperties,
  cell: {
    border: '1px solid #EFF2F5', borderRadius: 10, padding: '10px 12px',
    display: 'grid', gap: 4, fontSize: 12.5,
  } as CSSProperties,
  adminBox: {
    marginTop: 12, border: '1px solid #E4E7EC', borderRadius: 10, padding: '10px 12px',
    background: '#FCFDFE',
  } as CSSProperties,
  adminHead: { fontSize: 11.5, color: '#667085', marginBottom: 6 } as CSSProperties,
  adminLink: {
    display: 'inline-block', fontSize: 12.5, color: '#0E8F84', fontWeight: 600,
    textDecoration: 'none',
  } as CSSProperties,
  note: { fontSize: 12, lineHeight: 1.8, color: '#667085', background: '#FBFCFD', borderRadius: 10, padding: '10px 12px' } as CSSProperties,
  todoHead: { display: 'flex', alignItems: 'baseline', gap: 10, borderTop: '1px solid #EFF2F5', paddingTop: 14 } as CSSProperties,
  todoTitle: { fontSize: 13.5 } as CSSProperties,
  todoCount: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  todoList: { display: 'grid', gap: 10 } as CSSProperties,
  group: { border: '1px solid #EFF2F5', borderRadius: 10, overflow: 'hidden' } as CSSProperties,
  groupHead: { padding: '7px 10px', background: '#FBFCFD', fontSize: 11.5, color: '#475467', fontWeight: 600 } as CSSProperties,
  todoRow: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 10px', borderTop: '1px solid #F6F8FA', cursor: 'pointer' } as CSSProperties,
  todoText: { fontSize: 12.5, lineHeight: 1.6, color: '#344054' } as CSSProperties,
  todoDone: { fontSize: 12.5, lineHeight: 1.6, color: '#98A2B3', textDecoration: 'line-through' } as CSSProperties,
  btn: {
    justifySelf: 'start', height: 30, padding: '0 14px', borderRadius: 8,
    border: '1px solid #E4E7EC', background: '#fff', color: '#344054', fontSize: 12.5, cursor: 'pointer',
  } as CSSProperties,
  reauthBox: {
    borderTop: '1px dashed #EFF2F5', paddingTop: 12, display: 'grid', gap: 8,
  } as CSSProperties,
  reauthToggle: {
    justifySelf: 'start', border: 'none', background: 'none', padding: 0,
    fontSize: 11.5, color: '#98A2B3', cursor: 'pointer', textAlign: 'left',
  } as CSSProperties,
  reauthBody: { display: 'grid', gap: 8 } as CSSProperties,
  reauthRow: { display: 'flex', gap: 8, alignItems: 'center' } as CSSProperties,
  reauthInput: {
    width: 120, height: 30, borderRadius: 8, border: '1px solid #D0D5DD',
    padding: '0 10px', fontSize: 13, letterSpacing: 2, textAlign: 'center',
  } as CSSProperties,
  reauthBtn: {
    height: 30, padding: '0 14px', borderRadius: 8, border: 'none',
    background: '#10B3A5', color: '#fff', fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
  } as CSSProperties,
  reauthMsg: { fontSize: 11.5, color: '#B42318' } as CSSProperties,
} satisfies Record<string, CSSProperties>
