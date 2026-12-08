/** 知识更新走企业 API，文件和最近产物由当前会话的 DSH 宿主提供。 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BASE } from '../KbPane'
import { currentLocalSession, listLocalFiles, openLocalFile, recentLocalFiles } from '../lib/localFiles'
import { readToken } from '../lib/auth'

/** 面板三段。 */
const SECTIONS = [
  { id: 'upload', label: '上传' },
  { id: 'knowledge', label: '知识更新' },
  { id: 'files', label: '文件' },
  { id: 'recent', label: '最近产物' },
] as const
type SectionId = typeof SECTIONS[number]['id']

/** 一条待审提议。 */
interface PendingItem {
  id: number
  text: string
  detail: string
  source: string
  updatedAt: string
  tag: string
}

/** 一条已确认事实。 */
interface FactItem {
  text: string
  detail: string
  source: string
  tier: string
  updatedAt: string
}

/** 一个文件或目录。 */
interface Entry {
  name: string
  rel: string
  dir: boolean
  size: number
  mtime: number
}

const api = (path: string): string => `${BASE}/kbmcp/api/v1${path}`

/** 带令牌请求，返回 JSON；失败抛错。 */
async function getJson<T>(path: string): Promise<T> {
  const token = readToken()
  if (token === '') throw new Error('未登录：请先在「知识库」页签完成企微扫码')
  const response = await fetch(api(path), { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`请求失败（${response.status}）`)
  return await response.json() as T
}

/** 带令牌 POST。 */
async function postJson<T>(path: string, body: unknown): Promise<T> {
  const token = readToken()
  if (token === '') throw new Error('未登录：请先在「知识库」页签完成企微扫码')
  const response = await fetch(api(path), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(json?.error ?? `请求失败（${response.status}）`)
  return json
}

/**
 * 把一段文本送进主对话输入框；没有输入框时退化为复制到剪贴板。
 * @param text - 要插入的文本。
 * @returns 实际发生了什么，用来给用户不同的提示。
 */
async function sendToComposer(text: string): Promise<'inserted' | 'copied' | 'failed'> {
  const editor = document.querySelector<HTMLElement>('[contenteditable="true"]')
  if (editor !== null) {
    editor.focus()
    const selection = window.getSelection()
    if (selection !== null) {
      const range = document.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
      if (document.execCommand('insertText', false, text)) return 'inserted'
    }
  }
  try {
    await navigator.clipboard.writeText(text.trim())
    return 'copied'
  } catch {
    return 'failed'
  }
}

/** 统一的落点提示。 */
async function deliver(text: string, label: string, onNotice: (message: string) => void): Promise<void> {
  const result = await sendToComposer(text)
  if (result === 'inserted') onNotice(`已插入路径：${label}`)
  else if (result === 'copied') onNotice(`已复制路径：${label}`)
  else onNotice('当前不在会话页：路径已显示在预览顶部，选中复制即可')
}

/** 文件大小。 */
function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 相对时间。 */
function ago(seconds: number): string {
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} 分钟前`
  if (diff < 86400) return `${Math.round(diff / 3600)} 小时前`
  return `${Math.round(diff / 86400)} 天前`
}

/**
 * 面板主体。
 * @returns 分段切换 + 三块内容。
 */
export function WorkspacePane({ navigation }: { navigation: { file: string | undefined; revision: number } }): ReactNode {
  const [section, setSection] = useState<SectionId>('knowledge')
  const [notice, setNotice] = useState('')
  const sessionId = currentLocalSession()

  const flash = useCallback((text: string) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 2600)
  }, [])

  const openPreview = useCallback((rel: string) => {
    void openLocalFile(sessionId, rel).catch(error => flash(error instanceof Error ? error.message : '本机预览打开失败'))
  }, [sessionId, flash])
  const file = navigation?.file
  const revision = navigation?.revision
  useEffect(() => { if (file !== undefined) openPreview(file) }, [file, revision, openPreview])

  return (
    <div style={S.root}>
      <div style={S.bar}>
        {SECTIONS.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            style={{ ...S.tab, ...(section === item.id ? S.tabOn : {}) }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {notice === '' ? null : <div style={S.notice}>{notice}</div>}
      <div style={S.body}>
        {section === 'upload' ? <UploadSection onNotice={flash} /> : null}
        {section === 'knowledge' ? <KnowledgeSection onNotice={flash} /> : null}
        {section === 'files' ? <FilesSection sessionId={sessionId} onNotice={flash} onPreview={openPreview} /> : null}
        {section === 'recent' ? <RecentSection sessionId={sessionId} onNotice={flash} onPreview={openPreview} /> : null}
      </div>

    </div>
  )
}

function Head({ title, hint }: { title: string; hint?: string }): ReactNode {
  return (
    <div style={S.head}>
      <b style={S.headTitle}>{title}</b>
      {hint === undefined ? null : <span style={S.headHint}>{hint}</span>}
    </div>
  )
}

/* ---------------------------------------------------------------- 知识更新 */

function KnowledgeSection({ onNotice }: { onNotice: (text: string) => void }): ReactNode {
  const [pending, setPending] = useState<PendingItem[]>([])
  const [facts, setFacts] = useState<FactItem[]>([])
  const [personal, setPersonal] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [decided, setDecided] = useState<number[]>([])

  const load = useCallback(async () => {
    setError('')
    try {
      const [p, f] = await Promise.all([
        getJson<{ items: PendingItem[] }>('/memory?kind=pending&limit=20'),
        getJson<{ items: FactItem[] }>('/memory?kind=fact&limit=12'),
      ])
      setPending(p.items ?? [])
      setFacts(f.items ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    try {
      const token = readToken()
      const response = await fetch(`${BASE}/kbmcp/api/v1/personal-memory`, { headers: { Authorization: `Bearer ${token}` } })
      if (response.ok) {
        const data = await response.json() as { entries?: string[] }
        setPersonal(data.entries ?? [])
      }
    } catch { /* 个人记忆只是附加信息 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const decide = async (id: number, action: 'approve' | 'reject'): Promise<void> => {
    setBusy(true)
    try {
      await postJson('/memory/decide', { id, action })
      setDecided(list => [...list, id])
      onNotice(action === 'approve' ? `已采纳 #${id}` : `已忽略 #${id}`)
      void load()
    } catch (e) {
      onNotice(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const recently = facts.filter(item => {
    const at = Date.parse(item.updatedAt.replace(' ', 'T'))
    return Number.isFinite(at) && Date.now() - at < 7 * 86400 * 1000
  })

  if (error !== '') {
    return (
      <div style={S.empty}>
        {error}
        <button type="button" style={S.linkBtn} onClick={() => { void load() }}>重试</button>
      </div>
    )
  }

  return (
    <div>
      <Head title="待确认的记忆提议" hint={`${pending.length} 条`} />
      {pending.length === 0 ? <div style={S.empty}>没有待确认的提议</div> : pending.map(item => (
        <div key={item.id} style={S.card}>
          <div style={S.cardText}>{item.text}</div>
          {item.detail === '' ? null : <div style={S.cardSub}>{item.detail.slice(0, 120)}</div>}
          <div style={S.cardFoot}>
            <span style={S.time}>#{item.id} · {item.updatedAt.slice(5, 16)}</span>
            <span style={S.row}>
              <button
                type="button"
                disabled={busy || decided.includes(item.id)}
                style={S.okBtn}
                onClick={() => { void decide(item.id, 'approve') }}
              >
                采纳
              </button>
              <button
                type="button"
                disabled={busy || decided.includes(item.id)}
                style={S.noBtn}
                onClick={() => { void decide(item.id, 'reject') }}
              >
                忽略
              </button>
            </span>
          </div>
        </div>
      ))}

      <Head title="近 7 天更新的知识" hint={`${recently.length} 条`} />
      {recently.length === 0 ? <div style={S.empty}>最近没有变化</div> : recently.slice(0, 8).map((item, index) => (
        <div key={index} style={S.card}>
          <div style={S.cardText}>{item.text}</div>
          {item.source === '' ? null : <div style={S.cardSub}>出处：{item.source.slice(0, 60)}</div>}
          <div style={S.cardFoot}>
            <span style={S.time}>{item.tier === 'company' ? '全公司' : item.tier || '部门'} · {item.updatedAt.slice(5, 16)}</span>
          </div>
        </div>
      ))}

      <Head title="我的个人记忆" hint={`${personal.length} 条`} />
      {personal.length === 0
        ? <div style={S.empty}>还没有个人偏好条目，可用 /memo 添加</div>
        : personal.slice(-8).reverse().map((line, index) => (
          <div key={index} style={S.card}>
            <div style={S.cardText}>{line.replace(/^-\s*/, '')}</div>
          </div>
        ))}
    </div>
  )
}

/* ---------------------------------------------------------------- 上传到知识库 */

interface UploadLib {
  scope: string
  label: string
}

interface UploadResult {
  saved?: string[]
  scope?: string
  scope_label?: string
  auto?: boolean
  routed?: Record<string, string[]>
  need_scope?: string[]
  suggest?: Record<string, { scope: string; label: string }>
  naming?: Array<{ file: string; hints?: string[] }>
  errors?: string[]
  error?: string
  reply?: string
}

function UploadSection({ onNotice }: { onNotice: (text: string) => void }): ReactNode {
  const [libs, setLibs] = useState<UploadLib[]>([])
  const [scope, setScope] = useState('auto')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [result, setResult] = useState<UploadResult | null>(null)
  const input = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    getJson<{ items: UploadLib[] }>('/kb/upload-libs')
      .then(d => setLibs(d.items ?? []))
      .catch(() => setLibs([]))
  }, [])

  const addFiles = (list: FileList | null): void => {
    if (list === null) return
    setFiles(prev => [...prev, ...Array.from(list)].slice(0, 20))
  }

  const upload = async (): Promise<void> => {
    if (files.length === 0) { setNote('先选择要上传的文件'); return }
    setBusy(true)
    setNote('')
    setResult(null)
    try {
      const token = readToken()
      const fd = new FormData()
      fd.append('scope', scope === 'auto' ? '' : scope)
      for (const f of files) fd.append('files', f, f.name)
      const response = await fetch(api('/kb/upload'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      })
      const data = await response.json() as UploadResult
      if (!response.ok) {
        setNote(data.error ?? `上传失败（${response.status}）`)
        return
      }
      setResult(data)
      const saved = data.saved ?? []
      if (saved.length > 0) {
        setNote(`已上传 ${saved.length} 个文件，等待入库`)
        onNotice(`已上传 ${saved.length} 个文件`)
        setFiles([])
      } else if ((data.need_scope ?? []).length > 0) {
        setNote(`${data.need_scope?.length ?? 0} 个文件无法自动归类，请在下方选择库后重试`)
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ padding: '12px 14px', display: 'grid', gap: 10 }}>
      <Head title="上传资料到知识库" hint="与企微同一入口" />
      <div style={S.cardText}>
        上传后自动走企微同一套规则：格式白名单、文件头校验、按库权限、自动归类，
        入库后可在会话里检索。
      </div>
      <div
        style={S.drop}
        onClick={() => input.current?.click()}
        onDragOver={e => { e.preventDefault() }}
        onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files) }}
      >
        <b style={S.dropTitle}>拖文件到这里，或点一下选择</b>
        <span style={S.cardSub}>单次最多 20 个、合计 60MB</span>
        <input ref={input} id="kb-upload-input" type="file" multiple style={{ display: 'none' }}
          onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
      </div>
      {files.length > 0 ? (
        <div style={{ display: 'grid', gap: 4 }}>
          {files.map((f, i) => (
            <div key={`${f.name}-${i}`} style={S.fileRow}>
              <span style={S.fileName}>{f.name}</span>
              <span style={S.cardSub}>{fmtSize(f.size)}</span>
              <button type="button" style={S.linkBtn}
                onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))}>移除</button>
            </div>
          ))}
        </div>
      ) : null}
      <div style={S.row}>
        <span style={S.cardSub}>放到</span>
        <select style={S.select} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="auto">自动归类</option>
          {libs.map(l => <option key={l.scope} value={l.scope}>{l.label}</option>)}
        </select>
        <span style={S.spacer} />
        <button type="button" id="kb-upload-btn" style={S.okBtn} disabled={busy} onClick={() => { void upload() }}>
          {busy ? '上传中…' : `上传${files.length > 0 ? ` ${files.length} 个` : ''}`}
        </button>
      </div>
      {note === '' ? null : <div style={S.cardText}>{note}</div>}
      {result === null ? null : (
        <div style={S.uploadResult}>
          {result.auto === true && result.routed !== undefined
            ? Object.entries(result.routed).map(([sc, names]) => (
              <div key={sc} style={S.cardSub}>自动归类到「{sc}」：{names.join('、')}</div>
            ))
            : null}
          {(result.saved ?? []).length > 0 && result.auto !== true
            ? <div style={S.cardSub}>已保存：{(result.saved ?? []).join('、')}</div>
            : null}
          {(result.need_scope ?? []).length > 0 ? (
            <div style={S.cardSub}>
              需要选择库：{(result.need_scope ?? []).map(n => {
                const sg = result.suggest?.[n]
                return sg ? `${n}（建议 ${sg.label}）` : n
              }).join('、')}
            </div>
          ) : null}
          {(result.naming ?? []).length > 0 ? (
            <div style={S.cardSub}>
              命名提示：{(result.naming ?? [])[0]?.hints?.[0] ?? ''}
            </div>
          ) : null}
          {(result.errors ?? []).length > 0 ? (
            <div style={S.cardSub}>失败：{(result.errors ?? []).join('；').slice(0, 200)}</div>
          ) : null}
        </div>
      )}
    </div>
  )
}

