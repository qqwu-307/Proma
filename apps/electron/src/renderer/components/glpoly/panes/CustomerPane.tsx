/**
 * Customer compass pane: list, profile, follow-ups and related documents.
 *
 * Backed by kb-mcp `/api/v1/customers` and `/api/v1/customer/{name}`. The
 * ledger tables are empty in this install, so the pane leads with the import
 * hint instead of an error — once rows exist the same layout fills itself.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'
import { onNavigation } from '../lib/navigation'
import { businessJson, fields, number, requestMessage, text } from '../lib/businessRequest'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface CustomerRow {
  readonly name: string
  readonly short?: string
  readonly contact?: string
  readonly phone?: string
  readonly owner?: string
  readonly ownerName?: string
  readonly unassigned?: boolean
  readonly level?: string
  readonly note?: string
  readonly lastFollowAt?: number | null
  readonly last_follow_at?: number
  readonly orders?: number
  readonly amount?: number
  readonly followups?: number
  readonly stage?: string
  readonly daysSince?: number | null
  readonly pending?: boolean
  readonly mails?: number
  readonly attachments?: number
}

/** 列表接口的返回（带视角与身份）。 */
interface CustomerListResponse {
  readonly scope?: 'mine' | 'all'
  readonly canSeeAll?: boolean
  readonly me?: { uid?: string; name?: string }
  readonly customers?: CustomerRow[]
}

interface SuggestData {
  readonly emailDomains: ReadonlyArray<{ domain: string; count: number; last?: string; samples?: string[]; people?: string[] }>
  readonly uploaders: ReadonlyArray<{ uploader: string; n: number; last?: string }>
}

interface ProfileData {
  readonly query: string
  readonly docs: ReadonlyArray<{ id: string; name: string; scope: string; snippet: string; similarity: number }>
  readonly mails: ReadonlyArray<{ subject?: string; from_addr?: string; sent_at?: string }>
  readonly scopes: readonly string[]
  readonly timeline: ReadonlyArray<{ kind: string; at: string; text: string }>
  readonly empty: boolean
}

interface QualityInfo {
  readonly customer: string
  readonly count: number
  readonly models: number
  readonly batches: number
  readonly byIssue: ReadonlyArray<{ name: string; count: number }>
  readonly recent: ReadonlyArray<{ date?: string; model?: string; issue?: string; desc?: string }>
}

interface CustomerMail {
  readonly docId: string
  readonly subject: string
  readonly sender: string
  readonly sentAt: string
  readonly attach: number
  readonly account?: string
}

interface CustomerAttachment {
  readonly id: string
  readonly name: string
  readonly size: number
  readonly ext?: string
  readonly status?: string
  readonly emailDocId?: string
  readonly emailSubject?: string
  readonly sentAt?: string
}

interface CustomerInsight {
  readonly stage?: string
  readonly stageAt?: string
  readonly stageEvidence?: string
  readonly stats?: {
    readonly mails?: number
    readonly inbound?: number
    readonly outbound?: number
    readonly mails30?: number
    readonly mails90?: number
    readonly lastInbound?: string
    readonly lastOutbound?: string
    readonly lastInboundSubject?: string
    readonly lastOutboundSubject?: string
    readonly daysSince?: number | null
  }
  readonly milestones?: ReadonlyArray<{ stage: string; at: string; text: string; docId?: string }>
  readonly risks?: readonly string[]
  readonly nextActions?: readonly string[]
  readonly evidence?: { readonly domains?: readonly string[]; readonly stale?: boolean }
}

interface Contact {
  readonly name: string
  readonly email: string
  readonly title?: string
  readonly phone?: string
  readonly wechat?: string
  readonly department?: string
  readonly focus?: string
  readonly mails?: number
  readonly attach?: number
  readonly lastAt?: string
  readonly manual?: boolean
}

/** 通讯录人工编辑用的可变副本（邮箱是唯一标识，不可改）。 */
interface ContactDraft {
  name: string
  email: string
  title: string
  phone: string
  wechat: string
  department: string
  focus: string
}

interface ContactsResponse {
  readonly name?: string
  readonly contacts?: Contact[]
  readonly count?: number
  readonly domains?: string[]
}

interface HistoryEvent {
  readonly kind: string
  readonly direction?: string
  readonly at?: string
  readonly stage?: string
  readonly text?: string
  readonly operator?: string
  readonly nAttach?: number
  readonly docId?: string
  readonly attachments?: CustomerAttachment[]
}

interface HistoryResponse {
  readonly name?: string
  readonly events?: HistoryEvent[]
  readonly count?: number
  readonly domains?: string[]
  readonly first?: HistoryEvent
}

interface FollowupDraft {
  readonly content: string
  readonly stage: string
  readonly saving: boolean
  readonly note: string
}

const EMPTY_FOLLOWUP: FollowupDraft = { content: '', stage: '', saving: false, note: '' }

