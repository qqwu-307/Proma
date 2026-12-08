/**
 * 邮箱客户端面板：连邮箱、看信、回信。
 *
 * 数据来自 kb-mcp 的 /api/v1/mail/*（IMAP 实时读取 + SMTP 发信），
 * 权限与授权码都在服务端：这里只拿员工 JWT，不保存任何邮箱密码。
 *
 * 结构：左「文件夹」/ 中「邮件列表」/ 右「正文 + 回复」，接近 Outlook。
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'
import { onNavigation } from '../lib/navigation'
import { saveBlob } from '../lib/save'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface Folder {
  readonly name: string
  readonly special?: string
  readonly total?: number
  readonly unread?: number
}

interface MailRow {
  readonly uid: number
  readonly subject?: string
  readonly from?: string
  readonly to?: string
  readonly date?: string
  readonly snippet?: string
  readonly seen?: boolean
  readonly flagged?: boolean
}

interface Attachment {
  readonly index: number
  readonly filename: string
  readonly contentType?: string
  readonly size?: number
}

interface MailDetail {
  readonly subject?: string
  readonly from?: string
  readonly to?: string
  readonly cc?: string
  readonly date?: string
  readonly messageId?: string
  readonly references?: string
  readonly text?: string
  readonly html?: string
  readonly attachments?: Attachment[]
}

interface Session {
  readonly connected?: boolean
  readonly email?: string
  readonly host?: string
  readonly lastError?: string
  readonly canConnect?: boolean
}

interface Composer {
  readonly mode: 'new' | 'reply' | 'replyAll' | 'forward'
  readonly to: string
  readonly cc: string
  readonly subject: string
  readonly body: string
  readonly inReplyTo: string
  readonly references: string
  readonly draftId: number
  readonly translation?: string
}

interface Signature {
  readonly id: number
  readonly name: string
  readonly content: string
  readonly is_default?: number
}

interface ScheduledRow {
  readonly id: number
  readonly to_addr?: string
  readonly subject?: string
  readonly send_at?: number
  readonly status?: string
  readonly error?: string
  readonly warned?: number
  readonly confirmed?: number
}

interface AiVariant {
  readonly style: string
  readonly subject: string
  readonly body: string
  readonly translation?: string
}

interface KbItem {
  readonly id: string
  readonly filename: string
  readonly scope: string
  readonly size: number
  readonly updatedAt?: string | number
  readonly score?: number
}

interface PreviewData {
  readonly kind?: string
  readonly filename?: string
  readonly text?: string
  readonly dataUrl?: string
  readonly images?: string[]
  readonly pages?: number
  readonly size?: number
  readonly truncated?: boolean
  readonly error?: string
}

interface DraftRow {
  readonly id: number
  readonly to_addr?: string
  readonly cc?: string
  readonly subject?: string
  readonly body?: string
  readonly attachments?: Array<{ filename: string; contentType: string; data: string }>
  readonly updated_at?: number
}

const FOLDERS_FALLBACK: Folder[] = [
  { name: 'Inbox', special: 'inbox' },
  { name: 'Sent', special: 'sent' },
  { name: 'Draft', special: 'drafts' },
  { name: 'Trash', special: 'trash' },
]

const FOLDER_LABEL: Record<string, string> = {
  inbox: '收件箱',
  sent: '已发送',
  drafts: '草稿',
  trash: '已删除',
  junk: '垃圾邮件',
  archive: '归档',
}

function folderLabel(f: Folder): string {
  const special = f.special ?? ''
  if (special !== '' && FOLDER_LABEL[special] !== undefined) return FOLDER_LABEL[special]
  return f.name
}

/** 列表时间：今天只显示时分，今年显示月日。 */
function shortTime(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return (iso || '').slice(0, 16)
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  if (sameDay) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 只取显示名，列表里比整串地址省地方。 */
function personName(addr?: string): string {
  const raw = (addr ?? '').trim()
  if (raw === '') return '(无发件人)'
  const m = /^"?(.*?)"?\s*<([^>]+)>$/.exec(raw)
  if (m && m[1]) return m[1]
  return raw.split('@')[0] ?? raw
}

function addrOnly(addr?: string): string {
  const raw = (addr ?? '').trim()
  const m = /<([^>]+)>/.exec(raw)
  return (m && m[1] ? m[1] : raw).trim()
}

function sizeText(n?: number): string {
  const v = n ?? 0
  if (v <= 0) return ''
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

/** 邮件 HTML 渲染：禁用脚本与外部资源，防止跟踪像素和 XSS。 */
function htmlDoc(html: string): string {
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:;"
  return `<!doctype html><html><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<base target="_blank"><style>body{margin:0;padding:4px 2px;font:13px/1.7 -apple-system,"Segoe UI",sans-serif;color:#344054;word-break:break-word}`
    + `img{max-width:100%;height:auto}table{max-width:100%}a{color:#0E8F84}</style></head><body>${html}</body></html>`
}

export function MailPane(): ReactNode {
  const [session, setSession] = useState<Session | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [folder, setFolder] = useState('Inbox')
  const [rows, setRows] = useState<MailRow[]>([])
  const [total, setTotal] = useState(0)
  const [listBusy, setListBusy] = useState(false)
  const [detail, setDetail] = useState<MailDetail | null>(null)
  const [current, setCurrent] = useState<number | null>(null)
  const [q, setQ] = useState('')
  const [note, setNote] = useState('')
  const [composer, setComposer] = useState<Composer | null>(null)
  const [sending, setSending] = useState(false)
  const [frameH, setFrameH] = useState(600)
  const [files, setFiles] = useState<Array<{ name: string; type: string; size: number; data: string }>>([])
  const [selected, setSelected] = useState<number[]>([])
  const [drafts, setDrafts] = useState<DraftRow[]>([])
  const [signatures, setSignatures] = useState<Signature[]>([])
  const [signatureId, setSignatureId] = useState(0)
  const [sigMgr, setSigMgr] = useState(false)
  const [sigForm, setSigForm] = useState({ id: 0, name: '', content: '', isDefault: false })
  const [scheduled, setScheduled] = useState<ScheduledRow[]>([])
  const [scheduleAt, setScheduleAt] = useState('')
  const [preview, setPreview] = useState<PreviewData | null>(null)
  const [conn, setConn] = useState({ email: '', secret: '' })
  const [connecting, setConnecting] = useState(false)
  const [previewAtt, setPreviewAtt] = useState<Attachment | null>(null)
  const [showSchedule, setShowSchedule] = useState(false)
  const [kbOpen, setKbOpen] = useState(false)
  const [kbLoading, setKbLoading] = useState(false)
  const [kbBusy, setKbBusy] = useState(false)
  const [kbItems, setKbItems] = useState<KbItem[]>([])
  const [kbQ, setKbQ] = useState('')
  const [kbSel, setKbSel] = useState<string[]>([])
  const [kbHint, setKbHint] = useState('')
  const [docOpen, setDocOpen] = useState(false)
  const [docTab, setDocTab] = useState<'kb' | 'gen'>('gen')
  const [docKind, setDocKind] = useState<'quote' | 'generic'>('quote')
  const [docFormat, setDocFormat] = useState<'docx' | 'pdf' | 'xlsx'>('pdf')
  const [docUseTpl, setDocUseTpl] = useState(false)
  const [docTpl, setDocTpl] = useState<{ filename: string; data: string } | null>(null)
  const [docBusy, setDocBusy] = useState(false)
  const [docFields, setDocFields] = useState({
    title: '报价单', customer: '', contact: '', date: '', validity: '30 天',
    currency: 'CNY', delivery: '', note: '', company: '',
  })
  const [docItems, setDocItems] = useState<Array<{ model: string; desc: string; qty: string; price: string }>>([
    { model: '', desc: '', qty: '', price: '' },
  ])
  const docFile = useRef<HTMLInputElement | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiVariants, setAiVariants] = useState<AiVariant[]>([])
  const [aiCtx, setAiCtx] = useState<{ customer?: string; matched?: boolean; matchBy?: string } | null>(null)
  const frame = useRef<HTMLIFrameElement | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)

  const token = (): string => readToken()
  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token()}` })

  const loadSession = useCallback((): void => {
    fetch(`${API}/mail/session`, { headers: auth() })
      .then(r => r.json())
      .then((d: Session) => setSession(d))
      .catch(() => setSession({ connected: false }))
  }, [])

  const loadFolders = useCallback((): void => {
    fetch(`${API}/mail/folders`, { headers: auth() })
      .then(r => r.json())
      .then((d: { folders?: Folder[] }) => {
        const list = Array.isArray(d.folders) ? d.folders : []
        setFolders(list.length > 0 ? list : FOLDERS_FALLBACK)
      })
      .catch(() => setFolders(FOLDERS_FALLBACK))
  }, [])

  const loadList = useCallback((name: string, term: string, append = false): void => {
    setListBusy(true)
    const params = new URLSearchParams({ folder: name, limit: '30' })
    if (term !== '') params.set('q', term)
    if (append) params.set('offset', String(rows.length))
    fetch(`${API}/mail/messages?${params.toString()}`, { headers: auth() })
      .then(r => r.json())
      .then((d: { items?: MailRow[]; total?: number; folder?: string; error?: string; hint?: string }) => {
        if (d.error !== undefined) {
          setNote(d.error + (d.hint ? `（${d.hint}）` : ''))
          setRows([])
          return
        }
        const items = Array.isArray(d.items) ? d.items : []
        setRows(prev => append ? [...prev, ...items] : items)
        setTotal(d.total ?? 0)
        if (!append && items.length > 0) {
          const first = items[0]
          if (first !== undefined) setCurrent(first.uid)
        }
        setNote('')
      })
      .catch(e => setNote(String(e)))
      .finally(() => setListBusy(false))
  }, [rows.length])

  const loadDrafts = useCallback((): void => {
    fetch(`${API}/mail/drafts`, { headers: auth() })
      .then(r => r.json())
      .then((d: { drafts?: DraftRow[] }) => setDrafts(Array.isArray(d.drafts) ? d.drafts : []))
      .catch(() => setDrafts([]))
  }, [])

  const loadSignatures = useCallback((): void => {
    fetch(`${API}/mail/signatures`, { headers: auth() })
      .then(r => r.json())
      .then((d: { signatures?: Signature[] }) => {
        const list = Array.isArray(d.signatures) ? d.signatures : []
        setSignatures(list)
        setSignatureId(prev => {
          if (prev !== 0 && list.some(x => x.id === prev)) return prev
          const def = list.find(x => (x.is_default ?? 0) === 1)
          return def?.id ?? 0
        })
      })
      .catch(() => setSignatures([]))
  }, [])

  const loadScheduled = useCallback((): void => {
    fetch(`${API}/mail/scheduled`, { headers: auth() })
      .then(r => r.json())
      .then((d: { items?: ScheduledRow[] }) => setScheduled(Array.isArray(d.items) ? d.items : []))
      .catch(() => setScheduled([]))
  }, [])

  useEffect(() => {
    loadSession()
  }, [loadSession])

  useEffect(() => {
    if (session?.connected === true) {
      loadFolders()
      loadList(folder, '')
      loadDrafts()
      loadSignatures()
      loadScheduled()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.connected, folder])

  useEffect(() => {
    if (session?.connected !== true) return
    return onNavigation('mail', req => {
      const f = 'Inbox'
      setFolder(f)
      setCurrent(req.uid)
      setComposer(null)
      setDetail(null)
      fetch(`${API}/mail/message?folder=${encodeURIComponent(f)}&uid=${req.uid}`, { headers: auth() })
        .then(r => r.json())
        .then((d: MailDetail & { error?: string }) => {
          if (d.error !== undefined) { setNote(d.error); return }
          setDetail(d)
          if (req.reply === true) {
            // 从统一待办跳进来：直接展开回复草稿
            const head = `\n\n------ 原邮件 ------\n发件人：${d.from ?? ''}\n时间：${d.date ?? ''}\n`
            const quoted = (d.text ?? '').trim().split('\n').map(x => `> ${x}`).join('\n')
            const subj = d.subject ?? ''
            setComposer({
              mode: 'reply',
              to: addrOnly(d.from),
              cc: '',
              subject: subj.startsWith('回复') || subj.startsWith('Re:') ? subj : `回复: ${subj}`,
              body: `\n\n${head}${quoted}`,
              inReplyTo: d.messageId ?? '',
              references: [d.references ?? '', d.messageId ?? ''].filter(x => x !== '').join(' '),
              draftId: 0,
            })
          }
        })
        .catch(() => undefined)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.connected])

  /** 打开一封邮件：取正文并把本地那条标成已读。 */
  const open = useCallback((row: MailRow): void => {
    setCurrent(row.uid)
    setComposer(null)
    setDetail(null)
    fetch(`${API}/mail/message?folder=${encodeURIComponent(folder)}&uid=${row.uid}`, { headers: auth() })
      .then(r => r.json())
      .then((d: MailDetail & { error?: string }) => {
        if (d.error !== undefined) { setNote(d.error); return }
        setDetail(d)
        setRows(prev => prev.map(x => x.uid === row.uid ? { ...x, seen: true } : x))
      })
      .catch(e => setNote(String(e)))
  }, [folder])

  const refresh = (): void => {
    setNote('')
    loadSession()
    loadFolders()
    loadList(folder, q.trim())
  }

  const blobToBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const res = String(reader.result ?? '')
      resolve(res.includes(',') ? res.split(',')[1] ?? '' : '')
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

  const startReply = async (mode: 'reply' | 'replyAll' | 'forward'): Promise<void> => {
    if (detail === null) return
    const from = addrOnly(detail.from)
    const to = addrOnly(detail.to)
    const cc = (detail.cc ?? '').split(',').map(x => addrOnly(x)).filter(x => x !== '').join(', ')
    const quoted = (detail.text ?? '').trim().split('\n').map(x => `> ${x}`).join('\n')
    const head = `\n\n------ 原邮件 ------\n发件人：${detail.from ?? ''}\n时间：${detail.date ?? ''}\n`
    const subject = detail.subject ?? ''
    if (mode === 'forward') {
      setFiles([])
      setComposer({
        mode, to: '', cc: '',
        subject: subject.startsWith('转发') ? subject : `转发: ${subject}`,
        body: `\n\n${head}${quoted}`,
        inReplyTo: '', references: '', draftId: 0,
      })
      const atts = detail.attachments ?? []
      if (atts.length === 0 || current === null) return
      setNote('正在带上原附件…')
      const picked: Array<{ name: string; type: string; size: number; data: string }> = []
      let total = 0
      for (const a of atts) {
        if (total + (a.size ?? 0) > 20 * 1024 * 1024) {
          setNote('原附件超过 20MB，只带了前面几个')
          break
        }
        try {
          const r = await fetch(
            `${API}/mail/attachment?folder=${encodeURIComponent(folder)}&uid=${current}&index=${a.index}`,
            { headers: auth() })
          if (!r.ok) continue
          const blob = await r.blob()
          const data = await blobToBase64(blob)
          picked.push({ name: a.filename, type: a.contentType || blob.type || 'application/octet-stream', size: blob.size, data })
          total += blob.size
        } catch { /* 单个附件失败不影响其它 */ }
      }
      setFiles(picked)
      if (picked.length > 0) setNote(`已带上 ${picked.length} 个原附件`)
      else setNote('原附件读取失败，可手动添加')
      window.setTimeout(() => setNote(''), 3000)
      return
    }
    setFiles([])
    setComposer({
      mode,
      to: mode === 'replyAll' ? [from, to].filter(x => x !== '').join(', ') : from,
      cc: mode === 'replyAll' ? cc : '',
      subject: subject.startsWith('回复') || subject.startsWith('Re:') ? subject : `回复: ${subject}`,
      body: `\n\n${head}${quoted}`,
      inReplyTo: detail.messageId ?? '',
      references: [detail.references ?? '', detail.messageId ?? ''].filter(x => x !== '').join(' '),
      draftId: 0,
    })
  }

  /** 读本地文件为 base64，总大小 20MB 上限。 */
  const addFiles = async (list: FileList | null): Promise<void> => {
    if (list === null || list.length === 0) return
    const picked: Array<{ name: string; type: string; size: number; data: string }> = []
    let total = files.reduce((sum, f) => sum + f.size, 0)
    for (const f of Array.from(list)) {
      if (total + f.size > 20 * 1024 * 1024) {
        setNote('附件合计不能超过 20MB')
        break
      }
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const res = String(reader.result ?? '')
          resolve(res.includes(',') ? res.split(',')[1] ?? '' : '')
        }
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(f)
      })
      picked.push({ name: f.name, type: f.type || 'application/octet-stream', size: f.size, data })
      total += f.size
    }
    setFiles(prev => [...prev, ...picked])
  }

  const currentRow = rows.find(r => r.uid === current)
  const flagged = currentRow?.flagged === true

  const toggleFlag = async (): Promise<void> => {
    if (current === null) return
    const next = !flagged
    try {
      const r = await fetch(`${API}/mail/flag`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, uid: current, flagged: next }),
      })
      if (!r.ok) { setNote('标记失败'); return }
      setRows(prev => prev.map(x => x.uid === current ? { ...x, flagged: next } : x))
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const markUnread = async (): Promise<void> => {
    if (current === null) return
    try {
      const r = await fetch(`${API}/mail/flag`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, uid: current, seen: false }),
      })
      if (!r.ok) { setNote('标记失败'); return }
      setRows(prev => prev.map(x => x.uid === current ? { ...x, seen: false } : x))
      setNote('已标为未读')
      window.setTimeout(() => setNote(''), 2000)
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const removeMail = async (): Promise<void> => {
    if (current === null) return
    if (!window.confirm('把这封邮件移到「已删除」？')) return
    try {
      const r = await fetch(`${API}/mail/move`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, uid: current, to: 'Trash' }),
      })
      const d = await r.json() as { ok?: boolean; error?: string }
      if (!r.ok || d.ok !== true) { setNote(d.error ?? '删除失败'); return }
      setRows(prev => prev.filter(x => x.uid !== current))
      setDetail(null)
      setCurrent(null)
      setTotal(t => Math.max(0, t - 1))
      loadFolders()
      setNote('已移到已删除')
      window.setTimeout(() => setNote(''), 2000)
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  /** 正文里的链接：拦截点击，用系统浏览器打开；mailto 直接开写邮件。 */
  const bindFrameLinks = (doc: Document): void => {
    const body = doc.body
    if (body === null || body.dataset.glpolyBound === '1') return
    body.dataset.glpolyBound = '1'
    body.addEventListener('click', ev => {
      const target = ev.target as HTMLElement | null
      const a = target?.closest('a')
      if (a === null || a === undefined) return
      ev.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (/^https?:/i.test(href)) {
        window.open(href, '_blank', 'noopener,noreferrer')
      } else if (/^mailto:/i.test(href)) {
        const addr = decodeURIComponent(href.slice(7).split('?')[0] ?? '')
        setComposer({ mode: 'new', to: addr, cc: '', subject: '', body: '', inReplyTo: '', references: '', draftId: 0 })
        setFiles([])
      }
    })
  }

  const persistDraft = async (c: Composer, quiet: boolean): Promise<number> => {
    try {
      const response = await fetch(`${API}/mail/drafts/save`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: c.draftId,
          to: c.to, cc: c.cc, subject: c.subject, body: c.body,
          attachments: files.map(f => ({ filename: f.name, contentType: f.type, data: f.data })),
        }),
      })
      const data = await response.json() as { ok?: boolean; id?: number; error?: string }
      if (!response.ok || data.ok !== true) {
        if (!quiet) setNote(data.error ?? '草稿保存失败')
        return 0
      }
      const newId = data.id ?? 0
      setComposer(prev => prev !== null && prev.draftId === c.draftId ? { ...prev, draftId: newId } : prev)
      loadDrafts()
      if (!quiet) {
        setNote('已存草稿')
        window.setTimeout(() => setNote(''), 2000)
      }
      return newId
    } catch (e) {
      if (!quiet) setNote(e instanceof Error ? e.message : String(e))
      return 0
    }
  }

  /** 关掉编辑器：有内容就先落草稿，避免误关丢字。 */
  const closeComposer = async (): Promise<void> => {
    if (composer === null) return
    const hasContent = composer.to.trim() !== '' || composer.subject.trim() !== '' || composer.body.trim() !== ''
    if (hasContent) await persistDraft(composer, true)
    setComposer(null)
    setFiles([])
  }

  const openDraft = (d: DraftRow): void => {
    setComposer({
      mode: 'new', to: d.to_addr ?? '', cc: d.cc ?? '', subject: d.subject ?? '',
      body: d.body ?? '', inReplyTo: '', references: '', draftId: d.id,
    })
    setFiles((d.attachments ?? []).map(a => ({
      name: a.filename,
      type: a.contentType || 'application/octet-stream',
      size: Math.round((a.data.length * 3) / 4),
      data: a.data,
    })))
    setDetail(null)
    setCurrent(null)
  }

  const deleteDraft = async (id: number): Promise<void> => {
    if (!window.confirm('删除这份草稿？')) return
    try {
      await fetch(`${API}/mail/drafts/delete`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      loadDrafts()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const allSelected = rows.length > 0 && rows.every(r => selected.includes(r.uid))
  const toggleSelect = (msgUid: number): void => {
    setSelected(prev => prev.includes(msgUid) ? prev.filter(x => x !== msgUid) : [...prev, msgUid])
  }
  const toggleAll = (): void => setSelected(allSelected ? [] : rows.map(r => r.uid))

  const batchDelete = async (): Promise<void> => {
    if (selected.length === 0) return
    if (!window.confirm(`把选中的 ${selected.length} 封邮件移到「已删除」？`)) return
    try {
      const response = await fetch(`${API}/mail/batch`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', folder, uids: selected, to: 'Trash' }),
      })
      const data = await response.json() as { ok?: boolean; n?: number; error?: string }
      if (!response.ok || data.ok !== true) { setNote(data.error ?? '批量删除失败'); return }
      setRows(prev => prev.filter(r => !selected.includes(r.uid)))
      setTotal(t => Math.max(0, t - selected.length))
      setSelected([])
      loadFolders()
      setNote(`已删除 ${data.n ?? selected.length} 封`)
      window.setTimeout(() => setNote(''), 2000)
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const batchRead = async (): Promise<void> => {
    if (selected.length === 0) return
    try {
      const response = await fetch(`${API}/mail/batch`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'flag', folder, uids: selected, seen: true }),
      })
      const data = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || data.ok !== true) { setNote(data.error ?? '批量标记失败'); return }
      setRows(prev => prev.map(r => selected.includes(r.uid) ? { ...r, seen: true } : r))
      setSelected([])
      loadFolders()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  // 定时任务：每 30 秒刷新一次，进入「发送前 1 分钟」时界面出现红色提示
  useEffect(() => {
    if (session?.connected !== true) return
    const timer = window.setInterval(() => { loadScheduled() }, 30000)
    return () => window.clearInterval(timer)
  }, [session?.connected, loadScheduled])

  // 编辑器闲置 30 秒自动落一次草稿
  useEffect(() => {
    if (composer === null) return
    const timer = window.setTimeout(() => {
      const hasContent = composer.to.trim() !== '' || composer.subject.trim() !== '' || composer.body.trim() !== ''
      if (hasContent) void persistDraft(composer, true)
    }, 30000)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composer])

  const signatureText = (): string => {
    const sig = signatures.find(x => x.id === signatureId)
    return sig === undefined ? '' : `\n\n--\n${sig.content}`
  }

  const saveSignature = async (): Promise<void> => {
    if (sigForm.content.trim() === '') { setNote('签名内容不能为空'); return }
    try {
      const response = await fetch(`${API}/mail/signatures/save`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify(sigForm),
      })
      const data = await response.json() as { ok?: boolean; id?: number; error?: string }
      if (!response.ok || data.ok !== true) { setNote(data.error ?? '签名保存失败'); return }
      if (sigForm.isDefault && data.id !== undefined) setSignatureId(data.id)
      setSigForm({ id: 0, name: '', content: '', isDefault: false })
      setSigMgr(false)
      loadSignatures()
      setNote('签名已保存')
      window.setTimeout(() => setNote(''), 2000)
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const deleteSignature = async (id: number): Promise<void> => {
    if (!window.confirm('删除这个签名？')) return
    try {
      await fetch(`${API}/mail/signatures/delete`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      if (signatureId === id) setSignatureId(0)
      loadSignatures()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const sendLater = async (): Promise<void> => {
    if (composer === null) return
    if (composer.to.trim() === '') { setNote('收件人不能为空'); return }
    const ts = scheduleAt === '' ? 0 : Math.floor(new Date(scheduleAt).getTime() / 1000)
    if (!ts || Number.isNaN(ts)) { setNote('请先选择发送时间'); return }
    if (ts * 1000 < Date.now() + 60000) { setNote('定时时间至少要在 1 分钟后'); return }
    setSending(true)
    try {
      const response = await fetch(`${API}/mail/schedule`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: composer.to.trim(),
          cc: composer.cc.trim(),
          subject: composer.subject.trim(),
          body: composer.body + signatureText(),
          sendAt: ts,
          attachments: files.map(f => ({ filename: f.name, contentType: f.type, data: f.data })),
        }),
      })
      const data = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || data.ok !== true) { setNote(data.error ?? '定时失败'); return }
      setComposer(null)
      setFiles([])
      setScheduleAt('')
      loadScheduled()
      setNote(`已安排在 ${new Date(ts * 1000).toLocaleString()} 发送`)
      window.setTimeout(() => setNote(''), 3000)
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  const confirmScheduled = async (id: number): Promise<void> => {
    try {
      await fetch(`${API}/mail/scheduled/confirm`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      loadScheduled()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const cancelScheduled = async (id: number): Promise<void> => {
    if (!window.confirm('取消这封定时邮件？')) return
    try {
      await fetch(`${API}/mail/scheduled/cancel`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      loadScheduled()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const SCOPE_LABEL: Record<string, string> = {
    spec: '规格书/TDS', tds: '规格书/TDS', oqc: '检测报告', coa: 'COA',
    lab: '实验室', iqc: '来料检验', ipqc: '制程检验', third: '第三方认证',
    contract: '合同', so: '订单', rfq: '报价', std: '标准', system: '体系文件',
  }

  const searchKb = async (q: string): Promise<void> => {
    setKbLoading(true)
    setKbHint('')
    try {
      const response = await fetch(`${API}/mail/kb-search`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, uid: current ?? 0, q }),
      })
      const data = await response.json() as { items?: KbItem[]; hint?: string; error?: string }
      if (!response.ok) { setKbHint(data.error ?? '检索失败'); setKbItems([]); return }
      setKbItems(Array.isArray(data.items) ? data.items : [])
      setKbHint(data.hint ?? '')
    } catch (e) {
      setKbHint(e instanceof Error ? e.message : String(e))
    } finally {
      setKbLoading(false)
    }
  }

  const openKb = (): void => {
    setKbOpen(true)
    setKbSel([])
    const q = composer?.subject ?? detail?.subject ?? ''
    setKbQ(q)
    void searchKb(q)
  }

  const addKbSelected = async (): Promise<void> => {
    if (kbSel.length === 0) return
    setKbBusy(true)
    try {
      let total = files.reduce((sum, f) => sum + f.size, 0)
      const picked = [...files]
      for (const id of kbSel) {
        const item = kbItems.find(x => x.id === id)
        if (item === undefined) continue
        if (total + (item.size ?? 0) > 20 * 1024 * 1024) { setNote('附件合计不能超过 20MB'); break }
        const response = await fetch(`${API}/mail/kb-file?doc_id=${encodeURIComponent(id)}`, { headers: auth() })
        if (!response.ok) continue
        const blob = await response.blob()
        const data = await blobToBase64(blob)
        picked.push({
          name: item.filename,
          type: blob.type || 'application/octet-stream',
          size: blob.size,
          data,
        })
        total += blob.size
      }
      setFiles(picked)
      setKbOpen(false)
      setNote(`已从知识库添加 ${kbSel.length} 个附件`)
      window.setTimeout(() => setNote(''), 2500)
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setKbBusy(false)
    }
  }

  const openDoc = (): void => {
    setDocOpen(true)
    setDocTab('gen')
    setDocTpl(null)
    setDocUseTpl(false)
    const subject = composer?.subject ?? ''
    const m = /(XK[-\s]?[A-Z]{0,3}\d{1,4}[A-Z0-9]{0,3})/i.exec(subject)
    const cust = aiCtx?.customer ?? ''
    setDocFields(prev => ({
      ...prev,
      title: '报价单',
      customer: cust || prev.customer,
      note: '',
      date: new Date().toISOString().slice(0, 10),
    }))
    setDocItems([{ model: (m && m[1]) ? m[1].toUpperCase().replace(/\s/g, '') : '', desc: '', qty: '', price: '' }])
  }

  const pickDocTpl = (list: FileList | null): void => {
    const f = list?.[0]
    if (!f) return
    if (!/\.(docx|xlsx)$/i.test(f.name)) { setNote('模板只支持 .docx 或 .xlsx'); return }
    const reader = new FileReader()
    reader.onload = () => {
      const res = String(reader.result ?? '')
      const data = res.includes(',') ? res.split(',')[1] ?? '' : ''
      setDocTpl({ filename: f.name, data })
      setDocUseTpl(true)
    }
    reader.readAsDataURL(f)
  }

  const generateDoc = async (): Promise<void> => {
    setDocBusy(true)
    try {
      const payload = {
        kind: docKind,
        format: docFormat,
        fields: {
          ...docFields,
          title: docKind === 'quote' ? (docFields.title || '报价单') : (docFields.title || '文档'),
          items: docItems
            .filter(it => it.model.trim() !== '' || it.desc.trim() !== '' || it.qty !== '' || it.price !== '')
            .map(it => ({ model: it.model.trim(), desc: it.desc.trim(), qty: it.qty, price: it.price })),
        },
        template: docUseTpl && docTpl !== null ? docTpl : null,
      }
      const response = await fetch(`${API}/mail/doc-generate`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json() as {
        ok?: boolean; filename?: string; contentType?: string; size?: number; data?: string; error?: string
      }
      if (!response.ok || data.ok !== true || data.data === undefined) {
        setNote(data.error ?? '生成失败')
        return
      }
      setFiles(prev => [...prev, {
        name: data.filename ?? '文档', type: data.contentType ?? 'application/octet-stream',
        size: data.size ?? 0, data: data.data ?? '',
      }])
      setDocOpen(false)
      setNote(`已生成「${data.filename ?? ''}」并加入附件`)
      window.setTimeout(() => setNote(''), 2600)
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setDocBusy(false)
    }
  }

  const openPreview = async (att: Attachment): Promise<void> => {
    if (current === null) return
    setPreviewAtt(att)
    setPreview({ kind: 'loading', filename: att.filename })
    try {
      const response = await fetch(
        `${API}/mail/attachment/preview?folder=${encodeURIComponent(folder)}&uid=${current}&index=${att.index}`,
        { headers: auth() })
      const data = await response.json() as PreviewData
      setPreview({ ...data, filename: data.filename ?? att.filename })
    } catch (e) {
      setPreview({ kind: 'unsupported', filename: att.filename, text: e instanceof Error ? e.message : String(e) })
    }
  }

  const genReply = async (): Promise<void> => {
    if (current === null) return
    setAiOpen(true)
    setAiLoading(true)
    setAiError('')
    setAiVariants([])
    setAiCtx(null)
    try {
      const response = await fetch(`${API}/mail/ai-reply`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, uid: current }),
      })
      const data = await response.json() as {
        variants?: AiVariant[]; context?: { customer?: string; matched?: boolean }; error?: string
      }
      if (!response.ok) { setAiError(data.error ?? '生成失败'); return }
      const list = Array.isArray(data.variants) ? data.variants : []
      setAiVariants(list)
      setAiCtx(data.context ?? null)
      if (list.length === 0) setAiError('没有生成出可用话术，请稍后重试')
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e))
    } finally {
      setAiLoading(false)
    }
  }

  const useVariant = (v: AiVariant): void => {
    if (detail === null) return
    setFiles([])
    setComposer({
      mode: 'reply',
      to: addrOnly(detail.from),
      cc: '',
      subject: v.subject || (detail.subject ? `回复: ${detail.subject}` : ''),
      body: v.body,
      ...(v.translation ? { translation: v.translation } : {}),
      inReplyTo: detail.messageId ?? '',
      references: [detail.references ?? '', detail.messageId ?? ''].filter(x => x !== '').join(' '),
      draftId: 0,
    })
    setAiOpen(false)
  }

  const send = async (): Promise<void> => {
    if (composer === null) return
    if (composer.to.trim() === '') { setNote('收件人不能为空'); return }
    setSending(true)
    try {
      const response = await fetch(`${API}/mail/send`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: composer.to.trim(),
          cc: composer.cc.trim(),
          subject: composer.subject.trim(),
          body: composer.body + signatureText(),
          inReplyTo: composer.inReplyTo,
          references: composer.references,
          draftId: composer.draftId,
          attachments: files.map(f => ({ filename: f.name, contentType: f.type, data: f.data })),
        }),
      })
      const data = await response.json() as { ok?: boolean; error?: string; hint?: string }
      if (!response.ok || data.ok !== true) {
        setNote((data.error ?? '发送失败') + (data.hint ? `（${data.hint}）` : ''))
        return
      }
      setComposer(null)
      setFiles([])
      loadDrafts()
      setNote('已发送')
      loadList(folder, q.trim())
      loadFolders()
      window.setTimeout(() => setNote(''), 2500)
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  const download = async (att: Attachment): Promise<void> => {
    if (current === null) return
    try {
      const response = await fetch(
        `${API}/mail/attachment?folder=${encodeURIComponent(folder)}&uid=${current}&index=${att.index}`,
        { headers: auth() },
      )
      if (!response.ok) { setNote('附件下载失败'); return }
      const blob = await response.blob()
      if (!await saveBlob(blob, att.filename)) setNote('已取消保存')
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    }
  }

  /** 一次性绑定：授权码只在提交这一刻存在，成功后立即从页面清空。 */
  const connect = async (): Promise<void> => {
    setConnecting(true)
    setNote('')
    try {
      const response = await fetch(`${API}/mail/connect`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: conn.email.trim(), secret: conn.secret }),
      })
      const data = await response.json() as { ok?: boolean; error?: string; hint?: string }
      if (!response.ok || data.ok !== true) {
        setNote((data.error ?? '连接失败') + (data.hint ? `（${data.hint}）` : ''))
        return
      }
      setConn({ email: '', secret: '' })
      setNote('已连接')
      loadSession()
      loadFolders()
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e))
    } finally {
      setConnecting(false)
    }
  }

  // ---------------------------------------------------------------- 未连接
  if (session !== null && session.connected !== true) {
    return (
      <div style={S.root}>
        <div style={S.bar}>
          <b style={S.title}>邮箱</b>
          <span style={S.statusOff}>● 未连接</span>
        </div>
        <div style={S.connectWrap}>
          <div style={S.card}>
            <b style={S.cardTitle}>尚未开通邮箱</b>
            <div style={S.cardText}>
              这个账号还没有绑定公司邮箱。绑定由管理员在服务器完成，客户端不保存、也不显示授权码，
              这里只显示邮箱地址与连接状态。
            </div>
            {session?.canConnect === true ? (
              <>
                <div style={S.cardText}>
                  负责人可在这里输入一次授权码完成绑定；授权码只用于本次连接，
                  不会保存在本机，绑定后任何地方都看不到、也查不回来。
                </div>
                <div style={S.formGrid}>
                  <label style={S.field}>
                    <span style={S.label}>邮箱地址</span>
                    <input style={S.input} value={conn.email} placeholder="name@glpoly.com" autoComplete="off"
                      onChange={e => setConn({ ...conn, email: e.target.value })} />
                  </label>
                  <label style={S.field}>
                    <span style={S.label}>授权码（管理员现场输入）</span>
                    <input style={S.input} type="password" value={conn.secret} autoComplete="new-password"
                      placeholder="不是登录密码，输入后即清空"
                      onChange={e => setConn({ ...conn, secret: e.target.value })} />
                  </label>
                  <div style={S.formRow}>
                    <button type="button" style={S.primary} disabled={connecting} onClick={() => { void connect() }}>
                      {connecting ? '验证中…' : '连接'}
                    </button>
                    <span style={S.meta}>IMAP + SMTP 各验证一次</span>
                  </div>
                </div>
              </>
            ) : (
              <div style={S.cardText}>需要开通请联系管理员，由管理员现场输入授权码。</div>
            )}
            {session?.lastError ? <div style={S.cardText}>最近一次错误：{session.lastError}</div> : null}
            {note === '' ? null : <div style={S.note}>{note}</div>}
          </div>
        </div>
      </div>
    )
  }

  // ---------------------------------------------------------------- 主界面
  return (
    <div style={S.root}>
      <div style={S.bar}>
        <b style={S.title}>邮箱</b>
        <span style={S.statusOn}>● 已连接</span>
        <span style={S.meta}>{session?.email ?? ''}</span>
        <span style={S.spacer} />
        <input style={S.search} value={q} placeholder="搜主题 / 发件人（当前文件夹）"
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') loadList(folder, q.trim()) }} />
        <button type="button" style={S.ghost} onClick={refresh}>刷新</button>
        <button type="button" style={S.primary} onClick={() => {
          setFiles([])
          setComposer({ mode: 'new', to: '', cc: '', subject: '', body: '', inReplyTo: '', references: '', draftId: 0 })
        }}>写邮件</button>
      </div>
      <div style={S.body}>
        <div style={S.folders}>
          {folders.map(f => (
            <button key={f.name} type="button"
              style={folder === f.name ? S.folderOn : S.folder}
              onClick={() => { setFolder(f.name); setDetail(null); setCurrent(null); setQ('') }}>
              <span>{folderLabel(f)}</span>
              {(f.unread ?? 0) > 0 ? <span style={S.badge}>{f.unread}</span> : null}
            </button>
          ))}
        </div>

        <div style={S.list}>
          <div style={S.listHead}>
            <span>{listBusy ? '加载中…' : `${total} 封`}</span>
            {note === '' ? null : <span style={S.listNote}>{note}</span>}
          </div>
          {drafts.length > 0 && /draft|草稿/i.test(folder) ? (
            <div style={S.draftBox}>
              <div style={S.draftHead}>本地草稿 {drafts.length}</div>
              {drafts.map(d => (
                <div key={d.id} style={S.draftRow} onClick={() => openDraft(d)}>
                  <div style={S.rowTop}>
                    <span style={S.from}>{d.to_addr || '(无收件人)'}</span>
                    <span style={S.date}>{d.updated_at ? shortTime(new Date(d.updated_at * 1000).toISOString()) : ''}</span>
                  </div>
                  <div style={S.subject}>{d.subject || '(无主题)'}</div>
                  <button type="button" style={S.draftDel} title="删除草稿"
                    onClick={e => { e.stopPropagation(); void deleteDraft(d.id) }}>删除</button>
                </div>
              ))}
            </div>
          ) : null}
          {scheduled.length > 0 && /sent|已发送/i.test(folder) ? (
            <div style={S.draftBox}>
              <div style={S.draftHead}>定时发送 {scheduled.length}</div>
              {scheduled.map(x => (
                <div key={x.id} style={S.draftRow}>
                  <div style={S.rowTop}>
                    <span style={S.from}>{x.to_addr || '(无收件人)'}</span>
                    <span style={S.date}>{x.send_at ? new Date(x.send_at * 1000).toLocaleString() : ''}</span>
                  </div>
                  <div style={S.subject}>
                    {x.subject || '(无主题)'}
                    {x.status === 'failed' ? ` · 失败：${x.error ?? ''}` : ''}
                  </div>
                  {x.status === 'pending' && x.warned === 1 && x.confirmed !== 1 ? (
                    <div style={S.schedWarn}>⚠ 即将发送（1 分钟内）</div>
                  ) : null}
                  {x.status === 'pending' ? (
                    <div style={S.schedActions}>
                      {x.warned === 1 && x.confirmed !== 1 ? (
                        <button type="button" style={S.ghostSm} onClick={() => { void confirmScheduled(x.id) }}>知道了</button>
                      ) : null}
                      <button type="button" style={S.draftDelInline} onClick={() => { void cancelScheduled(x.id) }}>取消</button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {rows.length > 0 ? (
            <div style={S.selectBar}>
              <label style={S.selectAll}>
                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                全选
              </label>
              {selected.length > 0 ? (
                <>
                  <span style={S.selectCount}>已选 {selected.length}</span>
                  <button type="button" style={S.ghostSm} onClick={() => { void batchRead() }}>标为已读</button>
                  <button type="button" style={S.dangerSm} onClick={() => { void batchDelete() }}>删除</button>
                </>
              ) : null}
            </div>
          ) : null}
          <div style={S.listBody}>
            {rows.length === 0 && !listBusy ? <div style={S.empty}>这个文件夹没有邮件</div> : null}
            {rows.map(r => (
              <div key={r.uid}
                style={current === r.uid ? S.rowOn : (selected.includes(r.uid) ? S.rowSel : S.row)}
                onClick={() => open(r)}
                role="button"
                tabIndex={0}
                onKeyDown={e => { if (e.key === 'Enter') open(r) }}>
                <div style={S.rowTop}>
                  <input type="checkbox" checked={selected.includes(r.uid)}
                    onClick={e => e.stopPropagation()}
                    onChange={() => toggleSelect(r.uid)} />
                  {r.seen === true ? null : <span style={S.dot} />}
                  <span style={S.from}>{personName(r.from)}</span>
                  <span style={S.date}>{shortTime(r.date)}</span>
                </div>
                <div style={S.subject}>{r.subject || '(无主题)'}</div>
                {r.snippet ? <div style={S.snippet}>{r.snippet}</div> : null}
              </div>
            ))}
            {rows.length > 0 && rows.length < total ? (
              <button type="button" style={S.more} disabled={listBusy}
                onClick={() => loadList(folder, q.trim(), true)}>加载更多</button>
            ) : null}
          </div>
        </div>

        <div style={S.reader}>
          {composer !== null ? (
            <div style={S.compose}>
              <div style={S.composeHead}>
                <b style={S.composeTitle}>
                  {composer.mode === 'new' ? '写邮件' : composer.mode === 'forward' ? '转发' : '回复'}
                </b>
                <span style={S.spacer} />
                <button type="button" style={S.ghost} onClick={() => { void persistDraft(composer, false) }}>存草稿</button>
                <button type="button" style={S.ghost} onClick={() => setShowSchedule(v => !v)}>定时</button>
                <button type="button" style={S.ghost} onClick={() => { void closeComposer() }}>取消</button>
                <button type="button" style={S.primary} disabled={sending} onClick={() => { void send() }}>
                  {sending ? '发送中…' : '发送'}
                </button>
              </div>
              <label style={S.composeField}>
                <span style={S.label}>收件人</span>
                <input style={S.composeInput} value={composer.to}
                  onChange={e => setComposer({ ...composer, to: e.target.value })} />
              </label>
              <label style={S.composeField}>
                <span style={S.label}>抄送</span>
                <input style={S.composeInput} value={composer.cc} placeholder="多人用逗号分隔"
                  onChange={e => setComposer({ ...composer, cc: e.target.value })} />
              </label>
              <label style={S.composeField}>
                <span style={S.label}>主题</span>
                <input style={S.composeInput} value={composer.subject}
                  onChange={e => setComposer({ ...composer, subject: e.target.value })} />
              </label>
              {showSchedule ? (
                <div style={S.schedRow}>
                  <span style={S.label}>发送时间</span>
                  <input type="datetime-local" style={S.schedInput} value={scheduleAt}
                    onChange={e => setScheduleAt(e.target.value)} />
                  <button type="button" style={S.primary} disabled={sending} onClick={() => { void sendLater() }}>确认定时</button>
                  <button type="button" style={S.ghost} onClick={() => { setShowSchedule(false); setScheduleAt('') }}>关闭</button>
                </div>
              ) : null}
              {sigMgr ? (
                <div style={S.sigPanel}>
                  <div style={S.sigTitle}>签名管理</div>
                  {signatures.map(sg => (
                    <div key={sg.id} style={S.sigLine}>
                      <span>{sg.name}{(sg.is_default ?? 0) === 1 ? '（默认）' : ''}</span>
                      <button type="button" style={S.chipX}
                        onClick={() => setSigForm({ id: sg.id, name: sg.name, content: sg.content, isDefault: (sg.is_default ?? 0) === 1 })}>编辑</button>
                      <button type="button" style={S.chipX}
                        onClick={() => { void deleteSignature(sg.id) }}>删除</button>
                    </div>
                  ))}
                  <input style={S.composeInput} placeholder="签名名称" value={sigForm.name}
                    onChange={e => setSigForm({ ...sigForm, name: e.target.value })} />
                  <textarea style={S.sigArea} placeholder="签名内容（会追加在正文末尾）" value={sigForm.content}
                    onChange={e => setSigForm({ ...sigForm, content: e.target.value })} />
                  <div style={S.sigActions}>
                    <label style={S.selectAll}>
                      <input type="checkbox" checked={sigForm.isDefault}
                        onChange={e => setSigForm({ ...sigForm, isDefault: e.target.checked })} />
                      设为默认
                    </label>
                    <button type="button" style={S.primary} onClick={() => { void saveSignature() }}>保存签名</button>
                    <button type="button" style={S.ghost} onClick={() => setSigMgr(false)}>关闭</button>
                  </div>
                </div>
              ) : null}
              <div style={S.attachRow}>
                <input ref={fileInput} type="file" multiple style={{ display: 'none' }}
                  onChange={e => { void addFiles(e.target.files); e.target.value = '' }} />
                <button type="button" style={S.ghost} onClick={() => fileInput.current?.click()}>添加附件</button>
                <button type="button" style={S.ghost} onClick={openKb}>知识库</button>
                <button type="button" style={S.ghost} onClick={openDoc}>生成文档</button>
                {files.map((f, i) => (
                  <span key={`${f.name}-${i}`} style={S.fileChip}>
                    {f.name} <span style={S.attachSize}>{sizeText(f.size)}</span>
                    <button type="button" style={S.chipX}
                      onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))}>×</button>
                  </span>
                ))}
                <span style={S.sigDivider} />
                <span style={S.label}>签名</span>
                <select style={S.sigSelect} value={String(signatureId)}
                  onChange={e => setSignatureId(Number(e.target.value) || 0)}>
                  <option value="0">无签名</option>
                  {signatures.map(sg => <option key={sg.id} value={String(sg.id)}>{sg.name}</option>)}
                </select>
                <button type="button" style={S.ghostSm}
                  onClick={() => { setSigMgr(v => !v); setSigForm({ id: 0, name: '', content: '', isDefault: false }) }}>管理签名</button>
              </div>
              <textarea style={S.composeBody} value={composer.body}
                onChange={e => setComposer({ ...composer, body: e.target.value })} />
              {composer.translation ? (
                <div style={S.zhBox}>
                  <span style={S.zhLabel}>中文对照（仅供核对，不会随邮件发出）</span>
                  <pre style={S.zhText}>{composer.translation}</pre>
                </div>
              ) : null}
              {note === '' ? null : <div style={S.note}>{note}</div>}
            </div>
          ) : detail === null ? (
            <div style={S.emptyReader}>选一封邮件查看正文</div>
          ) : (
            <>
              <div style={S.readHead}>
                <div style={S.readTitle}>{detail.subject || '(无主题)'}</div>
                <div style={S.readMeta}>
                  <span>{detail.from}</span>
                  <span style={S.metaGap}>{shortTime(detail.date)}</span>
                </div>
                <div style={S.readMeta}>
                  <span>收件人：{detail.to}</span>
                  {detail.cc ? <span style={S.metaGap}>抄送：{detail.cc}</span> : null}
                </div>
                <div style={S.actions}>
                  <button type="button" style={S.primary} onClick={() => { void genReply() }}>AI 回复</button>
                  <button type="button" style={S.ghost} onClick={() => { void startReply('reply') }}>回复</button>
                  <button type="button" style={S.ghost} onClick={() => { void startReply('replyAll') }}>全部回复</button>
                  <button type="button" style={S.ghost} onClick={() => { void startReply('forward') }}>转发</button>
                  <span style={S.actionGap} />
                  <button type="button" style={S.ghost} onClick={() => { void toggleFlag() }}>
                    {flagged ? '★ 已星标' : '☆ 星标'}
                  </button>
                  <button type="button" style={S.ghost} onClick={() => { void markUnread() }}>标为未读</button>
                  {folder.toLowerCase().includes('trash') || folder === '已删除'
                    ? null
                    : <button type="button" style={S.danger} onClick={() => { void removeMail() }}>删除</button>}
                </div>
                {(detail.attachments ?? []).length > 0 ? (
                  <div style={S.attachBox}>
                    <span style={S.label}>附件 {(detail.attachments ?? []).length}</span>
                    {(detail.attachments ?? []).map(a => (
                      <button key={a.index} type="button" style={S.attach}
                        title={`${a.filename}（点击预览）`}
                        onClick={() => { void openPreview(a) }}>
                        {a.filename} <span style={S.attachSize}>{sizeText(a.size)}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div style={S.bodyWrap}>
                {(detail.html ?? '') !== '' ? (
                  <iframe
                    ref={frame}
                    title="mail-body"
                    sandbox="allow-same-origin"
                    scrolling="auto"
                    style={{ ...S.frame, height: frameH }}
                    srcDoc={htmlDoc(detail.html ?? '')}
                    onLoad={() => {
                      try {
                        const doc = frame.current?.contentDocument
                        if (doc) {
                          bindFrameLinks(doc)
                          const h = doc.body?.scrollHeight ?? 600
                          setFrameH(Math.min(Math.max(h + 16, 200), 6000))
                        }
                      } catch { /* 跨域时保持默认高度 */ }
                    }}
                  />
                ) : (
                  <pre style={S.plain}>{detail.text || '(正文为空)'}</pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {docOpen ? (
        <div style={S.previewScrim} onClick={() => setDocOpen(false)}>
          <div style={S.docBox} onClick={e => e.stopPropagation()}>
            <div style={S.previewHead}>
              <b style={S.previewName}>生成附件</b>
              <span style={S.attachSize}>按数据生成新文档，或从知识库找现成资料</span>
              <span style={S.spacer} />
              <button type="button" style={S.ghost} onClick={() => setDocOpen(false)}>关闭</button>
            </div>
            <div style={S.docTabs}>
              <button type="button" style={docTab === 'gen' ? S.docTabOn : S.docTab}
                onClick={() => setDocTab('gen')}>从数据生成</button>
              <button type="button" style={S.docTab}
                onClick={() => { setDocOpen(false); openKb() }}>找现成资料</button>
            </div>
            <div style={S.docBody}>
              <div style={S.docGrid}>
                <label style={S.field}>
                  <span style={S.label}>文档类型</span>
                  <select style={S.composeInput} value={docKind}
                    onChange={e => setDocKind(e.target.value as 'quote' | 'generic')}>
                    <option value="quote">报价单</option>
                    <option value="generic">通用文档</option>
                  </select>
                </label>
                <label style={S.field}>
                  <span style={S.label}>输出格式</span>
                  <select style={S.composeInput} value={docFormat}
                    onChange={e => setDocFormat(e.target.value as 'docx' | 'pdf' | 'xlsx')}>
                    <option value="pdf">PDF</option>
                    <option value="docx">Word（.docx）</option>
                    <option value="xlsx">Excel（.xlsx）</option>
                  </select>
                </label>
                <label style={S.field}>
                  <span style={S.label}>排版</span>
                  <div style={S.formRow}>
                    <button type="button" style={docUseTpl ? S.ghost : S.docTabOn}
                      onClick={() => setDocUseTpl(false)}>自动排版</button>
                    <button type="button" style={docUseTpl ? S.docTabOn : S.ghost}
                      onClick={() => docFile.current?.click()}>使用模板</button>
                    <input ref={docFile} type="file" accept=".docx,.xlsx" style={{ display: 'none' }}
                      onChange={e => { pickDocTpl(e.target.files); e.target.value = '' }} />
                    <span style={S.attachSize}>{docTpl?.filename ?? ''}</span>
                  </div>
                </label>
              </div>
              <div style={S.docSection}>抬头信息</div>
              <div style={S.docGrid3}>
                <label style={S.field}><span style={S.label}>客户</span>
                  <input style={S.composeInput} value={docFields.customer}
                    onChange={e => setDocFields({ ...docFields, customer: e.target.value })} /></label>
                <label style={S.field}><span style={S.label}>联系人</span>
                  <input style={S.composeInput} value={docFields.contact}
                    onChange={e => setDocFields({ ...docFields, contact: e.target.value })} /></label>
                <label style={S.field}><span style={S.label}>日期</span>
                  <input style={S.composeInput} value={docFields.date}
                    onChange={e => setDocFields({ ...docFields, date: e.target.value })} /></label>
                <label style={S.field}><span style={S.label}>有效期</span>
                  <input style={S.composeInput} value={docFields.validity}
                    onChange={e => setDocFields({ ...docFields, validity: e.target.value })} /></label>
                <label style={S.field}><span style={S.label}>币种</span>
                  <input style={S.composeInput} value={docFields.currency}
                    onChange={e => setDocFields({ ...docFields, currency: e.target.value })} /></label>
                <label style={S.field}><span style={S.label}>交期</span>
                  <input style={S.composeInput} value={docFields.delivery}
                    onChange={e => setDocFields({ ...docFields, delivery: e.target.value })} /></label>
              </div>
              <label style={S.field}><span style={S.label}>备注</span>
                <input style={S.composeInput} value={docFields.note}
                  onChange={e => setDocFields({ ...docFields, note: e.target.value })} /></label>

              <div style={S.docSection}>
                明细分项
                <span style={S.spacer} />
                <button type="button" style={S.ghostSm}
                  onClick={() => setDocItems(prev => [...prev, { model: '', desc: '', qty: '', price: '' }])}>＋ 添加一行</button>
              </div>
              <div style={S.docTable}>
                <div style={S.docTrHead}>
                  <span style={{ ...S.docTd, flex: 1.2 }}>型号</span>
                  <span style={{ ...S.docTd, flex: 2 }}>描述</span>
                  <span style={{ ...S.docTd, flex: 0.8 }}>数量</span>
                  <span style={{ ...S.docTd, flex: 0.9 }}>单价</span>
                  <span style={{ ...S.docTd, width: 26 }} />
                </div>
                {docItems.map((it, i) => (
                  <div key={i} style={S.docTr}>
                    <input style={{ ...S.docInput, flex: 1.2 }} value={it.model} placeholder="XK-P80"
                      onChange={e => setDocItems(prev => prev.map((x, j) => j === i ? { ...x, model: e.target.value } : x))} />
                    <input style={{ ...S.docInput, flex: 2 }} value={it.desc} placeholder="导热垫片 12*10*0.5T"
                      onChange={e => setDocItems(prev => prev.map((x, j) => j === i ? { ...x, desc: e.target.value } : x))} />
                    <input style={{ ...S.docInput, flex: 0.8 }} value={it.qty} placeholder="775"
                      onChange={e => setDocItems(prev => prev.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} />
                    <input style={{ ...S.docInput, flex: 0.9 }} value={it.price} placeholder="3.20"
                      onChange={e => setDocItems(prev => prev.map((x, j) => j === i ? { ...x, price: e.target.value } : x))} />
                    <button type="button" style={S.chipX}
                      onClick={() => setDocItems(prev => prev.length <= 1 ? prev : prev.filter((_, j) => j !== i))}>×</button>
                  </div>
                ))}
              </div>
              <div style={S.docHint}>
                模板支持占位符：{'{{customer}} {{contact}} {{date}} {{items}} {{total}} {{currency}} {{delivery}} {{note}}'}
              </div>
            </div>
            <div style={S.docFoot}>
              <span style={S.meta}>生成后会自动加入附件列表，可继续编辑邮件</span>
              <span style={S.spacer} />
              <button type="button" style={S.ghost} onClick={() => setDocOpen(false)}>取消</button>
              <button type="button" style={S.primary} disabled={docBusy} onClick={() => { void generateDoc() }}>
                {docBusy ? '生成中…' : '生成并添加'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {kbOpen ? (
        <div style={S.previewScrim} onClick={() => setKbOpen(false)}>
          <div style={S.kbBox} onClick={e => e.stopPropagation()}>
            <div style={S.previewHead}>
              <b style={S.previewName}>从知识库选择附件</b>
              <span style={S.attachSize}>按客户来信自动匹配型号与资料类型</span>
              <span style={S.spacer} />
              <button type="button" style={S.ghost} onClick={() => setKbOpen(false)}>关闭</button>
            </div>
            <div style={S.kbSearchRow}>
              <input style={S.composeInput} value={kbQ} placeholder="型号 / 资料类型，如 XK-P80 TDS"
                onChange={e => setKbQ(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { void searchKb(kbQ) } }} />
              <button type="button" style={S.primary} onClick={() => { void searchKb(kbQ) }}>搜索</button>
            </div>
            <div style={S.kbList}>
              {kbLoading ? <div style={S.empty}>检索中…</div> : null}
              {!kbLoading && kbItems.length === 0 ? <div style={S.empty}>{kbHint || '没有匹配资料'}</div> : null}
              {kbItems.map(it => (
                <label key={it.id} style={S.kbRow}>
                  <input type="checkbox" checked={kbSel.includes(it.id)}
                    onChange={() => setKbSel(prev => prev.includes(it.id) ? prev.filter(x => x !== it.id) : [...prev, it.id])} />
                  <span style={S.kbName}>{it.filename}</span>
                  <span style={S.kbScope}>{SCOPE_LABEL[it.scope] ?? it.scope}</span>
                  <span style={S.kbSize}>{sizeText(it.size)}</span>
                </label>
              ))}
            </div>
            <div style={S.kbFoot}>
              <span style={S.meta}>已选 {kbSel.length}</span>
              <span style={S.spacer} />
              <button type="button" style={S.ghost} onClick={() => setKbOpen(false)}>取消</button>
              <button type="button" style={S.primary} disabled={kbBusy || kbSel.length === 0}
                onClick={() => { void addKbSelected() }}>
                {kbBusy ? '添加中…' : '添加选中'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {aiOpen ? (
        <div style={S.previewScrim} onClick={() => setAiOpen(false)}>
          <div style={S.aiBox} onClick={e => e.stopPropagation()}>
            <div style={S.previewHead}>
              <b style={S.previewName}>AI 回复建议</b>
              <span style={S.attachSize}>
                {aiCtx?.matched === true
                  ? `已结合客户档案：${aiCtx.customer ?? ''}${aiCtx.matchBy === 'domain' ? '（域名匹配）' : ''}`
                  : '未匹配到客户档案（按普通客户处理）'}
              </span>
              <span style={S.spacer} />
              <button type="button" style={S.ghost} onClick={() => setAiOpen(false)}>关闭</button>
            </div>
            <div style={S.aiBody}>
              {aiLoading ? <div style={S.empty}>正在用本机模型生成三套话术（约 10–30 秒）…</div> : null}
              {aiError !== '' ? <div style={S.note}>{aiError}</div> : null}
              {!aiLoading && aiError === '' ? aiVariants.map((v, i) => (
                <div key={i} style={S.aiCard}>
                  <div style={S.aiHead}>
                    <b style={S.aiStyle}>{v.style}</b>
                    <span style={S.spacer} />
                    <button type="button" style={S.primary} onClick={() => useVariant(v)}>使用这封</button>
                  </div>
                  <div style={S.aiSubject}>{v.subject}</div>
                  <pre style={S.aiText}>{v.body}</pre>
                  {v.translation ? (
                    <div style={S.aiZhBox}>
                      <span style={S.aiZhLabel}>中文对照</span>
                      <pre style={S.aiZhText}>{v.translation}</pre>
                    </div>
                  ) : null}
                </div>
              )) : null}
            </div>
          </div>
        </div>
      ) : null}
      {preview !== null ? (
        <div style={S.previewScrim} onClick={() => setPreview(null)}>
          <div style={S.previewBox} onClick={e => e.stopPropagation()}>
            <div style={S.previewHead}>
              <b style={S.previewName}>{preview.filename ?? '附件'}</b>
              <span style={S.attachSize}>{sizeText(preview.size)}</span>
              <span style={S.spacer} />
              {previewAtt !== null ? (
                <button type="button" style={S.ghost} onClick={() => { void download(previewAtt) }}>下载</button>
              ) : null}
              <button type="button" style={S.ghost} onClick={() => setPreview(null)}>关闭</button>
            </div>
            <div style={S.previewBody}>
              {preview.kind === 'loading' ? <div style={S.empty}>加载中…</div>
                : preview.kind === 'image' ? <img src={preview.dataUrl} alt={preview.filename} style={S.previewImg} />
                  : preview.kind === 'images' ? (
                    <div style={S.previewPages}>
                      {(preview.images ?? []).map((src, i) => (
                        <img key={i} src={src} alt={`${preview.filename} 第 ${i + 1} 页`} style={S.previewPage} />
                      ))}
                      {preview.truncated === true ? <div style={S.empty}>只显示前 {preview.pages ?? 1} 页</div> : null}
                    </div>
                  )
                  : preview.kind === 'pdf' ? <iframe title="pdf-preview" src={preview.dataUrl} style={S.previewFrame} />
                    : preview.kind === 'text' ? (
                      <>
                        <pre style={S.previewText}>{preview.text}</pre>
                        {preview.truncated === true ? <div style={S.empty}>内容较长，只显示前一部分</div> : null}
                      </>
                    ) : (
                      <div style={S.previewFallback}>{preview.text || preview.error || '不能预览'}</div>
                    )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  bar: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: '1px solid #E4E7EC' } as CSSProperties,
  title: { fontSize: 14 } as CSSProperties,
  meta: { fontSize: 11.5, color: '#667085', marginLeft: 8 } as CSSProperties,
  statusOn: { fontSize: 11, color: '#0E8F84', background: '#E7F7F4', borderRadius: 999, padding: '2px 8px', marginLeft: 8 } as CSSProperties,
  statusOff: { fontSize: 11, color: '#B54708', background: '#FFFAEB', borderRadius: 999, padding: '2px 8px', marginLeft: 8 } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  search: { flex: '0 1 240px', height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  ghost: { height: 28, padding: '0 11px', borderRadius: 7, border: '1px solid #E4E7EC', background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' } as CSSProperties,
  primary: { height: 28, padding: '0 12px', borderRadius: 7, border: '1px solid #10B3A5', background: '#10B3A5', color: '#fff', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' } as CSSProperties,
  body: { flex: 1, display: 'flex', minHeight: 0 } as CSSProperties,
  folders: { width: 160, borderRight: '1px solid #E4E7EC', padding: 6, flex: 'none', overflow: 'auto' } as CSSProperties,
  folder: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '7px 9px', border: 'none', borderRadius: 7, background: 'transparent', color: '#344054', fontSize: 12.5, cursor: 'pointer', textAlign: 'left' } as CSSProperties,
  folderOn: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '7px 9px', border: 'none', borderRadius: 7, background: 'rgba(16,179,165,.10)', color: '#0E8F84', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', textAlign: 'left' } as CSSProperties,
  badge: { fontSize: 10.5, color: '#fff', background: '#10B3A5', borderRadius: 999, padding: '0 6px', lineHeight: '16px' } as CSSProperties,
  list: { width: 340, borderRight: '1px solid #E4E7EC', display: 'flex', flexDirection: 'column', flex: 'none', minWidth: 0 } as CSSProperties,
  listHead: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderBottom: '1px solid #F2F4F7', fontSize: 11.5, color: '#667085' } as CSSProperties,
  listNote: { color: '#B42318', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  listBody: { flex: 1, overflow: 'auto', minHeight: 0 } as CSSProperties,
  row: { display: 'grid', gap: 3, width: '100%', padding: '9px 12px', border: 'none', borderBottom: '1px solid #F4F6F8', background: 'transparent', textAlign: 'left', cursor: 'pointer' } as CSSProperties,
  rowOn: { display: 'grid', gap: 3, width: '100%', padding: '9px 12px', border: 'none', borderBottom: '1px solid #F4F6F8', background: 'rgba(16,179,165,.08)', textAlign: 'left', cursor: 'pointer' } as CSSProperties,
  rowTop: { display: 'flex', alignItems: 'center', gap: 6 } as CSSProperties,
  dot: { width: 6, height: 6, borderRadius: '50%', background: '#10B3A5', flex: 'none' } as CSSProperties,
  from: { fontSize: 12.5, fontWeight: 600, color: '#101828', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 } as CSSProperties,
  date: { fontSize: 10.5, color: '#98A2B3', flex: 'none' } as CSSProperties,
  subject: { fontSize: 12.5, color: '#344054', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  snippet: { fontSize: 11, color: '#98A2B3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  more: { width: '100%', padding: '9px 0', border: 'none', background: '#FBFCFD', color: '#0E8F84', fontSize: 12, cursor: 'pointer' } as CSSProperties,
  reader: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 } as CSSProperties,
  readHead: { padding: '14px 18px 10px', borderBottom: '1px solid #EFF2F5', display: 'grid', gap: 6 } as CSSProperties,
  readTitle: { fontSize: 15, fontWeight: 600, color: '#101828' } as CSSProperties,
  readMeta: { fontSize: 11.5, color: '#667085', display: 'flex', flexWrap: 'wrap', gap: 4 } as CSSProperties,
  metaGap: { marginLeft: 10 } as CSSProperties,
  actions: { display: 'flex', gap: 8, marginTop: 2 } as CSSProperties,
  attachBox: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 4 } as CSSProperties,
  attach: { maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', border: '1px solid #E4E7EC', background: '#FBFCFD', borderRadius: 7, padding: '3px 8px', fontSize: 11.5, color: '#344054', cursor: 'pointer' } as CSSProperties,
  attachSize: { color: '#98A2B3', marginLeft: 4 } as CSSProperties,
  bodyWrap: { flex: 1, overflow: 'auto', minHeight: 0, background: '#fff' } as CSSProperties,
  frame: { width: '100%', border: 'none', display: 'block' } as CSSProperties,
  plain: { margin: 0, padding: '14px 18px', fontSize: 12.5, lineHeight: 1.8, color: '#344054', whiteSpace: 'pre-wrap', fontFamily: 'inherit' } as CSSProperties,
  emptyReader: { margin: 'auto', color: '#98A2B3', fontSize: 12.5 } as CSSProperties,
  empty: { padding: 18, fontSize: 12.5, color: '#98A2B3' } as CSSProperties,
  note: { fontSize: 11.5, color: '#B42318', padding: '6px 0' } as CSSProperties,
  compose: { display: 'flex', flexDirection: 'column', gap: 8, padding: '14px 18px', minHeight: 0, flex: 1 } as CSSProperties,
  composeHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  composeTitle: { fontSize: 14 } as CSSProperties,
  composeField: { display: 'grid', gap: 3 } as CSSProperties,
  composeInput: { height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  zhBox: { border: '1px dashed #E4E7EC', borderRadius: 8, background: '#FBFCFD', padding: '8px 10px', display: 'grid', gap: 4, maxHeight: 160, overflow: 'auto' } as CSSProperties,
  zhLabel: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  zhText: { margin: 0, fontSize: 12, lineHeight: 1.75, color: '#667085', whiteSpace: 'pre-wrap', fontFamily: 'inherit' } as CSSProperties,
  composeBody: { flex: 1, minHeight: 200, borderRadius: 8, border: '1px solid #E4E7EC', padding: '10px 12px', fontSize: 12.5, lineHeight: 1.8, fontFamily: 'inherit', resize: 'none', outline: 'none' } as CSSProperties,
  connectWrap: { flex: 1, display: 'grid', placeItems: 'center', padding: 24 } as CSSProperties,
  card: { width: 'min(520px, 100%)', border: '1px solid #E4E7EC', borderRadius: 14, padding: 20, display: 'grid', gap: 12 } as CSSProperties,
  cardTitle: { fontSize: 14 } as CSSProperties,
  cardText: { fontSize: 12.5, lineHeight: 1.8, color: '#667085' } as CSSProperties,
  formGrid: { display: 'grid', gap: 10 } as CSSProperties,
  field: { display: 'grid', gap: 4 } as CSSProperties,
  label: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  input: { height: 32, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  formRow: { display: 'flex', alignItems: 'center', gap: 10 } as CSSProperties,
  actionGap: { flex: 1 } as CSSProperties,
  rowSel: { display: 'grid', gap: 3, width: '100%', padding: '9px 12px', border: 'none', borderBottom: '1px solid #F4F6F8', background: 'rgba(16,179,165,.05)', textAlign: 'left', cursor: 'pointer' } as CSSProperties,
  selectBar: { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 10px', borderBottom: '1px solid #F2F4F7', background: '#FBFCFD' } as CSSProperties,
  selectAll: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#667085', cursor: 'pointer' } as CSSProperties,
  selectCount: { fontSize: 11.5, color: '#0E8F84' } as CSSProperties,
  ghostSm: { height: 24, padding: '0 9px', borderRadius: 6, border: '1px solid #E4E7EC', background: '#fff', color: '#344054', fontSize: 11.5, cursor: 'pointer' } as CSSProperties,
  dangerSm: { height: 24, padding: '0 9px', borderRadius: 6, border: '1px solid #FECDCA', background: '#FEF3F2', color: '#B42318', fontSize: 11.5, cursor: 'pointer' } as CSSProperties,
  draftBox: { borderBottom: '1px solid #E4E7EC', background: '#FCFDFD' } as CSSProperties,
  draftHead: { padding: '5px 12px', fontSize: 11, color: '#98A2B3' } as CSSProperties,
  draftRow: { position: 'relative', display: 'grid', gap: 3, padding: '8px 60px 8px 12px', borderTop: '1px solid #F4F6F8', cursor: 'pointer' } as CSSProperties,
  draftDel: { position: 'absolute', right: 10, top: 8, border: 'none', background: 'transparent', color: '#B42318', fontSize: 11.5, cursor: 'pointer', padding: 0 } as CSSProperties,
  draftDelInline: { border: 'none', background: 'transparent', color: '#B42318', fontSize: 11.5, cursor: 'pointer', padding: 0 } as CSSProperties,
  schedWarn: { fontSize: 11, color: '#B54708', background: '#FFFAEB', borderRadius: 5, padding: '1px 6px', justifySelf: 'start' } as CSSProperties,
  schedActions: { display: 'flex', gap: 10, marginTop: 2 } as CSSProperties,
  schedRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0' } as CSSProperties,
  schedInput: { height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 8px', fontSize: 12.5 } as CSSProperties,
  sigPanel: { border: '1px solid #E4E7EC', borderRadius: 10, padding: 10, display: 'grid', gap: 6, background: '#FBFCFD' } as CSSProperties,
  sigTitle: { fontSize: 12.5, fontWeight: 600, color: '#344054' } as CSSProperties,
  sigLine: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475467' } as CSSProperties,
  sigArea: { minHeight: 60, borderRadius: 8, border: '1px solid #E4E7EC', padding: '8px 10px', fontSize: 12.5, fontFamily: 'inherit', resize: 'vertical' } as CSSProperties,
  sigActions: { display: 'flex', alignItems: 'center', gap: 10 } as CSSProperties,
  sigDivider: { width: 1, height: 16, background: '#E4E7EC', margin: '0 6px' } as CSSProperties,
  sigSelect: { height: 24, borderRadius: 6, border: '1px solid #E4E7EC', padding: '0 6px', fontSize: 11.5, background: '#fff', color: '#344054', maxWidth: 160 } as CSSProperties,
  docBox: { width: 'min(900px, 95vw)', height: 'min(780px, 90vh)', background: '#fff', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(16,24,40,.35)' } as CSSProperties,
  docTabs: { display: 'flex', gap: 6, padding: '8px 14px', borderBottom: '1px solid #EFF2F5' } as CSSProperties,
  docTab: { height: 28, padding: '0 12px', borderRadius: 7, border: '1px solid #E4E7EC', background: '#fff', color: '#475467', fontSize: 12, cursor: 'pointer' } as CSSProperties,
  docTabOn: { height: 28, padding: '0 12px', borderRadius: 7, border: '1px solid #10B3A5', background: '#E7F7F4', color: '#0E8F84', fontSize: 12, fontWeight: 600, cursor: 'pointer' } as CSSProperties,
  docBody: { flex: 1, minHeight: 0, overflow: 'auto', padding: '12px 16px', display: 'grid', gap: 8, alignContent: 'start' } as CSSProperties,
  docGrid: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 } as CSSProperties,
  docGrid3: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 } as CSSProperties,
  docSection: { display: 'flex', alignItems: 'center', marginTop: 6, fontSize: 12, fontWeight: 600, color: '#344054' } as CSSProperties,
  docTable: { display: 'grid', gap: 4, border: '1px solid #EFF2F5', borderRadius: 8, padding: 8 } as CSSProperties,
  docTrHead: { display: 'flex', gap: 6, fontSize: 11, color: '#667085' } as CSSProperties,
  docTr: { display: 'flex', gap: 6, alignItems: 'center' } as CSSProperties,
  docTd: { minWidth: 0 } as CSSProperties,
  docInput: { height: 28, minWidth: 0, borderRadius: 7, border: '1px solid #E4E7EC', padding: '0 8px', fontSize: 12 } as CSSProperties,
  docHint: { fontSize: 10.5, color: '#98A2B3', lineHeight: 1.6, wordBreak: 'break-all' } as CSSProperties,
  docFoot: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid #E4E7EC' } as CSSProperties,
  kbBox: { width: 'min(760px, 94vw)', height: 'min(640px, 86vh)', background: '#fff', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(16,24,40,.35)' } as CSSProperties,
  kbSearchRow: { display: 'flex', gap: 8, padding: '10px 14px', borderBottom: '1px solid #EFF2F5' } as CSSProperties,
  kbList: { flex: 1, minHeight: 0, overflow: 'auto', padding: '4px 8px' } as CSSProperties,
  kbRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', borderBottom: '1px solid #F6F8FA', cursor: 'pointer' } as CSSProperties,
  kbName: { flex: 1, minWidth: 0, fontSize: 12.5, color: '#344054', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  kbScope: { fontSize: 10.5, color: '#0E8F84', background: '#E7F7F4', borderRadius: 4, padding: '1px 5px', flex: 'none' } as CSSProperties,
  kbSize: { fontSize: 10.5, color: '#98A2B3', width: 62, textAlign: 'right', flex: 'none' } as CSSProperties,
  kbFoot: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid #E4E7EC' } as CSSProperties,
  aiBox: { width: 'min(860px, 94vw)', height: 'min(760px, 88vh)', background: '#fff', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(16,24,40,.35)' } as CSSProperties,
  aiBody: { flex: 1, minHeight: 0, overflow: 'auto', padding: 14, display: 'grid', gap: 12, background: '#FAFBFC' } as CSSProperties,
  aiCard: { border: '1px solid #E4E7EC', borderRadius: 10, background: '#fff', padding: '10px 12px', display: 'grid', gap: 6 } as CSSProperties,
  aiHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  aiStyle: { fontSize: 12.5, color: '#0E8F84' } as CSSProperties,
  aiSubject: { fontSize: 12, color: '#475467' } as CSSProperties,
  aiText: { margin: 0, fontSize: 12.5, lineHeight: 1.8, color: '#344054', whiteSpace: 'pre-wrap', fontFamily: 'inherit' } as CSSProperties,
  aiZhBox: { borderTop: '1px dashed #E4E7EC', marginTop: 6, paddingTop: 8, display: 'grid', gap: 3 } as CSSProperties,
  aiZhLabel: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  aiZhText: { margin: 0, fontSize: 12, lineHeight: 1.75, color: '#667085', whiteSpace: 'pre-wrap', fontFamily: 'inherit' } as CSSProperties,
  previewScrim: { position: 'fixed', inset: 0, zIndex: 9700, background: 'rgba(16,24,40,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 } as CSSProperties,
  previewBox: { width: 'min(1000px, 94vw)', height: 'min(760px, 88vh)', background: '#fff', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 80px rgba(16,24,40,.35)' } as CSSProperties,
  previewHead: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #E4E7EC' } as CSSProperties,
  previewName: { fontSize: 13, maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  previewBody: { flex: 1, minHeight: 0, overflow: 'auto', background: '#FAFBFC', display: 'flex', alignItems: 'flex-start', justifyContent: 'center' } as CSSProperties,
  previewImg: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block', margin: 'auto' } as CSSProperties,
  previewFrame: { width: '100%', height: '100%', border: 'none', background: '#fff' } as CSSProperties,
  previewText: { margin: 0, padding: 16, fontSize: 12.5, lineHeight: 1.8, whiteSpace: 'pre-wrap', fontFamily: 'inherit', color: '#344054', width: '100%' } as CSSProperties,
  previewPages: { width: '100%', padding: 12, display: 'grid', gap: 10, justifyItems: 'center' } as CSSProperties,
  previewPage: { maxWidth: '100%', border: '1px solid #E4E7EC', borderRadius: 6, background: '#fff' } as CSSProperties,
  previewFallback: { padding: 24, fontSize: 12.5, color: '#667085', textAlign: 'center' } as CSSProperties,
  danger: { height: 28, padding: '0 11px', borderRadius: 7, border: '1px solid #FECDCA', background: '#FEF3F2', color: '#B42318', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' } as CSSProperties,
  attachRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 } as CSSProperties,
  fileChip: { display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: 240, border: '1px solid #E4E7EC', background: '#FBFCFD', borderRadius: 7, padding: '3px 6px', fontSize: 11.5, color: '#344054' } as CSSProperties,
  chipX: { border: 'none', background: 'transparent', color: '#98A2B3', cursor: 'pointer', fontSize: 13, lineHeight: 1, padding: '0 2px' } as CSSProperties,
} satisfies Record<string, CSSProperties>