function fmtSize(size: number): string {
  if (size <= 0) return '0 B'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/* ---------------------------------------------------------------- 文件 */

function FilesSection({ sessionId, onNotice, onPreview }: {
  sessionId: string | undefined
  onNotice: (text: string) => void
  onPreview: (rel: string) => void
}): ReactNode {
  const [path, setPath] = useState('')
  const [parent, setParent] = useState('')
  const [items, setItems] = useState<Entry[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (next: string) => {
    setLoading(true)
    setError('')
    try {
      setItems(await listLocalFiles(sessionId, next))
      setPath(next)
      setParent(next.includes('/') ? next.slice(0, next.lastIndexOf('/')) : '')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => { void load('') }, [load])

  /** 目录下钻；文件打开预览（引用路径在预览抽屉里）。 */
  const pick = (entry: Entry): void => {
    if (entry.dir) void load(entry.rel)
    else onPreview(entry.rel)
  }

  return (
    <div>
      <Head title="会话工作区" hint={path === '' ? '根目录' : path} />
      <div style={S.row}>
        {path === '' ? null : (
          <button type="button" style={S.linkBtn} onClick={() => { void load(parent) }}>← 上一级</button>
        )}
        <button type="button" style={S.linkBtn} onClick={() => { void load(path) }}>{loading ? '刷新中…' : '刷新'}</button>
      </div>
      {error !== '' ? <div style={S.empty}>{error}</div> : null}
      {items.map(entry => (
        <div key={entry.rel} style={S.fileLine}>
          <button type="button" style={S.fileRow} onClick={() => { pick(entry) }}>
            <span style={S.fileIcon}>{entry.dir ? '📁' : '📄'}</span>
            <span style={S.fileName}>{entry.name}</span>
            <span style={S.fileMeta}>{entry.dir ? '' : humanSize(entry.size)}</span>
          </button>
          {entry.dir ? null : (
            <button
              type="button"
              style={S.quoteBtn}
              title="把这个文件的路径插入输入框"
              onClick={() => { void deliver(`${entry.rel} `, entry.rel, onNotice) }}
            >
              引用
            </button>
          )}
        </div>
      ))}
      {items.length === 0 && error === '' ? <div style={S.empty}>这个目录是空的</div> : null}
    </div>
  )
}

/* ---------------------------------------------------------------- 最近产物 */

function RecentSection({ sessionId, onNotice, onPreview }: {
  sessionId: string | undefined
  onNotice: (text: string) => void
  onPreview: (rel: string) => void
}): ReactNode {
  const [items, setItems] = useState<Entry[]>([])
  const [error, setError] = useState('')
  const [hours, setHours] = useState(48)

  const load = useCallback(async (span: number) => {
    setError('')
    try {
      setItems(await recentLocalFiles(sessionId, span))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [sessionId])

  useEffect(() => { void load(hours) }, [load, hours])

  return (
    <div>
      <Head title={`最近 ${hours} 小时改动`} hint={`${items.length} 个文件`} />
      <div style={S.row}>
        {[24, 48, 168].map(span => (
          <button
            key={span}
            type="button"
            style={{ ...S.tab, ...(hours === span ? S.tabOn : {}) }}
            onClick={() => setHours(span)}
          >
            {span === 168 ? '7 天' : `${span} 小时`}
          </button>
        ))}
        <button type="button" style={S.linkBtn} onClick={() => { void load(hours) }}>刷新</button>
      </div>
      {error !== '' ? <div style={S.empty}>{error}</div> : null}
      {items.map(entry => (
        <div key={entry.rel} style={S.fileLine}>
          <button type="button" style={S.fileRow} onClick={() => onPreview(entry.rel)}>
            <span style={S.fileIcon}>📄</span>
            <span style={S.fileName}>{entry.rel}</span>
            <span style={S.fileMeta}>{humanSize(entry.size)} · {ago(entry.mtime)}</span>
          </button>
          <button
            type="button"
            style={S.quoteBtn}
            title="把这个文件的路径插入输入框"
            onClick={() => { void deliver(`${entry.rel} `, entry.rel, onNotice) }}
          >
            引用
          </button>
        </div>
      ))}
      {items.length === 0 && error === '' ? <div style={S.empty}>这段时间没有新文件</div> : null}
    </div>
  )
}

/** Tab 标题。 */
export function WorkspaceTabTitle(): ReactNode {
  return <span>资料</span>
}

const S = {
  root: { position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, fontSize: 12.5, color: '#344054' } as CSSProperties,
  bar: { display: 'flex', gap: 6, padding: '8px 10px', borderBottom: '1px solid #E4E7EC', flexWrap: 'wrap' } as CSSProperties,
  tab: {
    height: 26, padding: '0 10px', borderRadius: 999, border: '1px solid #E4E7EC', background: '#fff',
    color: '#475467', fontSize: 12, cursor: 'pointer',
  } as CSSProperties,
  tabOn: { borderColor: '#10B3A5', background: '#E7F7F4', color: '#0E8F84', fontWeight: 600 } as CSSProperties,
  body: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px 24px' } as CSSProperties,
  notice: { margin: '8px 12px 0', padding: '6px 10px', borderRadius: 8, background: '#E7F7F4', color: '#0E8F84', fontSize: 11.5 } as CSSProperties,
  head: { display: 'flex', alignItems: 'baseline', gap: 6, margin: '14px 0 6px' } as CSSProperties,
  headTitle: { fontSize: 12.5, color: '#101828' } as CSSProperties,
  headHint: { fontSize: 11, color: '#98A2B3' } as CSSProperties,
  empty: { fontSize: 11.5, color: '#98A2B3', padding: '8px 0' } as CSSProperties,
  card: { border: '1px solid #E4E7EC', borderRadius: 8, padding: '8px 10px', marginBottom: 6, background: '#fff' } as CSSProperties,
  cardText: { fontSize: 12, color: '#101828', lineHeight: 1.5, wordBreak: 'break-word' as const } as CSSProperties,
  cardSub: { fontSize: 11, color: '#667085', marginTop: 3, lineHeight: 1.45 } as CSSProperties,
  cardFoot: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 } as CSSProperties,
  time: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  row: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' as const } as CSSProperties,
  okBtn: { height: 24, padding: '0 10px', borderRadius: 6, border: '1px solid #10B3A5', background: '#10B3A5', color: '#fff', fontSize: 11.5, cursor: 'pointer' } as CSSProperties,
  noBtn: { height: 24, padding: '0 10px', borderRadius: 6, border: '1px solid #E4E7EC', background: '#fff', color: '#667085', fontSize: 11.5, cursor: 'pointer' } as CSSProperties,
  linkBtn: { height: 24, padding: '0 8px', borderRadius: 6, border: '1px solid #E4E7EC', background: '#fff', color: '#0E8F84', fontSize: 11.5, cursor: 'pointer' } as CSSProperties,
  fileRow: {
    display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '5px 6px',
    border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', borderRadius: 6,
  } as CSSProperties,
  fileIcon: { fontSize: 12 } as CSSProperties,
  fileName: { flex: 1, minWidth: 0, fontSize: 12, color: '#344054', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const } as CSSProperties,
  fileMeta: { fontSize: 10.5, color: '#98A2B3', flexShrink: 0 } as CSSProperties,
  fileLine: { display: 'flex', alignItems: 'center', gap: 4 } as CSSProperties,
  quoteBtn: {
    height: 22, padding: '0 8px', borderRadius: 6, border: '1px solid #E4E7EC',
    background: '#fff', color: '#0E8F84', fontSize: 11, cursor: 'pointer', flexShrink: 0,
  } as CSSProperties,
  drawer: {
    position: 'absolute', inset: 0, background: '#fff', display: 'flex',
    flexDirection: 'column', zIndex: 20,
  } as CSSProperties,
  drawerBar: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    padding: '8px 12px', borderBottom: '1px solid #E4E7EC', flexShrink: 0,
  } as CSSProperties,
  drawerTitle: {
    fontSize: 11.5, color: '#475467', overflow: 'hidden', textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const, minWidth: 0,
  } as CSSProperties,
  drawerBody: { flex: 1, minHeight: 0, overflow: 'auto', padding: '10px 12px 24px' } as CSSProperties,
  pathRow: {
    padding: '5px 12px', borderBottom: '1px solid #F2F4F7', background: '#FAFBFC', cursor: 'text',
    flexShrink: 0,
  } as CSSProperties,
  pathCode: {
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 11, color: '#475467',
    wordBreak: 'break-all' as const,
  } as CSSProperties,
  pre: {
    margin: 0, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 11.5,
    lineHeight: 1.6, whiteSpace: 'pre-wrap' as const, wordBreak: 'break-word' as const, color: '#344054',
  } as CSSProperties,
  previewImage: { maxWidth: '100%', borderRadius: 8, display: 'block' } as CSSProperties,
  drop: { border: '1px dashed #B9C6CE', borderRadius: 10, padding: '16px 14px', display: 'grid', gap: 4, justifyItems: 'center', cursor: 'pointer', background: '#FBFCFD' } as CSSProperties,
  dropTitle: { fontSize: 12.5, color: '#344054' } as CSSProperties,
  select: { height: 26, borderRadius: 6, border: '1px solid #E4E7EC', fontSize: 11.5, color: '#344054', background: '#fff', maxWidth: 180 } as CSSProperties,
  uploadResult: { border: '1px solid #EFF2F5', borderRadius: 8, background: '#FBFCFD', padding: '8px 10px', display: 'grid', gap: 4 } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  previewPages: { display: 'grid', gap: 10, justifyItems: 'center' } as CSSProperties,
  previewPage: { maxWidth: '100%', border: '1px solid #E4E7EC', borderRadius: 6, background: '#fff' } as CSSProperties,
  previewFrame: { width: '100%', height: '70vh', border: 'none', background: '#fff' } as CSSProperties,
} as const