interface CustomerDetail {
  readonly name: string
  readonly insight?: CustomerInsight
  readonly profile: Record<string, unknown>
  readonly followups: ReadonlyArray<{ id?: number; content?: string; result?: string; stage?: string; created_at?: number }>
  readonly domains?: readonly string[]
  readonly mails?: ReadonlyArray<CustomerMail>
  readonly attachments?: ReadonlyArray<CustomerAttachment>
  readonly documents: ReadonlyArray<{ id: string; scope: string; filename: string; updated_at?: number }>
  readonly orders?: ReadonlyArray<{ id: string; scope: string; filename: string; updated_at?: number }>
  readonly timeline?: ReadonlyArray<{ kind: string; at?: number | string; text: string }>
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

/** 编辑表单的草稿；新建时 original 为空。 */
interface EditDraft {
  name: string
  readonly original: string
  readonly isNew: boolean
  short: string
  contact: string
  phone: string
  owner: string
  level: string
  note: string
}

interface Member { readonly uid: string; readonly name: string }

/** 归属转移：单张表的命中行数。 */
interface TransferChange {
  readonly db?: string
  readonly table?: string
  readonly mode?: string
  readonly old?: string
  readonly new?: string
  readonly matched?: number
  readonly error?: string
}

/** 归属转移接口的返回（dryRun 与落库同构）。 */
interface TransferResult {
  readonly ok?: boolean
  readonly dryRun?: boolean
  readonly from?: { uid?: string; name?: string }
  readonly to?: { uid?: string; name?: string }
  readonly total?: number
  readonly changes?: TransferChange[]
  readonly error?: string
}

/** 归属转移弹窗的状态。 */
interface TransferState {
  from: string
  to: string
  preview: TransferResult | null
  busy: boolean
  note: string
}

/** 一键创立的候选（来自当前账号的归档邮件域名）。 */
interface Candidate {
  readonly domain: string
  readonly name?: string
  readonly nameBasis?: string
  readonly existingName?: string
  readonly owner?: string
  readonly ownerName?: string
  readonly short?: string
  readonly count: number
  readonly last?: string
  readonly samples?: string[]
  readonly kind?: 'client' | 'free' | 'carrier' | 'platform'
  readonly exists?: boolean
  readonly suggest?: boolean
}

interface CollectData {
  readonly uid?: string
  readonly totalMails?: number
  readonly count?: number
  readonly candidates?: Candidate[]
}

/**
 * Customer list with a detail column.
 * @returns the pane content.
 */
export function CustomerPane(): ReactNode {
  const [rows, setRows] = useState<CustomerRow[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [canSeeAll, setCanSeeAll] = useState(false)
  const [me, setMe] = useState<{ uid?: string; name?: string }>({})
  const [q, setQ] = useState('')
  const [current, setCurrent] = useState<string>('')
  const selectedCustomer = useRef('')
  const detailRequest = useRef<AbortController | null>(null)
  const [detailError, setDetailError] = useState('')
  const [loadedDetail, setDetail] = useState<{ selection: string; target: string; data: CustomerDetail } | null>(null)
  const detail = loadedDetail?.selection === current ? loadedDetail.data : null
  const [suggest, setSuggest] = useState<SuggestData | null>(null)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [loading, setLoading] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const [followups, setFollowups] = useState<ReadonlyMap<string, FollowupDraft>>(() => new Map())
  const followupDrafts = useRef(new Map<string, FollowupDraft>())
  const target = detail === null ? '' : loadedDetail?.target ?? ''
  const draft = followups.get(target) ?? EMPTY_FOLLOWUP
  const [loadedQuality, setQc] = useState<{ selection: string; data: QualityInfo } | null>(null)
  const qc = loadedQuality?.selection === current ? loadedQuality.data : null
  const [qualityError, setQualityError] = useState('')
  const [edit, setEdit] = useState<EditDraft | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [transfer, setTransfer] = useState<TransferState | null>(null)
  const [opsNote, setOpsNote] = useState('')
  const [mergeTarget, setMergeTarget] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // 通讯录 / 时间履历（2026-12-06 新增两个弹窗）
  const [contactsView, setContactsView] = useState<{
    name: string
    data: ContactsResponse | null
    busy: boolean
    editing: boolean
    draft: ContactDraft[]
    saving: boolean
    note: string
  } | null>(null)
  const [historyView, setHistoryView] = useState<{ name: string; data: HistoryResponse | null; busy: boolean } | null>(null)
  // 一键创立：cands 非空时左侧列表切换成候选清单
  const [cands, setCands] = useState<Candidate[] | null>(null)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [candNames, setCandNames] = useState<Record<string, string>>({})
  const [bulkNote, setBulkNote] = useState('')
  const [scanning, setScanning] = useState(false)
  // 排序：默认「该跟的客户」，也可按日期 / 附件 / 邮件量 / 阶段 / 名称
  const [sortBy, setSortBy] = useState('attention')
  // 首次拿到 canSeeAll 时，总经理默认切到「全公司」——「我的客户」是他自己名下，
  // 不自动切会让人误以为销售名下的客户归到了自己名下。
  const autoAllDone = useRef(false)
  // 邮件往来的展开正文 + 附件预览
  const [mailView, setMailView] = useState<{ docId: string; subject: string; body: string; busy: boolean; error: string } | null>(null)
  const [preview, setPreview] = useState<PreviewData | null>(null)
  const [previewAtt, setPreviewAtt] = useState<CustomerAttachment | null>(null)

  const saveAsCustomer = (): void => {
    if (profile === null) return
    const token = readToken()
    setSaveNote('保存中…')
    fetch(`${API}/customers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: profile.query,
        note: `由搜索自动建立：命中 ${profile.docs.length} 份文档 / ${profile.mails.length} 封邮件`,
      }),
    }).then(r => r.json()).then((d: { ok?: boolean; action?: string; error?: string }) => {
      if (d.ok) {
        const name = profile.query
        setSaveNote(d.action === 'update' ? '已更新客户档案' : '已建立客户档案')
        // 立即进左侧列表并选中，不用重搜
        setRows(prev => {
          const rest = (prev ?? []).filter(r => r.name !== name)
          return [{ name, level: '', owner: '', contact: '', last_follow_at: Math.floor(Date.now() / 1000) }, ...rest]
        })
        open(name)
        setQ('')
      } else setSaveNote(String(d.error ?? '保存失败'))
    }).catch(e => setSaveNote(String(e)))
  }

  useEffect(() => {
    const request = new AbortController()
    const params = new URLSearchParams({ scope, sort: sortBy })
    if (q !== '') params.set('q', q)
    businessJson<CustomerListResponse>(`/customers?${params}`, { customers: Array.isArray }, { signal: request.signal })
      .then(d => {
        if (request.signal.aborted) return
        setRows(d.customers ?? [])
        setLoadError('')
        setCanSeeAll(d.canSeeAll === true)
        setMe(d.me ?? {})
        if (d.scope === 'mine' && scope === 'all') setScope('mine')
        if (d.canSeeAll === true && !autoAllDone.current) {
          autoAllDone.current = true
          if (scope === 'mine') setScope('all')
        }
      })
      .catch(error => {
        if (request.signal.aborted) return
        setRows([])
        setLoadError(`${requestMessage(error)}，点「⟲ 刷新」重试`)
      })
    return () => request.abort()
  }, [q, scope, tick, sortBy])

  useEffect(() => {
    const request = new AbortController()
    const options = { signal: request.signal }
    businessJson<{ members: Member[] }>('/members', { members: Array.isArray }, options)
      .then(d => { if (!request.signal.aborted) setMembers(d.members) })
      .catch(() => { if (!request.signal.aborted) setMembers([]) })
    businessJson<SuggestData>('/customers/suggest?limit=20', {}, options)
      .then(d => { if (!request.signal.aborted) setSuggest(d) })
      .catch(() => { if (!request.signal.aborted) setSuggest(null) })
    return () => request.abort()
  }, [])

  useEffect(() => {
    const query = q.trim()
    setProfile(null)
    setLoading(false)
    if (query.length < 2) return
    const request = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      businessJson<ProfileData>(`/customer/profile?q=${encodeURIComponent(query)}&limit=15`, {
        query: text, docs: Array.isArray, mails: Array.isArray, scopes: Array.isArray, timeline: Array.isArray,
      }, { signal: request.signal })
        .then(d => { if (!request.signal.aborted) setProfile(d) })
        .catch(() => { if (!request.signal.aborted) setProfile(null) })
        .finally(() => { if (!request.signal.aborted) setLoading(false) })
    }, 400)
    return () => { request.abort(); clearTimeout(timer) }
  }, [q])

  const open = (name: string): void => {
    detailRequest.current?.abort()
    const request = new AbortController()
    detailRequest.current = request
    if (name !== selectedCustomer.current) {
      selectedCustomer.current = name
      setEdit(null)
      setMergeTarget(null)
      setMailView(null)
      setContactsView(null)
      setHistoryView(null)
      setPreview(null)
      setPreviewAtt(null)
    }
    setCurrent(name)
    setDetail(null)
    setQc(null)
    setDetailError('')
    setQualityError('')
    const options = { signal: request.signal }
    businessJson<CustomerDetail>(`/customer/${encodeURIComponent(name)}`, {
      name: text, profile: value => fields(value, {}), followups: Array.isArray, documents: Array.isArray,
    }, options).then(data => {
      if (request.signal.aborted) return
      const canonical = typeof data.profile.name === 'string' && data.profile.name.trim() !== ''
        ? data.profile.name : data.name
      if (canonical.trim() === '' || (data.name !== name && data.profile.short !== name)
        || (canonical !== name && data.profile.short !== name)) {
        throw new Error('返回的客户与当前选择不一致，请刷新重试')
      }
      setDetail({ selection: name, target: canonical, data })
    }).catch(error => { if (!request.signal.aborted) setDetailError(requestMessage(error)) })
    businessJson<QualityInfo>(`/quality/customer?name=${encodeURIComponent(name)}`, {
      customer: text, count: number, byIssue: Array.isArray, recent: Array.isArray,
    }, options).then(data => {
      if (!request.signal.aborted) setQc({ selection: name, data })
    }).catch(error => { if (!request.signal.aborted) setQualityError(requestMessage(error)) })
  }

  useEffect(() => {
    const off = onNavigation('customer', open)
    return () => { off(); detailRequest.current?.abort() }
  }, [])

  /** 供应商通讯录：提取该客户各联系人姓名/职位/电话/微信。 */
  const openContacts = (name: string): void => {
    if (name === '') return
    setContactsView({ name, data: null, busy: true, editing: false, draft: [], saving: false, note: '' })
    fetch(`${API}/customer/${encodeURIComponent(name)}/contacts`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(async r => {
        const d = await r.json() as ContactsResponse & { error?: string }
        if (!r.ok || d.error !== undefined) throw new Error(d.error ?? `HTTP ${r.status}`)
        return d
      })
      .then(d => {
        const draft: ContactDraft[] = (d.contacts ?? []).map(c => ({
          name: c.name ?? '', email: c.email ?? '', title: c.title ?? '', phone: c.phone ?? '',
          wechat: c.wechat ?? '', department: c.department ?? '', focus: c.focus ?? '',
        }))
        setContactsView(v => v?.name === name ? { ...v, data: d, busy: false, draft } : v)
      })
      .catch(e => setContactsView(v => v?.name === name ? { ...v, busy: false, note: String(e.message ?? e) } : v))
  }

  /** 进入/退出通讯录编辑。 */
  const startContactsEdit = (): void => {
    setContactsView(v => v === null ? null : { ...v, editing: true, note: '' })
  }
  const cancelContactsEdit = (): void => {
    setContactsView(v => v === null ? null : {
      ...v, editing: false,
      draft: (v.data?.contacts ?? []).map(c => ({
        name: c.name ?? '', email: c.email ?? '', title: c.title ?? '', phone: c.phone ?? '',
        wechat: c.wechat ?? '', department: c.department ?? '', focus: c.focus ?? '',
      })),
      note: '',
    })
  }
  const updateContactDraft = (i: number, field: keyof ContactDraft, value: string): void => {
    setContactsView(v => {
      if (v === null) return null
      const draft = v.draft.map((c, j) => j === i ? { ...c, [field]: value } : c)
      return { ...v, draft }
    })
  }
  const saveContacts = (): void => {
    if (contactsView === null) return
    setContactsView({ ...contactsView, saving: true, note: '' })
    fetch(`${API}/customer/${encodeURIComponent(contactsView.name)}/contacts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ contacts: contactsView.draft }),
    })
      .then(r => r.json())
      .then((d: { ok?: boolean; saved?: number; error?: string }) => {
        if (d.ok === true) {
          setContactsView(v => v === null ? null : { ...v, editing: false, saving: false, note: `已保存 ${d.saved ?? 0} 位联系人` })
          openContacts(contactsView.name)
        } else {
          setContactsView(v => v === null ? null : { ...v, saving: false, note: String(d.error ?? '保存失败') })
        }
      })
      .catch(e => setContactsView(v => v === null ? null : { ...v, saving: false, note: e instanceof Error ? e.message : String(e) }))
  }

  /** 时间履历：从首次接触到交付的完整节点（带阶段/操作人/附件）。 */
  const openHistory = (name: string): void => {
    if (name === '') return
    setHistoryView({ name, data: null, busy: true })
    fetch(`${API}/customer/${encodeURIComponent(name)}/history`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(async r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return await r.json() as HistoryResponse
      })
      .then(d => setHistoryView(v => v?.name === name ? { name, data: d, busy: false } : v))
      .catch(() => setHistoryView(v => v?.name === name ? { name, data: null, busy: false } : v))
  }

  const updateFollowup = (name: string, patch: Partial<FollowupDraft>): void => {
    followupDrafts.current.set(name, { ...followupDrafts.current.get(name) ?? EMPTY_FOLLOWUP, ...patch })
    setFollowups(new Map(followupDrafts.current))
  }

  /** Saves the draft against the canonical customer attached to the visible detail. */
  const addFollowup = async (): Promise<void> => {
    if (loadedDetail === null || detail === null || loadedDetail.selection !== selectedCustomer.current) return
    const { selection, target: name } = loadedDetail
    const submitted = followupDrafts.current.get(name)
    if (submitted === undefined || submitted.saving || submitted.content.trim() === '') return
    updateFollowup(name, { saving: true, note: '' })
    try {
      await businessJson('/customer/followup', { ok: value => value === true }, {
        method: 'POST', body: JSON.stringify({ name, content: submitted.content.trim(), stage: submitted.stage }),
      })
      updateFollowup(name, { content: '', stage: '', saving: false, note: '已保存' })
      if (selectedCustomer.current === selection) open(selection)
      setTick(t => t + 1)
    } catch (error) {
      updateFollowup(name, { saving: false, note: requestMessage(error) })
    }
  }

  const reload = (): void => setTick(t => t + 1)

  /** 一键创立第一步：扫出当前账号归档邮件里的客户候选（只读，按公司名而不是域名）。 */
  const scanCandidates = (): void => {
    setScanning(true)
    setBulkNote('扫描中…')
    fetch(`${API}/customers/collect`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(r => r.json())
      .then((d: CollectData) => {
        const list = Array.isArray(d.candidates) ? d.candidates : []
        const init: Record<string, boolean> = {}
        const names: Record<string, string> = {}
        for (const c of list) {
          names[c.domain] = c.name ?? c.domain
          if (c.suggest === true) init[c.domain] = true
        }
        setCands(list)
        setPicked(init)
        setCandNames(names)
        const n = Object.keys(init).length
        setBulkNote(`扫到 ${list.length} 个邮件域名（${d.totalMails ?? 0} 封邮件），已按公司名识别出客户名，默认勾选 ${n} 个`)
      })
      .catch(e => {
        setCands([])
        setBulkNote(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setScanning(false))
  }

  /** 一键创立第二步：把勾选（或全部建议项）按客户名写成档案，owner=当前账号。 */
  const writeCandidates = (all: boolean): void => {
    if (cands === null) return
    const items = cands
      .filter(c => all ? c.suggest === true || picked[c.domain] === true : picked[c.domain] === true)
      .map(c => {
        const name = (candNames[c.domain] ?? c.name ?? c.domain).trim()
        return {
          name,
          domain: c.domain,
          short: c.domain.split('.')[0] ?? '',
          note: `按客户名归集：${c.count} 封邮件（${c.domain}）${c.samples && c.samples.length > 0 ? '，如「' + String(c.samples[0]).slice(0, 40) + '」' : ''}`,
        }
      })
      .filter(it => it.name !== '')
    if (items.length === 0) {
      setBulkNote('没有可写入的条目（客户名不能为空）')
      return
    }
    setBulkNote(`写入 ${items.length} 条…`)
    fetch(`${API}/customers/bulk`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    })
      .then(r => r.json())
      .then((d: { ok?: boolean; created?: number; updated?: number; renamed?: number; skipped?: number; error?: string }) => {
        if (d.ok !== true) {
          setBulkNote(String(d.error ?? '写入失败'))
          return
        }
        setBulkNote(`已写入：新建 ${d.created ?? 0}，改名 ${d.renamed ?? 0}，更新 ${d.updated ?? 0}，跳过 ${d.skipped ?? 0}`)
        setCands(null)
        setPicked({})
        setCandNames({})
        reload()
      })
      .catch(e => setBulkNote(e instanceof Error ? e.message : String(e)))
  }

  /** 把老口径（客户名=域名）的档案批量改成公司名。 */
  const renameDomainCustomers = (dryRun: boolean): void => {
    if (!dryRun && !window.confirm('把「域名当客户名」的档案统一改成识别出的公司名？跟进记录会一起迁过去，撞名的先不动。')) return
    setBulkNote(dryRun ? '识别中…' : '改名中…')
    fetch(`${API}/customers/rename-domains`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun }),
    })
      .then(r => r.json())
      .then((d: { ok?: boolean; plans?: Array<{ old: string; new: string }>; renamed?: number; skipped?: number; error?: string }) => {
        if (d.ok !== true) { setBulkNote(String(d.error ?? '改名失败')); return }
        const changed = (d.plans ?? []).filter(p => p.new !== '' && p.new !== p.old)
        if (dryRun) {
          const head = changed.slice(0, 12).map(p => `${p.old} → ${p.new}`).join('；')
          setBulkNote(`将改名 ${changed.length} 条：${head}${changed.length > 12 ? ' …' : ''}（再点一次确认执行）`)
          return
        }
        setBulkNote(`已改名 ${d.renamed ?? 0} 条，跳过 ${d.skipped ?? 0} 条（目标名已存在）`)
        reload()
      })
      .catch(e => setBulkNote(e instanceof Error ? e.message : String(e)))
  }

  /** 展开一封归档邮件的正文。 */
  const openMail = (m: CustomerMail): void => {
    setMailView({ docId: m.docId, subject: m.subject, body: '', busy: true, error: '' })
    fetch(`${API}/mail/${encodeURIComponent(m.docId)}`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(r => r.json())
      .then((d: { body?: string; error?: string }) => {
        setMailView(prev => prev === null || prev.docId !== m.docId ? prev
          : { ...prev, body: d.body ?? '', error: d.error ?? '', busy: false })
      })
      .catch(e => setMailView(prev => prev === null ? prev
        : { ...prev, busy: false, error: e instanceof Error ? e.message : String(e) }))
  }

  /** 附件的预览/下载 URL：已入库走文档接口，未入库走归档邮件原件接口。 */
  const attUrl = (att: CustomerAttachment, preview: boolean): string => {
    if (att.id !== '') {
      return preview
        ? `${API}/doc/preview?doc_id=${encodeURIComponent(att.id)}`
        : `${API}/doc/download?doc_id=${encodeURIComponent(att.id)}`
    }
    const base = encodeURIComponent(att.emailDocId ?? '')
    const name = encodeURIComponent(att.name)
    return `${API}/doc/mail-file?base=${base}&name=${name}${preview ? '&preview=1' : ''}`
  }

  /** 附件预览（图片/PDF/Office/文本），走通用文档预览接口。 */
  const openAttachment = async (att: CustomerAttachment): Promise<void> => {
    setPreviewAtt(att)
    setPreview({ kind: 'loading', filename: att.name })
    try {
      const response = await fetch(attUrl(att, true),
        { headers: { Authorization: `Bearer ${readToken()}` } })
      const data = await response.json() as PreviewData & { error?: string }
      const text = data.text ?? data.error
      setPreview({ ...data, filename: data.filename ?? att.name, ...text === undefined ? {} : { text } })
    } catch (e) {
      setPreview({ kind: 'unsupported', filename: att.name, text: e instanceof Error ? e.message : String(e) })
    }
  }

  /** 附件下载：带 token 取 blob，再交给浏览器保存。 */
  const downloadAttachment = async (att: CustomerAttachment): Promise<void> => {
    try {
      const response = await fetch(attUrl(att, false),
        { headers: { Authorization: `Bearer ${readToken()}` } })
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string }
        setBulkNote(String(data.error ?? `下载失败（${response.status}）`))
        return
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = att.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch (e) {
      setBulkNote(e instanceof Error ? e.message : String(e))
    }
  }

  /** 一键清除：只删 owner=当前账号 的客户档案，连带其跟进记录。 */
  const clearMine = (): void => {
    if ((me.uid ?? '') === '') {
      setBulkNote('身份还没加载，稍后再试')
      return
    }
    if (!window.confirm(`将删除「你名下」的所有客户档案与跟进记录（别人的不受影响），确定继续？`)) return
    setBulkNote('清除中…')
    fetch(`${API}/customers/clear`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: me.uid ?? '' }),
    })
      .then(r => r.json())
      .then((d: { ok?: boolean; deleted?: number; followups?: number; error?: string }) => {
        if (d.ok !== true) {
          setBulkNote(String(d.error ?? '清除失败'))
          return
        }
        setBulkNote(`已清除：客户 ${d.deleted ?? 0} 条，跟进 ${d.followups ?? 0} 条`)
        setCands(null)
        setPicked({})
        reload()
      })
      .catch(e => setBulkNote(e instanceof Error ? e.message : String(e)))
  }

  /**
   * 调归属转移接口。dryRun=true 只预览，false 才落库。
   * @param dryRun - 是否只预览。
   */
  const runTransfer = (dryRun: boolean): void => {
    if (transfer === null) return
    const from = transfer.from.trim()
    const to = transfer.to.trim()
    if (from === '' || to === '') {
      setTransfer({ ...transfer, note: '请先选「从谁」和「转给谁」' })
      return
    }
    if (from === to) {
      setTransfer({ ...transfer, note: '「从」和「转给」不能是同一个人' })
      return
    }
    setTransfer({ ...transfer, busy: true, note: dryRun ? '预览中…' : '转移中…' })
    fetch(`${API}/owner/transfer`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, dryRun }),
    })
      .then(async r => {
        const d = await r.json() as TransferResult
        if (!r.ok || d.ok !== true) {
          setTransfer({ ...transfer, busy: false, note: String(d.error ?? `请求失败（${r.status}）`), preview: null })
          return
        }
        if (dryRun) {
          setTransfer({ ...transfer, busy: false, preview: d, note: '' })
        } else {
          setTransfer({ ...transfer, busy: false, preview: d, note: `已转移 ${d.total ?? 0} 行，列表已刷新` })
          reload()
        }
      })
      .catch(e => setTransfer({ ...transfer, busy: false, note: e instanceof Error ? e.message : String(e) }))
  }

  /** 进入编辑：优先用详情里的完整字段，没有详情就用列表行。 */
  const startEdit = (name: string): void => {
    const row = (rows ?? []).find(r => r.name === name)
    const p = (detail !== null && detail.name === name ? detail.profile : {}) as Record<string, unknown>
    const pick = (k: string): string => String(p[k] ?? '')
    setEdit({
      name,
      original: name,
      isNew: false,
      short: row?.short ?? pick('short'),
      contact: row?.contact ?? pick('contact'),
      phone: row?.phone ?? pick('phone'),
      owner: row?.owner ?? pick('owner'),
      level: row?.level ?? pick('level'),
      note: row?.note ?? pick('note'),
    })
    setOpsNote('')
    setMergeTarget(null)
  }

  const saveEdit = async (): Promise<void> => {
    if (edit === null) return
    if (edit.name.trim() === '') { setOpsNote('客户名不能为空'); return }
    setOpsNote('保存中…')
    const body = {
      short: edit.short.trim(), contact: edit.contact.trim(), phone: edit.phone.trim(),
      owner: edit.owner.trim(), level: edit.level.trim(), note: edit.note.trim(),
    }
    const url = edit.isNew ? `${API}/customers` : `${API}/customer/${encodeURIComponent(edit.original)}`
    const payload = edit.isNew ? { ...body, name: edit.name.trim() } : body
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json() as { ok?: boolean; name?: string; error?: string }
      if (!response.ok || data.ok !== true) { setOpsNote(data.error ?? '保存失败'); return }
      const saved = data.name ?? edit.name.trim()
      const wasNew = edit.isNew
      setEdit(null)
      setOpsNote(wasNew ? '已新建客户' : '已保存')
      if (wasNew) setQ('')
      reload()
      open(saved)
    } catch (e) {
      setOpsNote(e instanceof Error ? e.message : String(e))
    }
  }

  const removeCustomer = async (name: string): Promise<void> => {
    if (!window.confirm(`删除客户「${name}」？它的跟进记录会一起删除，不能恢复。`)) return
    setOpsNote('删除中…')
    try {
      const response = await fetch(`${API}/customer/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const data = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || data.ok !== true) { setOpsNote(data.error ?? '删除失败'); return }
      setOpsNote(`已删除「${name}」`)
      if (selectedCustomer.current === name) {
        detailRequest.current?.abort()
        selectedCustomer.current = ''
        setDetail(null)
        setQc(null)
        setCurrent('')
        setMergeTarget(null)
      }
      reload()
    } catch (e) {
      setOpsNote(e instanceof Error ? e.message : String(e))
    }
  }

  const removeFollowup = async (id: number): Promise<void> => {
    if (!window.confirm('删除这条跟进记录？')) return
    try {
      const response = await fetch(`${API}/customer/followup/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const data = await response.json() as { ok?: boolean; error?: string }
      if (!response.ok || data.ok !== true) { setOpsNote(data.error ?? '删除失败'); return }
      if (current !== '') open(current)
      reload()
    } catch (e) {
      setOpsNote(e instanceof Error ? e.message : String(e))
    }
  }

  const doMerge = async (source: string, target: string): Promise<void> => {
    if (!window.confirm(`把「${source}」并入「${target}」？源客户的跟进记录会移过去，源客户随后删除。`)) return
    setOpsNote('合并中…')
    try {
      const response = await fetch(`${API}/customer/merge`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, target }),
      })
      const data = await response.json() as { ok?: boolean; target?: string; error?: string }
      if (!response.ok || data.ok !== true) { setOpsNote(data.error ?? '合并失败'); return }
      const dest = data.target ?? target
      setMergeTarget(null)
      setOpsNote(`已并入「${dest}」`)
      setQ('')
      reload()
      open(dest)
    } catch (e) {
      setOpsNote(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div style={S.root}>
      <div style={S.bar}>
        <b style={S.title}>客户罗盘</b>
        <div style={S.scopeWrap}>
          <button
            type="button"
            style={scope === 'mine' ? S.scopeOn : S.scope}
            onClick={() => setScope('mine')}
          >
            我的客户
          </button>
          {canSeeAll ? (
            <button
              type="button"
              style={scope === 'all' ? S.scopeOn : S.scope}
              onClick={() => setScope('all')}
            >
              全公司
            </button>
          ) : null}
        </div>
        <button
          type="button"
          style={S.btnGhost}
          onClick={() => {
            setEdit({ name: '', original: '', isNew: true, short: '', contact: '', phone: '', owner: me.uid ?? '', level: '', note: '' })
            setOpsNote('')
            setMergeTarget(null)
            setQ('')
          }}
        >
          ＋ 新建
        </button>
        <button type="button" style={S.btnGhost} onClick={scanCandidates} disabled={scanning}>
          {scanning ? '扫描中…' : '⟲ 按客户名归集'}
        </button>
        <button
          type="button"
          style={S.btnGhost}
          title="把已建立的「域名当客户名」档案改成识别出的公司名"
          onClick={() => renameDomainCustomers(true)}
        >
          ⟳ 域名档案改名
        </button>
        <button type="button" style={S.btnDanger} onClick={clearMine}>
          ⌫ 一键清除
        </button>
        <button
          type="button"
          style={S.btnGhost}
          title="离职 / 换岗时把名下客户与待办转给别人（仅总经理）"
          onClick={() => {
            setTransfer({ from: me.uid ?? '', to: '', preview: null, busy: false, note: '' })
          }}
        >
          ⇄ 归属转移
        </button>
        <button
          type="button"
          style={S.btnGhost}
          title="提取该客户各联系人的姓名/职位/电话（从邮件签名）"
          onClick={() => openContacts(current)}
          disabled={current === ''}
        >
          📇 通讯录
        </button>
        <button
          type="button"
          style={S.btnGhost}
          title="从首次接触到交付的完整时间线"
          onClick={() => openHistory(current)}
          disabled={current === ''}
        >
          🕐 时间履历
        </button>
        <input style={S.search} value={q} placeholder="搜客户 / 简称 / 联系人" onChange={e => setQ(e.target.value.trim())} />
        <select
          style={S.sortSel}
          value={sortBy}
          title="客户列表排序"
          onChange={e => setSortBy(e.target.value)}
        >
          <option value="attention">排序：该跟的客户</option>
          <option value="recent">最近往来</option>
          <option value="attachments">附件最多</option>
          <option value="mails">邮件最多</option>
          <option value="stage">按阶段</option>
          <option value="follow">最近跟进</option>
          <option value="name">名称</option>
        </select>
        <button type="button" style={S.btnGhost} title="重新拉取客户列表" onClick={reload}>⟲ 刷新</button>
        <span style={S.meta}>
          {(me.name ?? '') === '' ? '' : `${me.name} · `}{rows === null ? '' : `${rows.length} 家`}
        </span>
      </div>
      <div style={S.body}>
        <div style={S.list}>
          {cands === null && rows !== null && rows.length === 0 ? (
            <div style={S.empty}>
              {loadError !== '' ? (
                <>
                  <div style={S.emptyTitle}>客户列表没加载出来</div>
                  <div style={S.emptyText}>{loadError}</div>
                </>
              ) : (
                <>
              <div style={S.emptyTitle}>客户台账还没有数据</div>
              <div style={S.emptyText}>
                把客户台账 Excel 放到 <code style={S.code}>/srv/kb/inbox/sales</code>，或让管理员导入
                <code style={S.code}>crm.db</code> 的 customers 表；导入后这里会自动列出客户。
              </div>
              <div style={S.emptyText}>客户画像会汇总：档案、跟进记录、相关文档（TDS / 检测报告 / 合同 / 客诉）。</div>

              {suggest && suggest.emailDomains.length > 0 ? (
                <>
                  <div style={S.sect}>从归档邮件自动发现（{suggest.emailDomains.length}）</div>
                  {suggest.emailDomains.map(d => (
                    <div key={d.domain} style={S.cand}>
                      <b>{d.domain}</b>
                      <span style={S.time}>{d.count} 封</span>
                      <div style={S.candSub}>{(d.samples ?? []).join(' · ')}</div>
                    </div>
                  ))}
                </>
              ) : null}

              {suggest && suggest.uploaders.length > 0 ? (
                <>
                  <div style={S.sect}>按上传人归集（{suggest.uploaders.length}）</div>
                  {suggest.uploaders.map(u => (
                    <div key={u.uploader} style={S.cand}>
                      <b>{u.uploader}</b>
                      <span style={S.time}>{u.n} 份</span>
                      <div style={S.candSub}>最近 {u.last ?? '—'}</div>
                    </div>
                  ))}
                </>
              ) : null}
                </>
              )}
            </div>
          ) : null}
          {cands !== null ? (
            <div style={S.empty}>
              <div style={S.emptyTitle}>识别到 {cands.length} 个客户候选（来自归档邮件）</div>
              <div style={S.emptyText}>
                客户名从邮件签名、发件人、主题里识别（不是域名），可直接改；写入时域名会绑定到这个客户，
                以后的邮件自动归户。默认勾选的是出现 2 封以上、且不属于免费邮箱 / 物流货代 / 招聘平台的。
              </div>
              <div style={S.formRow}>
                <button type="button" style={S.saveBtn} onClick={() => writeCandidates(false)}>
                  写入选中（{Object.keys(picked).filter(k => picked[k] === true).length}）
                </button>
                <button type="button" style={S.btnGhost} onClick={() => writeCandidates(true)}>
                  全部建议写入
                </button>
                <button
                  type="button"
                  style={S.btnGhost}
                  onClick={() => { setCands(null); setPicked({}); setBulkNote('') }}
                >
                  取消
                </button>
              </div>
              {bulkNote === '' ? null : <div style={S.emptyText}>{bulkNote}</div>}
              {cands.length === 0 ? <div style={S.emptyText}>没有扫到可收集的邮件域名。</div> : cands.map(c => {
                const shown = candNames[c.domain] ?? c.name ?? c.domain
                const covered = c.existingName !== undefined && c.existingName !== '' && c.existingName === shown
                return (
                  <label key={c.domain} style={S.cand}>
                    <div style={S.candHead}>
                      <input
                        type="checkbox"
                        checked={picked[c.domain] === true}
                        disabled={covered}
                        onChange={e => setPicked(prev => ({ ...prev, [c.domain]: e.target.checked }))}
                      />
                      <input
                        style={S.candName}
                        value={shown}
                        placeholder="客户名称"
                        onChange={e => setCandNames(prev => ({ ...prev, [c.domain]: e.target.value }))}
                      />
                      <span style={S.time}>{c.count} 封 · {c.domain}</span>
                    </div>
                    <div style={S.candSub}>
                      {c.nameBasis ?? ''}
                      {c.ownerName ? ` · 归属 ${c.ownerName}` : ''}
                      {c.kind === undefined || c.kind === 'client' ? '' : c.kind === 'free' ? ' · 免费邮箱' : c.kind === 'carrier' ? ' · 物流' : ' · 平台'}
                      {covered ? ' · 已建档' : c.existingName ? ` · 已有档案「${c.existingName}」写入会改名` : ''}
                    </div>
                    <div style={S.candSub}>{(c.samples ?? []).join(' · ')}</div>
                  </label>
                )
              })}
            </div>
          ) : rows?.map(r => (
            <button key={r.name} type="button" style={r.name === current ? S.rowOn : S.row} onClick={() => open(r.name)}>
              <span style={S.nm}>
                {r.name}
                {r.stage ? <span style={stageStyle(r.stage)}>{r.stage}</span> : null}
                {r.pending === true ? <span style={S.tagWarn}>待回复</span> : null}
                {r.unassigned === true ? <span style={S.tagWarn}>未分配</span> : null}
                {r.level ? <span style={S.tag}>{r.level}</span> : null}
              </span>
              <span style={S.meta2}>
                {[
                  r.daysSince === null || r.daysSince === undefined ? '' : (r.daysSince <= 0 ? '今天有往来' : `${r.daysSince} 天前往来`),
                  r.unassigned === true ? '' : (r.ownerName ?? ''),
                  r.contact ?? '',
                  r.mails && r.mails > 0 ? `${r.mails} 封` : '',
                  r.attachments && r.attachments > 0 ? `${r.attachments} 附件` : '',
                  r.followups && r.followups > 0 ? `${r.followups} 次跟进` : '',
                ].filter(Boolean).join(' · ') || '—'}
              </span>
            </button>
          ))}
        </div>
        <div style={S.detail}>
          {edit !== null ? (
            <div style={S.article}>
              <h3 style={S.h3}>{edit.isNew ? '新建客户' : `编辑「${edit.original}」`}</h3>
              <div style={S.formGrid}>
                <label style={S.field}>
                  <span style={S.label}>客户名称</span>
                  <input
                    style={S.wideInput}
                    value={edit.name}
                    disabled={!edit.isNew}
                    placeholder="与合同 / 订单上的名称一致"
                    onChange={e => setEdit({ ...edit, name: e.target.value })}
                  />
                </label>
                <label style={S.field}>
                  <span style={S.label}>简称</span>
                  <input style={S.wideInput} value={edit.short} onChange={e => setEdit({ ...edit, short: e.target.value })} />
                </label>
                <label style={S.field}>
                  <span style={S.label}>联系人</span>
                  <input style={S.wideInput} value={edit.contact} onChange={e => setEdit({ ...edit, contact: e.target.value })} />
                </label>
                <label style={S.field}>
                  <span style={S.label}>电话</span>
                  <input style={S.wideInput} value={edit.phone} onChange={e => setEdit({ ...edit, phone: e.target.value })} />
                </label>
                <label style={S.field}>
                  <span style={S.label}>负责人</span>
                  <select style={S.wideInput} value={edit.owner} onChange={e => setEdit({ ...edit, owner: e.target.value })}>
                    <option value="">未分配</option>
                    {members.map(m => <option key={m.uid} value={m.uid}>{m.name}（{m.uid}）</option>)}
                    {edit.owner !== '' && !members.some(m => m.uid === edit.owner)
                      ? <option value={edit.owner}>{edit.owner}</option>
                      : null}
                  </select>
                </label>
                <label style={S.field}>
                  <span style={S.label}>等级</span>
                  <select style={S.wideInput} value={edit.level} onChange={e => setEdit({ ...edit, level: e.target.value })}>
                    <option value="">未分级</option>
                    {['A', 'B', 'C', 'D'].map(x => <option key={x} value={x}>{x}</option>)}
                    {edit.level !== '' && !['A', 'B', 'C', 'D'].includes(edit.level)
                      ? <option value={edit.level}>{edit.level}</option>
                      : null}
                  </select>
                </label>
              </div>
              <label style={S.field}>
                <span style={S.label}>备注</span>
                <textarea style={S.inputArea} value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} />
              </label>
              <div style={S.formRow}>
                <button type="button" style={S.saveBtn} onClick={() => { void saveEdit() }}>保存</button>
                <button type="button" style={S.btnGhost} onClick={() => { setEdit(null); setOpsNote('') }}>取消</button>
                {opsNote === '' ? null : <span style={S.time}>{opsNote}</span>}
              </div>
            </div>
          ) : profile !== null ? (
            <div style={S.article}>
              <div style={S.profileHead}>
                <h3 style={S.h3}>「{profile.query}」· 资料聚合</h3>
                <button type="button" style={S.saveBtn} onClick={saveAsCustomer}>建立客户档案</button>
                {saveNote !== '' ? <span style={S.time}>{saveNote}</span> : null}
              </div>
              <div style={S.meta2}>
                {loading ? '检索中…' : `命中 ${profile.docs.length} 份文档 · ${profile.mails.length} 封邮件${profile.scopes.length ? ' · 涉及 ' + profile.scopes.join('、') : ''}`}
              </div>
              {profile.empty ? <div style={S.emptyText}>在你可见的范围内没有找到相关资料。</div> : null}

              {profile.docs.length > 0 ? <div style={S.sect}>相关文档（{profile.docs.length}）</div> : null}
              {profile.docs.map(d => (
                <div key={d.id} style={S.doc}>
                  <b>{d.name}</b><span style={S.time}>相似度 {d.similarity}</span>
                  <div style={S.candSub}>{d.snippet}</div>
                </div>
              ))}

              {profile.mails.length > 0 ? <div style={S.sect}>相关邮件（{profile.mails.length}）</div> : null}
              {profile.mails.map((m, i) => (
                <div key={i} style={S.doc}>
                  {m.subject ?? '(无主题)'}<span style={S.time}>{m.from_addr ?? ''}</span>
                  <div style={S.candSub}>{m.sent_at ?? ''}</div>
                </div>
              ))}
            </div>
          ) : detail === null ? (
            <div style={S.empty}><div style={S.emptyText}>
              {current === '' ? '选一个客户查看画像' : detailError === '' ? '正在加载客户详情…' : detailError}
              {detailError === '' ? null : <button type="button" style={S.btnGhost} onClick={() => open(current)}>重试</button>}
            </div></div>
          ) : (
            <div style={S.article}>
              <div style={S.headRow}>
                <h3 style={S.h3}>{detail.name}</h3>
                <span style={S.sp} />
                <button type="button" style={S.btnGhost} onClick={() => startEdit(detail.name)}>编辑</button>
                <button type="button" style={S.btnGhost} onClick={() => setMergeTarget('')}>合并</button>
                <button type="button" style={S.btnDanger} onClick={() => { void removeCustomer(detail.name) }}>删除</button>
              </div>
              {detail.insight === undefined ? null : (
                <div style={S.insight}>
                  <div style={S.insightHead}>
                    <span style={stageStyle(detail.insight.stage ?? '')}>
                      {detail.insight.stage === undefined || (detail.insight.stage ?? '') === '' ? '阶段未知' : detail.insight.stage}
                    </span>
                    {detail.insight.stageAt ? (
                      <span style={S.time}>最近一次业务动作 {detail.insight.stageAt} · {(detail.insight.stageEvidence ?? '').slice(0, 40)}</span>
                    ) : null}
                    {detail.insight.evidence?.stale === true ? <span style={S.tagWarn}>阶段停滞</span> : null}
                    <span style={S.sp} />
                    <span style={S.meta2}>
                      {`邮件 ${detail.insight.stats?.mails ?? 0}（近30天 ${detail.insight.stats?.mails30 ?? 0}）`}
                      {` · 客户来信 ${detail.insight.stats?.inbound ?? 0} / 我方去信 ${detail.insight.stats?.outbound ?? 0}`}
                    </span>
                  </div>
                  <div style={S.insightCols}>
                    <div style={S.insightCol}>
                      <div style={S.label}>最近往来</div>
                      <div style={S.insightLine}>
                        <b>客户</b>
                        {detail.insight.stats?.lastInbound
                          ? `${detail.insight.stats.lastInbound} · ${detail.insight.stats.lastInboundSubject ?? ''}`
                          : '无归档来信'}
                      </div>
                      <div style={S.insightLine}>
                        <b>我方</b>
                        {detail.insight.stats?.lastOutbound
                          ? `${detail.insight.stats.lastOutbound} · ${detail.insight.stats.lastOutboundSubject ?? ''}`
                          : '无归档去信'}
                      </div>
                      {detail.insight.milestones && detail.insight.milestones.length > 0 ? (
                        <div style={S.miles}>
                          {detail.insight.milestones.map(m => (
                            <span key={`${m.stage}-${m.at}`} style={S.mile}>{m.stage}<i style={S.mileAt}>{m.at}</i></span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div style={S.insightCol}>
                      <div style={S.label}>风险</div>
                      {detail.insight.risks && detail.insight.risks.length > 0
                        ? detail.insight.risks.map((r, i) => <div key={i} style={S.riskLine}>{r}</div>)
                        : <div style={S.insightLine}>暂无异常</div>}
                      <div style={S.label} >下一步</div>
                      {detail.insight.nextActions && detail.insight.nextActions.length > 0
                        ? detail.insight.nextActions.map((a, i) => <div key={i} style={S.actionLine}>· {a}</div>)
                        : <div style={S.insightLine}>—</div>}
                    </div>
                  </div>
                </div>
              )}
              {mergeTarget !== null ? (
                <div style={S.mergeRow}>
                  <span style={S.label}>并入到</span>
                  <input
                    style={S.wideInput}
                    value={mergeTarget}
                    placeholder="目标客户名（必须已存在）"
                    onChange={e => setMergeTarget(e.target.value)}
                  />
                  <button
                    type="button"
                    style={S.saveBtn}
                    disabled={mergeTarget.trim() === ''}
                    onClick={() => { void doMerge(detail.name, mergeTarget.trim()) }}
                  >
                    确认合并
                  </button>
                  <button type="button" style={S.btnGhost} onClick={() => setMergeTarget(null)}>取消</button>
                </div>
              ) : null}
              {opsNote === '' ? null : <div style={S.time}>{opsNote}</div>}
              {qualityError === '' ? null : <div style={S.emptyText} role="status">品质记录加载失败 · {qualityError}</div>}
              {qc !== null && qc.count > 0 ? (
                <div style={S.qcBox}>
                  <div style={S.sect}>质量记录（{qc.count} 条 · {qc.models} 个型号 · {qc.batches} 个批次）</div>
                  <div style={S.qcChips}>
                    {qc.byIssue.slice(0, 5).map(x => (
                      <span key={x.name} style={S.tag}>{x.name} {x.count}</span>
                    ))}
                  </div>
                  {qc.recent.slice(0, 3).map((r, i) => (
                    <div key={i} style={S.meta2}>{[r.date, r.model, r.issue, (r.desc ?? '').slice(0, 50)].filter(Boolean).join(' · ')}</div>
                  ))}
                </div>
              ) : null}
              <div style={S.meta2}>
                {(() => {
                  const p = detail.profile as Record<string, unknown>
                  const s = (k: string): string => String(p[k] ?? '').trim()
                  return [
                    `负责人 ${s('ownerName') || s('owner') || '未分配'}`,
                    s('contact') === '' ? '' : `联系人 ${s('contact')}`,
                    s('phone') === '' ? '' : `电话 ${s('phone')}`,
                    s('level') === '' ? '' : `等级 ${s('level')}`,
                    s('note') === '' ? '' : `备注 ${s('note')}`,
                  ].filter(Boolean).join(' · ')
                })()}
              </div>

              {detail.mails && detail.mails.length > 0 ? (
                <>
                  <div style={S.sect}>
                    邮件往来（{detail.mails.length}）
                    {detail.domains && detail.domains.length > 0 ? <span style={S.time}>{detail.domains.join('、')}</span> : null}
                  </div>
                  {detail.mails.slice(0, 20).map(m => {
                    const atts = (detail.attachments ?? []).filter(a => a.emailDocId === m.docId)
                    const open = mailView !== null && mailView.docId === m.docId
                    return (
                      <div key={m.docId} style={S.mailRow}>
                        <div style={S.mailHead}>
                          <button
                            type="button"
                            style={S.mailSubject}
                            onClick={() => { if (open) setMailView(null); else openMail(m) }}
                          >
                            {open ? '▾ ' : '▸ '}{m.subject || '（无主题）'}
                          </button>
                          <span style={S.mailWho}>{(m.sender || '').split('<')[0]?.trim() || m.sender}</span>
                          <span style={S.time}>{(m.sentAt || '').slice(0, 16)}</span>
                          {m.attach > 0 ? <span style={S.tag}>附件 {m.attach}</span> : null}
                        </div>
                        {open ? (
                          <div style={S.mailBody}>
                            {mailView.busy ? <div style={S.emptyText}>读取正文…</div> : null}
                            {mailView.error !== '' ? <div style={S.errText}>{mailView.error}</div> : null}
                            {mailView.body !== '' ? <pre style={S.mailPre}>{mailView.body.slice(0, 6000)}</pre> : null}
                            {atts.length > 0 ? (
                              <div style={S.attBox}>
                                <span style={S.label}>附件 {atts.length}</span>
                                {atts.map(a => (
                                  <span key={a.id} style={S.attItem}>
                                    <button type="button" style={S.attBtn} title="在线预览" onClick={() => { void openAttachment(a) }}>
                                      {a.name}
                                    </button>
                                    <button type="button" style={S.attDl} title="下载原件" onClick={() => { void downloadAttachment(a) }}>下载</button>
                                  </span>
                                ))}
                              </div>
                            ) : (m.attach > 0 ? <div style={S.emptyText}>附件还在解析入库，稍后再看</div> : null)}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </>
              ) : null}

              {detail.attachments && detail.attachments.length > 0 ? (
                <>
                  <div style={S.sect}>邮件附件（{detail.attachments.length}）<span style={S.time}>点名字预览，点「下载」存原件</span></div>
                  {detail.attachments.slice(0, 30).map(a => (
                    <div key={a.id} style={S.attRow}>
                      <button type="button" style={S.attBtn} onClick={() => { void openAttachment(a) }}>{a.name}</button>
                      <span style={S.time}>{a.size > 0 ? `${Math.round(a.size / 1024)} KB` : ''}{a.sentAt ? ` · ${a.sentAt.slice(0, 10)}` : ''}</span>
                      <span style={S.sp} />
                      <button type="button" style={S.attDl} onClick={() => { void downloadAttachment(a) }}>下载</button>
                    </div>
                  ))}
                </>
              ) : null}
              {detail.timeline && detail.timeline.length > 0 ? (
                <>
                  <div style={S.sect}>往来时间线（{detail.timeline.length}）</div>
                  {detail.timeline.slice(0, 12).map((e, i) => (
                    <div key={i} style={S.tlRow}>
                      <span style={S.tlKind}>{e.kind}</span>
                      <span style={S.tlText}>{e.text}</span>
                    </div>
                  ))}
                </>
              ) : null}

              {detail.orders && detail.orders.length > 0 ? (
                <>
                  <div style={S.sect}>订单 / 合同（{detail.orders.length}）</div>
                  {detail.orders.slice(0, 8).map(o => (
                    <div key={o.id} style={S.doc}>{o.filename}<span style={S.time}>{o.scope}</span></div>
                  ))}
                </>
              ) : null}

              <div style={S.sect}>写一条跟进</div>
              <div style={S.form}>
                <textarea
                  style={S.inputArea}
                  value={draft.content}
                  disabled={draft.saving}
                  placeholder="例如：客户要 3W 1.5mm 绝缘垫，等样品测试结果"
                  onChange={e => updateFollowup(target, { content: e.target.value, note: '' })}
                />
                <div style={S.formRow}>
                  <select style={S.select} value={draft.stage} disabled={draft.saving} onChange={e => updateFollowup(target, { stage: e.target.value })}>
                    <option value="">阶段（可选）</option>
                    <option value="初次接触">初次接触</option>
                    <option value="选型报价">选型报价</option>
                    <option value="送样">送样</option>
                    <option value="测试中">测试中</option>
                    <option value="小批试产">小批试产</option>
                    <option value="量产">量产</option>
                    <option value="流失">流失</option>
                  </select>
                  <button type="button" style={S.saveBtn} disabled={draft.saving || draft.content.trim() === ''} onClick={() => { void addFollowup() }}>
                    {draft.saving ? '保存中…' : '保存跟进'}
                  </button>
                  {draft.note === '' ? null : <span style={S.time}>{draft.note}</span>}
                </div>
              </div>

              <div style={S.sect}>跟进记录（{detail.followups.length}）</div>
              {detail.followups.length === 0 ? <div style={S.emptyText}>暂无跟进</div> : detail.followups.map((f, i) => (
                <div key={f.id ?? i} style={S.follow}>
                  <b>{f.stage ?? '跟进'}</b> {f.content ?? ''}<span style={S.time}>{f.result ?? ''}</span>
                  {f.id === undefined ? null : (
                    <button type="button" style={S.delMini} onClick={() => { void removeFollowup(f.id as number) }}>删除</button>
                  )}
                </div>
              ))}
              <div style={S.sect}>相关文档（{detail.documents.length}）</div>
              {detail.documents.length === 0 ? <div style={S.emptyText}>暂无文档</div> : detail.documents.map(d => (
                <div key={d.id} style={S.doc}>{d.filename}<span style={S.time}>{d.scope}</span></div>
              ))}
            </div>
          )}
        </div>
      </div>
      {transfer === null ? null : (
        <div
          style={S.modalScrim}
          onClick={() => { if (!transfer.busy) setTransfer(null) }}
        >
          <div style={S.modalCard} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>⇄ 归属转移</b>
              <span style={S.sp} />
              <button type="button" style={S.modalClose} onClick={() => setTransfer(null)} disabled={transfer.busy}>✕</button>
            </div>
            <div style={S.modalHint}>
              离职 / 换岗时，把「从谁」名下的客户、跟进记录、会议待办、客诉一起转给「转给谁」。
              先点「预览」看清单，确认无误再点「确认转移」。
            </div>
            <div style={S.formGrid}>
              <label style={S.field}>
                <span style={S.label}>从谁（原负责人）</span>
                <select
                  style={S.wideInput}
                  value={transfer.from}
                  onChange={e => setTransfer({ ...transfer, from: e.target.value, preview: null, note: '' })}
                >
                  <option value="">— 选择 —</option>
                  {members.map(m => <option key={m.uid} value={m.uid}>{m.name}（{m.uid}）</option>)}
                </select>
              </label>
              <label style={S.field}>
                <span style={S.label}>转给谁（新负责人）</span>
                <select
                  style={S.wideInput}
                  value={transfer.to}
                  onChange={e => setTransfer({ ...transfer, to: e.target.value, preview: null, note: '' })}
                >
                  <option value="">— 选择 —</option>
                  {members.map(m => <option key={m.uid} value={m.uid}>{m.name}（{m.uid}）</option>)}
                </select>
              </label>
            </div>
            {transfer.note === '' ? null : <div style={S.modalNote}>{transfer.note}</div>}
            {transfer.preview === null ? null : (
              <div style={S.previewBox}>
                <div style={S.previewHead}>
                  共 <b>{transfer.preview.total ?? 0}</b> 行
                  {transfer.preview.dryRun === false ? '（已落库）' : '（预览，未落库）'}
                </div>
                <table style={S.table}>
                  <thead>
                    <tr>
                      <th style={S.th}>库.表</th>
                      <th style={S.th}>口径</th>
                      <th style={S.th}>原值 → 新值</th>
                      <th style={S.thRight}>行数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(transfer.preview.changes ?? []).map((c, i) => (
                      <tr key={`${c.db ?? ''}.${c.table ?? ''}.${i}`}>
                        <td style={S.td}>{c.db}.{c.table}</td>
                        <td style={S.td}>{c.mode === 'name' ? '中文名' : '工号'}</td>
                        <td style={S.td}>
                          {c.error ? <span style={S.errText}>{c.error}</span> : `${c.old ?? ''} → ${c.new ?? ''}`}
                        </td>
                        <td style={S.tdRight}>{c.matched ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={S.modalFoot}>
              <button type="button" style={S.btnGhost} onClick={() => setTransfer(null)} disabled={transfer.busy}>
                取消
              </button>
              <span style={S.sp} />
              <button type="button" style={S.btnGhost} onClick={() => runTransfer(true)} disabled={transfer.busy}>
                预览
              </button>
              <button
                type="button"
                style={{
                  ...S.btnPrimary,
                  opacity: (transfer.busy || transfer.preview === null || transfer.preview.dryRun === false) ? 0.45 : 1,
                }}
                disabled={transfer.busy || transfer.preview === null || transfer.preview.dryRun === false}
                onClick={() => {
                  if (!window.confirm(`确认把「${transfer.from}」名下的数据全部转给「${transfer.to}」？\n\n此操作会直接写库，不可撤销（有每日备份）。`)) return
                  runTransfer(false)
                }}
              >
                确认转移
              </button>
            </div>
          </div>
        </div>
      )}
      {preview === null ? null : (
        <div style={S.modalScrim} onClick={() => { setPreview(null); setPreviewAtt(null) }}>
          <div style={S.viewCard} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>{preview.filename ?? '附件'}</b>
              {preview.size ? <span style={S.time}>{Math.round(preview.size / 1024)} KB</span> : null}
              <span style={S.sp} />
              {previewAtt === null ? null : (
                <button type="button" style={S.btnGhost} onClick={() => { void downloadAttachment(previewAtt) }}>下载</button>
              )}
              <button type="button" style={S.modalClose} onClick={() => { setPreview(null); setPreviewAtt(null) }}>✕</button>
            </div>
            <div style={S.viewBody}>
              {preview.kind === 'loading' ? <div style={S.emptyText}>加载中…</div>
                : preview.kind === 'image' ? <img src={preview.dataUrl} alt={preview.filename ?? ''} style={S.viewImg} />
                  : preview.kind === 'images' ? (
                    <div style={S.viewPages}>
                      {(preview.images ?? []).map((src, i) => (
                        <img key={i} src={src} alt={`${preview.filename ?? ''} 第 ${i + 1} 页`} style={S.viewPage} />
                      ))}
                      {preview.truncated === true ? <div style={S.emptyText}>只显示前 {preview.pages ?? 1} 页</div> : null}
                    </div>
                  )
                  : preview.kind === 'pdf' ? <iframe title="pdf-preview" src={preview.dataUrl} style={S.viewFrame} />
                    : preview.kind === 'text' ? (
                      <>
                        <pre style={S.viewText}>{preview.text}</pre>
                        {preview.truncated === true ? <div style={S.emptyText}>内容较长，只显示前一部分</div> : null}
                      </>
                    )
                      : <div style={S.emptyText}>{preview.text || preview.error || '这个格式不能在线预览，请点「下载」'}</div>}
            </div>
          </div>
        </div>
      )}
      {contactsView === null ? null : (
        <div style={S.modalScrim} onClick={() => setContactsView(null)}>
          <div style={{ ...S.modalCard, width: 'min(1120px, 100%)' }} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>📇 供应商通讯录</b>
              <span style={S.time}>{contactsView.name} · 从邮件签名与往来记录提取</span>
              <span style={S.sp} />
              {contactsView.editing ? (
                <>
                  <button type="button" style={S.btnPrimary} onClick={saveContacts} disabled={contactsView.saving}>
                    {contactsView.saving ? '保存中…' : '保存'}
                  </button>
                  <button type="button" style={S.btnGhost} onClick={cancelContactsEdit} disabled={contactsView.saving}>取消</button>
                </>
              ) : (
                <button type="button" style={S.btnGhost} onClick={startContactsEdit} disabled={contactsView.busy || contactsView.data === null}>✎ 编辑</button>
              )}
              <button type="button" style={S.modalClose} onClick={() => setContactsView(null)}>✕</button>
            </div>
            {contactsView.note === '' ? null : <div style={S.modalNote}>{contactsView.note}</div>}
            {contactsView.busy ? <div style={S.emptyText}>提取中…</div>
              : contactsView.data === null ? <div style={S.emptyText}>加载失败，请重试</div>
                : (() => {
                  const list = contactsView.data.contacts ?? []
                  if (list.length === 0) {
                    return <div style={S.emptyText}>这个客户还没提取到联系人（可能往来都是平台代发邮件，如 SRM / 系统通知）。</div>
                  }
                  const byDept: Record<string, number[]> = {}
                  list.forEach((c, i) => {
                    const d = (contactsView.editing ? contactsView.draft[i]?.department : c.department) || '其他'
                    ;(byDept[d] = byDept[d] || []).push(i)
                  })
                  const depts = Object.keys(byDept).sort((a, b) => {
                    const ia = DEPT_ORDER.indexOf(a), ib = DEPT_ORDER.indexOf(b)
                    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
                  })
                  const miss = list.filter(c => !c.phone).length
                  const totalMails = list.reduce((acc, c) => acc + (c.mails ?? 0), 0)
                  return (
                    <div style={S.contactWrap}>
                      <div style={S.statsBar}>
                        <div style={S.stat}><span style={S.statB}>{list.length}</span>位联系人</div>
                        <div style={S.stat}><span style={S.statB}>{depts.length}</span>个部门</div>
                        <div style={S.stat}><span style={S.statB}>{totalMails}</span>封往来邮件</div>
                        {miss > 0 ? <div style={{ ...S.stat, color: '#B54708', background: '#FFFAEB', borderColor: '#FEDF89' }}><span style={S.statB}>{miss}</span>位缺手机号</div> : null}
                      </div>
                      {depts.map(d => (
                        <div key={d}>
                          <div style={S.groupH}><span style={S.groupBar} />{d}<span style={S.groupN}>{byDept[d]!.length} 人</span></div>
                          <table style={S.table}>
                            <thead>
                              <tr>
                                <th style={S.th}>姓名</th>
                                <th style={S.th}>职位</th>
                                <th style={S.th}>负责事项</th>
                                <th style={S.th}>手机</th>
                                <th style={S.th}>邮箱</th>
                                <th style={S.th}>微信</th>
                                <th style={S.th}>最近往来</th>
                              </tr>
                            </thead>
                            <tbody>
                              {byDept[d]!.map(i => {
                                const c = list[i]!
                                if (contactsView.editing) {
                                  const dr = contactsView.draft[i]!
                                  return (
                                    <tr key={i}>
                                      <td style={S.td}><div style={S.who}><span style={S.avatar}>{(dr.name || '?').trim().charAt(0).toUpperCase()}</span><input style={S.wideInput} value={dr.name} onChange={e => updateContactDraft(i, 'name', e.target.value)} /></div><div style={S.time}>{c.email}</div></td>
                                      <td style={S.td}><input style={S.wideInput} value={dr.department} onChange={e => updateContactDraft(i, 'department', e.target.value)} placeholder="部门" /></td>
                                      <td style={S.td}><input style={S.wideInput} value={dr.title} onChange={e => updateContactDraft(i, 'title', e.target.value)} placeholder="职位" /></td>
                                      <td style={S.td}><input style={S.wideInput} value={dr.phone} onChange={e => updateContactDraft(i, 'phone', e.target.value)} placeholder="手机" /></td>
                                      <td style={S.td}><input style={S.wideInput} value={dr.wechat} onChange={e => updateContactDraft(i, 'wechat', e.target.value)} placeholder="微信" /></td>
                                      <td style={S.td}><input style={S.wideInput} value={dr.focus} onChange={e => updateContactDraft(i, 'focus', e.target.value)} placeholder="负责事项" /></td>
                                      <td style={S.td}>{c.lastAt ?? '—'}</td>
                                    </tr>
                                  )
                                }
                                return (
                                  <tr key={i}>
                                    <td style={S.td}><div style={S.who}><span style={S.avatar}>{(c.name || '?').trim().charAt(0).toUpperCase()}</span><b>{c.name}</b>{c.manual ? <span style={S.tagWarn}>人工</span> : null}</div><div style={S.time}>{c.email}</div></td>
                                    <td style={S.td}>{c.title ?? '—'}</td>
                                    <td style={S.td}>{c.focus ?? '—'}</td>
                                    <td style={S.td}>{c.phone ?? '待补'}</td>
                                    <td style={S.td}>{c.email}</td>
                                    <td style={S.td}>{c.wechat ?? '—'}</td>
                                    <td style={S.td}>{c.lastAt ?? '—'}</td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      ))}
                      <div style={S.footNote}><b>提取口径</b>：姓名/职位/电话/邮箱来自邮件正文末尾 10 行签名与 From/To 头；「负责事项」由往来主题与关键词归纳，不是人工录入，标「待补」的需人工补一次（点右上角「✎ 编辑」）。转发链里的代理商签名会被过滤，避免把第三方联系人算成客户。</div>
                    </div>
                  )
                })()}
          </div>
        </div>
      )}
      {historyView === null ? null : (
        <div style={S.modalScrim} onClick={() => setHistoryView(null)}>
          <div style={{ ...S.modalCard, width: 'min(860px, 100%)' }} onClick={e => e.stopPropagation()}>
            <div style={S.modalHead}>
              <b style={S.modalTitle}>🕐 时间履历</b>
              <span style={S.time}>{historyView.name} · 从首次接触至今的完整节点</span>
              <span style={S.sp} />
              <button type="button" style={S.modalClose} onClick={() => setHistoryView(null)}>✕</button>
            </div>
            {historyView.busy ? <div style={S.emptyText}>加载中…</div>
              : historyView.data === null ? <div style={S.emptyText}>加载失败，请重试</div>
                : (historyView.data.events ?? []).length === 0 ? <div style={S.emptyText}>暂无时间线</div>
                  : (
                    <div>
                      {(historyView.data.events ?? []).map((e, i) => {
                        const dot = stageDotStyle(e.stage ?? '')
                        return (
                          <div key={i} style={S.hItem}>
                            <span style={{ ...S.hDot, borderColor: dot.border, color: dot.color }}>{dot.char}</span>
                            <div style={S.hCard}>
                              <div style={S.hTop}>
                                <span style={S.hDate}>{e.at ?? ''}</span>
                                {e.stage ? <span style={stageStyle(e.stage)}>{e.stage}</span> : null}
                                {e.direction === 'out' ? <span style={S.tag}>我方发出</span> : e.direction === 'in' ? <span style={S.tag}>客户来信</span> : null}
                              </div>
                              <div style={S.hTitle}>{e.text ?? ''}</div>
                              <div style={S.hEv}>
                                {e.operator ? <span>操作人：<b>{e.operator}</b></span> : null}
                                {e.nAttach ? <span>附件：{e.nAttach} 个</span> : null}
                              </div>
                              {e.attachments && e.attachments.length > 0 ? (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                                  {e.attachments.map((a, j) => (
                                    <span key={j} style={S.attItem}>
                                      <button type="button" style={S.attBtn} onClick={() => { void openAttachment(a) }}>{a.name}</button>
                                      <button type="button" style={S.attDl} onClick={() => { void downloadAttachment(a) }}>↓</button>
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        )
                      })}
                      <div style={S.footNote}><b>节点来源</b>：邮件（收/发）、知识库文档、跟进记录、订单四路合并，按时间倒序。每个节点带依据（邮件主题），附件可点开预览 / 点 ↓ 下载。阶段取近 365 天最高阶段，不是最近一封——一封「谢谢」不会把量产打回初次接触。</div>
                    </div>
                  )}
          </div>
        </div>
      )}
    </div>
  )
}

/** 阶段 → 徽章样式（生命周期越靠后越"暖"）。 */
function stageStyle(stage: string): CSSProperties {
  const map: Record<string, { color: string; bg: string; border: string }> = {
    量产: { color: '#067647', bg: '#ECFDF3', border: '#ABEFC6' },
    小批试产: { color: '#0E7090', bg: '#ECFDFF', border: '#A5F0FC' },
    测试验证: { color: '#175CD3', bg: '#EFF8FF', border: '#B2DDFF' },
    送样: { color: '#5925DC', bg: '#F4F3FF', border: '#D9D6FE' },
    报价: { color: '#B54708', bg: '#FFFAEB', border: '#FEDF89' },
    初次接触: { color: '#475467', bg: '#F2F4F7', border: '#E4E7EC' },
  }
  const c = map[stage] ?? { color: '#667085', bg: '#F9FAFB', border: '#E4E7EC' }
  return {
    marginLeft: 6, fontSize: 10, color: c.color, background: c.bg, border: `1px solid ${c.border}`,
    borderRadius: 4, padding: '1px 5px', verticalAlign: 'middle', whiteSpace: 'nowrap',
  }
}

/** 阶段 → 时间线圆点（字符 + 颜色）。 */
function stageDotStyle(stage: string): { char: string; color: string; border: string } {
  const map: Record<string, { char: string; color: string; border: string }> = {
    量产: { char: '量', color: '#067647', border: '#067647' },
    小批试产: { char: '小', color: '#0E8F84', border: '#10B3A5' },
    测试验证: { char: '测', color: '#6938EF', border: '#7A5AF8' },
    送样: { char: '样', color: '#175CD3', border: '#2E90FA' },
    报价: { char: '价', color: '#B54708', border: '#F79009' },
    初次接触: { char: '初', color: '#475467', border: '#98A2B3' },
  }
  return map[stage] ?? { char: '•', color: '#98A2B3', border: '#D0D5DD' }
}

/** 通讯录部门分组顺序（其余归「其他」）。 */
const DEPT_ORDER = ['采购', '技术', '品质', '销售', '其他']

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  bar: {
    display: 'flex', alignItems: 'center', gap: 10, rowGap: 8, flexWrap: 'wrap',
    padding: '10px 16px', borderBottom: '1px solid #E4E7EC',
  } as CSSProperties,
  title: { fontSize: 14, whiteSpace: 'nowrap' } as CSSProperties,
  search: { flex: '1 1 180px', minWidth: 140, height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  sortSel: {
    height: 28, borderRadius: 7, border: '1px solid #E4E7EC', padding: '0 6px',
    fontSize: 12, color: '#344054', background: '#fff', cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  meta: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  body: { flex: 1, display: 'flex', minHeight: 0 } as CSSProperties,
  list: { width: 330, borderRight: '1px solid #E4E7EC', overflow: 'auto', flex: 'none' } as CSSProperties,
  row: {
    display: 'grid', gap: 3, width: '100%', padding: '10px 14px', border: 'none',
    borderBottom: '1px solid #F4F6F8', background: 'transparent', textAlign: 'left', cursor: 'pointer',
  } as CSSProperties,
  rowOn: {
    display: 'grid', gap: 3, width: '100%', padding: '10px 14px', border: 'none',
    borderBottom: '1px solid #F4F6F8', background: 'rgba(16,179,165,.08)', textAlign: 'left', cursor: 'pointer',
  } as CSSProperties,
  nm: { fontSize: 13, fontWeight: 600, color: '#101828' } as CSSProperties,
  meta2: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  detail: { flex: 1, overflow: 'auto', minWidth: 0 } as CSSProperties,
  article: { padding: '18px 22px' } as CSSProperties,
  h3: { margin: '0 0 6px', fontSize: 16 } as CSSProperties,
  sect: { margin: '18px 0 8px', fontSize: 12, fontWeight: 600, color: '#344054' } as CSSProperties,
  follow: { fontSize: 12.5, lineHeight: 1.7, borderBottom: '1px dashed #EFF2F5', padding: '6px 0' } as CSSProperties,
  doc: { fontSize: 12.5, padding: '6px 0', borderBottom: '1px dashed #EFF2F5' } as CSSProperties,
  time: { marginLeft: 10, fontSize: 11, color: '#98A2B3' } as CSSProperties,
  empty: { padding: 20, display: 'grid', gap: 10 } as CSSProperties,
  emptyTitle: { fontSize: 13, fontWeight: 600 } as CSSProperties,
  emptyText: { fontSize: 12.5, lineHeight: 1.75, color: '#667085' } as CSSProperties,
  code: { background: '#F2F4F7', borderRadius: 4, padding: '1px 5px', fontSize: 11.5, margin: '0 3px' } as CSSProperties,
  cand: { border: '1px solid #EFF2F5', borderRadius: 9, padding: '8px 10px', fontSize: 12.5 } as CSSProperties,
  candSub: { fontSize: 11, color: '#98A2B3', marginTop: 3 } as CSSProperties,
  candHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  candName: {
    flex: '1 1 auto', minWidth: 0, height: 26, borderRadius: 7, border: '1px solid #E4E7EC',
    padding: '0 8px', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
  } as CSSProperties,
  mailRow: { borderBottom: '1px dashed #EFF2F5', padding: '6px 0' } as CSSProperties,
  mailHead: { display: 'flex', alignItems: 'baseline', gap: 8 } as CSSProperties,
  mailSubject: {
    border: 'none', background: 'transparent', padding: 0, fontSize: 12.5, color: '#101828',
    cursor: 'pointer', textAlign: 'left' as const, flex: '1 1 auto', minWidth: 0,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  } as CSSProperties,
  mailWho: { fontSize: 11, color: '#667085', whiteSpace: 'nowrap' } as CSSProperties,
  mailBody: { margin: '6px 0 4px 14px', display: 'grid', gap: 6 } as CSSProperties,
  mailPre: {
    margin: 0, padding: '8px 10px', background: '#F9FAFB', border: '1px solid #F2F4F7',
    borderRadius: 8, fontSize: 12, lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
    maxHeight: 320, overflow: 'auto', fontFamily: 'inherit',
  } as CSSProperties,
  attBox: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } as CSSProperties,
  attItem: { display: 'inline-flex', alignItems: 'center', gap: 2, border: '1px solid #E4E7EC', borderRadius: 7, background: '#FBFCFD' } as CSSProperties,
  attBtn: {
    maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    border: 'none', background: 'transparent', padding: '3px 8px', fontSize: 11.5,
    color: '#344054', cursor: 'pointer', textAlign: 'left' as const,
  } as CSSProperties,
  attDl: {
    border: 'none', borderLeft: '1px solid #E4E7EC', background: 'transparent', padding: '3px 8px',
    fontSize: 11.5, color: '#0E8F84', cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  attRow: { display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', borderBottom: '1px dashed #EFF2F5' } as CSSProperties,
  viewCard: {
    width: 'min(980px, 100%)', height: 'min(86vh, 900px)', background: '#fff', borderRadius: 14,
    boxShadow: '0 24px 80px rgba(16,24,40,.3)', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8,
  } as CSSProperties,
  viewBody: { flex: 1, minHeight: 0, overflow: 'auto' } as CSSProperties,
  viewImg: { maxWidth: '100%', display: 'block', margin: '0 auto' } as CSSProperties,
  viewPages: { display: 'grid', gap: 10 } as CSSProperties,
  viewPage: { width: '100%', display: 'block' } as CSSProperties,
  viewFrame: { width: '100%', height: '100%', border: 'none' } as CSSProperties,
  insight: {
    border: '1px solid #E4E7EC', background: '#FCFDFD', borderRadius: 10,
    padding: '10px 12px', margin: '8px 0 12px', display: 'grid', gap: 8,
  } as CSSProperties,
  insightHead: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } as CSSProperties,
  insightCols: { display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)', gap: 14 } as CSSProperties,
  insightCol: { display: 'grid', gap: 4, alignContent: 'start' } as CSSProperties,
  insightLine: { fontSize: 12, color: '#344054', lineHeight: 1.6 } as CSSProperties,
  riskLine: { fontSize: 12, color: '#B54708', background: '#FFFAEB', borderRadius: 6, padding: '3px 7px' } as CSSProperties,
  actionLine: { fontSize: 12, color: '#0E8F84', lineHeight: 1.7 } as CSSProperties,
  miles: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 } as CSSProperties,
  mile: {
    fontSize: 10.5, color: '#475467', border: '1px solid #E4E7EC', background: '#fff',
    borderRadius: 999, padding: '1px 8px',
  } as CSSProperties,
  mileAt: { fontStyle: 'normal', color: '#98A2B3', marginLeft: 4 } as CSSProperties,
  viewText: {
    margin: 0, fontSize: 12.5, lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
    fontFamily: 'inherit',
  } as CSSProperties,
  profileHead: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 } as CSSProperties,
  tlRow: {
    display: 'grid', gridTemplateColumns: '42px 1fr', gap: 8, alignItems: 'baseline',
    padding: '6px 0', borderBottom: '1px dashed #EFF2F5', fontSize: 12.5,
  } as CSSProperties,
  tlKind: {
    fontSize: 10.5, color: '#0E8F84', background: '#E7F7F4',
    borderRadius: 5, padding: '1px 0', textAlign: 'center',
  } as CSSProperties,
  tlText: { color: '#344054', lineHeight: 1.6 } as CSSProperties,
  scopeWrap: { display: 'flex', gap: 4 } as CSSProperties,
  scope: {
    height: 26, padding: '0 10px', borderRadius: 999, border: '1px solid #E4E7EC',
    background: '#fff', color: '#475467', fontSize: 12, cursor: 'pointer',
  } as CSSProperties,
  scopeOn: {
    height: 26, padding: '0 10px', borderRadius: 999, border: '1px solid #10B3A5',
    background: '#E7F7F4', color: '#0E8F84', fontSize: 12, fontWeight: 600, cursor: 'pointer',
  } as CSSProperties,
  tag: {
    marginLeft: 6, fontSize: 10, color: '#0E8F84', background: '#E7F7F4',
    borderRadius: 4, padding: '1px 5px', verticalAlign: 'middle',
  } as CSSProperties,
  tagWarn: {
    marginLeft: 6, fontSize: 10, color: '#B54708', background: '#FFFAEB',
    borderRadius: 4, padding: '1px 5px', verticalAlign: 'middle',
  } as CSSProperties,
  qcBox: { border: '1px solid #FEF0C7', background: '#FFFCF5', borderRadius: 9, padding: '8px 10px', margin: '8px 0', display: 'grid', gap: 4 } as CSSProperties,
  qcChips: { display: 'flex', flexWrap: 'wrap', gap: 6 } as CSSProperties,
  form: { display: 'grid', gap: 6, marginBottom: 8 } as CSSProperties,
  inputArea: {
    width: '100%', minHeight: 60, borderRadius: 8, border: '1px solid #E4E7EC',
    padding: '8px 10px', fontSize: 12.5, fontFamily: 'inherit', resize: 'vertical' as const,
  } as CSSProperties,
  formRow: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  select: { height: 28, borderRadius: 7, border: '1px solid #E4E7EC', padding: '0 8px', fontSize: 12 } as CSSProperties,
  saveBtn: {
    height: 28, padding: '0 12px', borderRadius: 7, border: '1px solid #10B3A5',
    background: '#10B3A5', color: '#fff', fontSize: 12, cursor: 'pointer',
  } as CSSProperties,
  sp: { flex: 1 } as CSSProperties,
  headRow: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 } as CSSProperties,
  btnGhost: {
    height: 28, padding: '0 11px', borderRadius: 7, border: '1px solid #E4E7EC',
    background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  btnDanger: {
    height: 28, padding: '0 11px', borderRadius: 7, border: '1px solid #FECDCA',
    background: '#FEF3F2', color: '#B42318', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  formGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginBottom: 10 } as CSSProperties,
  field: { display: 'grid', gap: 4 } as CSSProperties,
  label: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  wideInput: {
    height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px',
    fontSize: 12.5, fontFamily: 'inherit', background: '#fff', color: '#101828', minWidth: 0,
  } as CSSProperties,
  mergeRow: { display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px' } as CSSProperties,
  delMini: {
    marginLeft: 10, border: 'none', background: 'transparent', color: '#B42318',
    fontSize: 11.5, cursor: 'pointer', padding: 0,
  } as CSSProperties,
  modalScrim: {
    position: 'fixed', inset: 0, zIndex: 9600, background: 'rgba(16,24,40,.45)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  } as CSSProperties,
  modalCard: {
    width: 'min(620px, 100%)', maxHeight: '86vh', overflow: 'auto', background: '#fff',
    borderRadius: 14, boxShadow: '0 24px 80px rgba(16,24,40,.28)', padding: '16px 20px 14px',
    display: 'grid', gap: 10,
  } as CSSProperties,
  modalHead: { display: 'flex', alignItems: 'center', gap: 8 } as CSSProperties,
  modalTitle: { fontSize: 14.5 } as CSSProperties,
  modalClose: {
    border: 'none', background: 'transparent', color: '#98A2B3', fontSize: 14,
    cursor: 'pointer', padding: 2,
  } as CSSProperties,
  modalHint: { fontSize: 12, lineHeight: 1.75, color: '#667085' } as CSSProperties,
  modalNote: {
    fontSize: 12, color: '#0E8F84', background: '#E7F7F4', borderRadius: 8, padding: '6px 10px',
  } as CSSProperties,
  previewBox: { border: '1px solid #E4E7EC', borderRadius: 9, overflow: 'hidden' } as CSSProperties,
  previewHead: {
    fontSize: 12, padding: '7px 10px', background: '#F9FAFB', borderBottom: '1px solid #E4E7EC',
  } as CSSProperties,
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 12 } as CSSProperties,
  th: {
    textAlign: 'left' as const, padding: '6px 10px', color: '#667085', fontWeight: 500,
    borderBottom: '1px solid #E4E7EC',
  } as CSSProperties,
  thRight: {
    textAlign: 'right' as const, padding: '6px 10px', color: '#667085', fontWeight: 500,
    borderBottom: '1px solid #E4E7EC',
  } as CSSProperties,
  td: { padding: '6px 10px', borderBottom: '1px solid #F4F6F8', color: '#344054' } as CSSProperties,
  tdRight: {
    padding: '6px 10px', borderBottom: '1px solid #F4F6F8',
    textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums',
  } as CSSProperties,
  errText: { color: '#B42318' } as CSSProperties,
  modalFoot: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 } as CSSProperties,
  btnPrimary: {
    height: 28, padding: '0 14px', borderRadius: 7, border: '1px solid #10B3A5',
    background: '#10B3A5', color: '#fff', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
  } as CSSProperties,
  contactTableWrap: { overflow: 'auto', maxHeight: '56vh' } as CSSProperties,
  histItem: { border: '1px solid #E4E7EC', borderRadius: 9, padding: '8px 10px', display: 'grid', gap: 4 } as CSSProperties,
  histTop: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } as CSSProperties,
  histDate: { fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums' } as CSSProperties,
  histText: { fontSize: 12.5, color: '#101828' } as CSSProperties,
  histMeta: { fontSize: 11, color: '#667085', display: 'flex', gap: 12 } as CSSProperties,
  avatar: {
    width: 26, height: 26, borderRadius: '50%', background: '#E7F7F4', color: '#0E8F84',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, flex: '0 0 26px',
  } as CSSProperties,
  who: { display: 'flex', alignItems: 'center', gap: 7 } as CSSProperties,
  statsBar: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } as CSSProperties,
  stat: {
    border: '1px solid #E4E7EC', borderRadius: 9, padding: '7px 11px',
    fontSize: 11.5, color: '#475467', background: '#FCFDFD',
  } as CSSProperties,
  statB: { fontSize: 14, color: '#101828', fontWeight: 600, marginRight: 3 } as CSSProperties,
  groupH: {
    fontSize: 12, fontWeight: 700, color: '#344054', margin: '14px 0 6px',
    display: 'flex', alignItems: 'center', gap: 8,
  } as CSSProperties,
  groupBar: { width: 3, height: 13, background: '#10B3A5', borderRadius: 2, flex: 'none' } as CSSProperties,
  groupN: { fontWeight: 400, color: '#667085', fontSize: 11 } as CSSProperties,
  footNote: {
    marginTop: 14, fontSize: 11, color: '#667085', lineHeight: 1.8,
    borderTop: '1px dashed #E4E7EC', paddingTop: 10,
  } as CSSProperties,
  contactWrap: { overflow: 'auto', maxHeight: '60vh' } as CSSProperties,
  hItem: { position: 'relative', padding: '0 0 14px 30px' } as CSSProperties,
  hDot: {
    position: 'absolute', left: 0, top: 3, width: 22, height: 22, borderRadius: '50%',
    background: '#fff', border: '2px solid #D0D5DD', display: 'flex', alignItems: 'center',
    justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#667085',
  } as CSSProperties,
  hCard: { border: '1px solid #E4E7EC', borderRadius: 10, padding: '10px 12px', background: '#fff' } as CSSProperties,
  hTop: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } as CSSProperties,
  hDate: { fontSize: 12, fontWeight: 700, fontVariantNumeric: 'tabular-nums' } as CSSProperties,
  hTitle: { fontSize: 12.5, color: '#101828', marginTop: 4 } as CSSProperties,
  hEv: {
    fontSize: 11, color: '#667085', marginTop: 6, paddingTop: 6,
    borderTop: '1px dashed #EFF2F5', display: 'flex', gap: 12, flexWrap: 'wrap',
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
