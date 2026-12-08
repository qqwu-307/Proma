/**
 * 统一待办：把四条线汇成一页 —— 会议动作 / 客户跟进 / 待回复邮件 / 未闭环客诉。
 * 一屏看完，点一下就能跳到对应面板处理（邮件跳过去还会自动展开回复草稿）。
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'
import { openCustomer, openMail } from '../lib/navigation'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface MeetingTodo {
  id: number
  text: string
  owner: string
  due: string
  meetingId: string
  meeting: string
}

interface CustomerTodo {
  name: string
  short: string
  owner: string
  level: string
  lastFollow: number
  days: number
  nextFollow: string
  overdue: boolean
}

interface MailTodo {
  uid: number
  subject: string
  from: string
  fromEmail: string
  date: string
  seen: boolean
  abnormal: boolean
  internal: boolean
}

interface QualityTodo {
  kind: string
  title: string
  customer: string
  model: string
  issue: string
  date: string
  desc: string
  docId: string
}

interface Payload {
  meeting: MeetingTodo[]
  customer: CustomerTodo[]
  mail: MailTodo[]
  quality: QualityTodo[]
  counts: Record<string, number>
  notes: Record<string, string>
}

type Src = 'all' | 'meeting' | 'customer' | 'mail' | 'quality'

const EMPTY: Payload = { meeting: [], customer: [], mail: [], quality: [], counts: {}, notes: {} }

export function TodoPane(): ReactNode {
  const [data, setData] = useState<Payload>(EMPTY)
  const [src, setSrc] = useState<Src>('all')
  const [busy, setBusy] = useState(true)
  const [note, setNote] = useState('')
  const [hideInternal, setHideInternal] = useState(false)
  const [pv, setPv] = useState<{
    title: string; kind: string
    text: string | undefined; dataUrl: string | undefined; images: string[] | undefined
  } | null>(null)

  const load = useCallback((): void => {
    setBusy(true)
    fetch(`${API}/todos/all`, { headers: { Authorization: `Bearer ${readToken()}` } })
      .then(r => r.json())
      .then((d: Payload & { error?: string }) => {
        if (d.error !== undefined) { setNote(d.error); return }
        setData({
          meeting: Array.isArray(d.meeting) ? d.meeting : [],
          customer: Array.isArray(d.customer) ? d.customer : [],
          mail: Array.isArray(d.mail) ? d.mail : [],
          quality: Array.isArray(d.quality) ? d.quality : [],
          counts: d.counts ?? {},
          notes: d.notes ?? {},
        })
        setNote('')
      })
      .catch((e: unknown) => setNote(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }, [])

  useEffect(load, [load])

  const mails = useMemo(
    () => (hideInternal ? data.mail.filter(m => !m.internal) : data.mail),
    [data.mail, hideInternal])

  const counts = {
    all: data.meeting.length + data.customer.length + mails.length + data.quality.length,
    meeting: data.meeting.length,
    customer: data.customer.length,
    mail: mails.length,
    quality: data.quality.length,
  }

  const doneMeeting = (id: number, done: boolean): void => {
    setData(prev => ({ ...prev, meeting: prev.meeting.filter(x => x.id !== id) }))
    fetch(`${API}/meeting/todos/toggle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, done }),
    }).then(() => load()).catch(() => load())
  }

  const openDoc = async (id: string, title: string): Promise<void> => {
    if (id === '') return
    try {
      const r = await fetch(`${API}/quality/doc?id=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${readToken()}` },
      })
      const d = await r.json() as { kind?: string; text?: string; dataUrl?: string; images?: string[]; error?: string }
      if (d.error !== undefined) { setNote(d.error); return }
      setPv({ title, kind: d.kind ?? 'unsupported', text: d.text, dataUrl: d.dataUrl, images: d.images })
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const show = (s: Src): boolean => src === 'all' || src === s
  const notes = Object.entries(data.notes).filter(([, v]) => v !== '')

  return (
    <div style={S.root}>
      <div style={S.bar}>
        <b style={S.title}>统一待办</b>
        <span style={S.meta}>{busy ? '读取中…' : `${counts.all} 项待处理`}</span>
        <span style={S.spacer} />
        <label style={S.check}>
          <input type="checkbox" checked={hideInternal} onChange={e => setHideInternal(e.target.checked)} />
          隐藏内部邮件
        </label>
        <button type="button" style={S.ghost} onClick={load}>刷新</button>
      </div>

      <div style={S.stats}>
        <Stat label="会议动作" value={counts.meeting} tone="#0E8F84" onClick={() => setSrc('meeting')} />
        <Stat label="客户跟进" value={counts.customer} tone="#B54708" onClick={() => setSrc('customer')} />
        <Stat label="待回复邮件" value={counts.mail} tone="#175CD3" onClick={() => setSrc('mail')} />
        <Stat label="未闭环客诉" value={counts.quality} tone="#B42318" onClick={() => setSrc('quality')} />
      </div>

      <div style={S.chips}>
        {([['all', '全部'], ['meeting', '会议'], ['customer', '客户'], ['mail', '邮件'], ['quality', '客诉']] as Array<[Src, string]>).map(([k, label]) => (
          <button key={k} type="button" style={src === k ? { ...S.chip, ...S.chipOn } : S.chip} onClick={() => setSrc(k)}>
            {label} {counts[k]}
          </button>
        ))}
      </div>

      <div style={S.body}>
        {note !== '' ? <div style={S.warn}>{note}</div> : null}
        {!busy && counts.all === 0 ? (
          <div style={S.empty}>当前没有待办。会议里拆出的动作、超期未跟进的客户、待回复的邮件会出现在这里。</div>
        ) : null}

        {show('meeting') && data.meeting.map(t => (
          <div key={`m-${t.id}`} style={S.row}>
            <span style={{ ...S.tag, background: '#E7F7F4', color: '#0E8F84' }}>会议</span>
            <button type="button" style={S.tick} title="标记完成" onClick={() => doneMeeting(t.id, true)}>○</button>
            <span style={S.text} title={t.text}>{t.text}</span>
            {t.owner !== '' ? <span style={S.lv}>{t.owner}</span> : null}
            <span style={S.sub}>{t.meeting !== '' ? t.meeting : t.meetingId}</span>
            {t.due !== '' ? <span style={S.date}>截止 {t.due}</span> : null}
          </div>
        ))}

        {show('customer') && data.customer.map(c => (
          <div key={`c-${c.name}`} style={S.row}>
            <span style={{ ...S.tag, background: '#FEF6EE', color: '#B54708' }}>客户</span>
            <span style={S.text} title={c.name}>
              {c.name}
              {c.level !== '' ? <span style={S.lv}>{c.level}</span> : null}
            </span>
            <span style={S.sub}>
              {c.days < 0 ? '从未跟进' : `${c.days} 天未跟进`}
              {c.overdue ? ' · 计划已到期' : ''}
            </span>
            <button type="button" style={S.link} onClick={() => openCustomer(c.name)}>去跟进</button>
          </div>
        ))}

        {show('mail') && mails.map(m => (
          <div key={`e-${m.uid}`} style={S.row}>
            <span style={{ ...S.tag, background: '#EFF8FF', color: '#175CD3' }}>{m.abnormal ? '异常邮件' : '邮件'}</span>
            <span style={S.text} title={m.subject}>
              {m.internal ? <span style={S.lv}>内部</span> : null}
              {m.subject}
            </span>
            <span style={S.sub} title={m.from}>{shortAddr(m.fromEmail)}</span>
            <span style={S.date}>{m.date.slice(5, 10)}</span>
            <button type="button" style={S.link} onClick={() => openMail(m.uid, true)}>打开并回复</button>
          </div>
        ))}

        {show('quality') && data.quality.map(t => (
          <div key={`q-${t.date}-${t.issue}-${t.model}`} style={S.row}>
            <span style={{ ...S.tag, background: '#FEF3F2', color: '#B42318' }}>客诉</span>
            <span style={S.text} title={t.desc}>{t.title}</span>
            <span style={S.date}>{t.date}</span>
            {t.customer !== '' ? <button type="button" style={S.link} onClick={() => openCustomer(t.customer)}>看客户</button> : null}
            {t.docId !== '' ? <button type="button" style={S.ghost} onClick={() => { void openDoc(t.docId, `异常原件 · ${t.date}`) }}>原件</button> : null}
          </div>
        ))}

        {notes.length > 0 ? (
          <div style={S.foot}>
            {notes.map(([k, v]) => <span key={k}>{srcName(k)}：{noteText(v)}</span>)}
          </div>
        ) : null}
      </div>

      {pv === null ? null : (
        <div style={S.mask} onClick={() => setPv(null)}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <div style={S.cardHead}>
              <b>{pv.title}</b>
              <button type="button" style={S.ghost} onClick={() => setPv(null)}>关闭</button>
            </div>
            {pv.kind === 'image' && pv.dataUrl !== undefined ? <img src={pv.dataUrl} alt={pv.title} style={S.img} /> : null}
            {pv.kind === 'images' ? (pv.images ?? []).map((u, i) => <img key={i} src={u} alt={`${pv.title} ${i + 1}`} style={S.img} />) : null}
            {pv.kind === 'text' ? <pre style={S.pre}>{pv.text ?? ''}</pre> : null}
            {pv.kind === 'unsupported' ? <div style={S.meta}>{pv.text ?? '这种格式不能预览'}</div> : null}
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, tone, onClick }: { label: string; value: number; tone: string; onClick: () => void }): ReactNode {
  return (
    <button type="button" style={S.stat} onClick={onClick}>
      <span style={{ ...S.statVal, color: tone }}>{value}</span>
      <span style={S.meta}>{label}</span>
    </button>
  )
}

function shortAddr(addr: string): string {
  const at = addr.indexOf('@')
  if (at <= 0) return addr
  return addr.slice(0, at).length > 18 ? addr.slice(0, at).slice(0, 18) + '…' : addr.slice(0, at)
}

function srcName(k: string): string {
  const map: Record<string, string> = { meeting: '会议', customer: '客户', mail: '邮件', quality: '客诉' }
  return map[k] ?? k
}

function noteText(v: string): string {
  if (v === 'no_account' || v.includes('no_account')) return '还没绑定邮箱，绑定后待回复邮件会自动出现在这里'
  if (v.includes('no such table')) return '还没有数据表，先从对应面板导入一次'
  return v
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', background: '#fff' } as CSSProperties,
  bar: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', borderBottom: '1px solid #EAECF0' } as CSSProperties,
  title: { fontSize: 14, color: '#101828' } as CSSProperties,
  meta: { fontSize: 11.5, color: '#667085' } as CSSProperties,
  spacer: { flex: 1 } as CSSProperties,
  check: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#475467', cursor: 'pointer' } as CSSProperties,
  ghost: { border: '1px solid #D0D5DD', background: '#fff', borderRadius: 6, fontSize: 11.5, padding: '3px 10px', cursor: 'pointer', color: '#344054' } as CSSProperties,
  stats: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, padding: '12px 18px 4px' } as CSSProperties,
  stat: { display: 'grid', gap: 2, border: '1px solid #EAECF0', borderRadius: 10, padding: '9px 12px', background: '#FCFCFD', cursor: 'pointer', textAlign: 'left' } as CSSProperties,
  statVal: { fontSize: 20, fontWeight: 650, lineHeight: 1.2 } as CSSProperties,
  chips: { display: 'flex', gap: 6, padding: '10px 18px 0', flexWrap: 'wrap' } as CSSProperties,
  chip: { border: '1px solid #EAECF0', background: '#fff', color: '#475467', borderRadius: 999, fontSize: 11.5, padding: '4px 11px', cursor: 'pointer' } as CSSProperties,
  chipOn: { border: '1px solid #10B3A5', background: '#E7F7F4', color: '#0E8F84', fontWeight: 600 } as CSSProperties,
  body: { flex: 1, overflow: 'auto', padding: '10px 18px 18px', display: 'grid', gap: 2, alignContent: 'start' } as CSSProperties,
  row: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid #F2F4F7' } as CSSProperties,
  tag: { fontSize: 10.5, borderRadius: 4, padding: '1px 6px', flexShrink: 0 } as CSSProperties,
  tick: { border: 'none', background: 'none', cursor: 'pointer', fontSize: 14, color: '#98A2B3', lineHeight: 1, padding: 0 } as CSSProperties,
  text: { fontSize: 12.5, color: '#344054', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  sub: { fontSize: 11, color: '#98A2B3', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  date: { fontSize: 11, color: '#98A2B3', flexShrink: 0 } as CSSProperties,
  lv: { fontSize: 10, background: '#F2F4F7', color: '#667085', borderRadius: 4, padding: '0 5px', marginLeft: 6 } as CSSProperties,
  link: { border: '1px solid #10B3A5', background: '#fff', color: '#0E8F84', borderRadius: 6, fontSize: 11, padding: '2px 8px', cursor: 'pointer', flexShrink: 0 } as CSSProperties,
  warn: { fontSize: 11.5, color: '#B54708', background: '#FFFAEB', border: '1px solid #FEDF89', borderRadius: 8, padding: '6px 10px' } as CSSProperties,
  empty: { fontSize: 12, color: '#98A2B3', padding: '18px 0' } as CSSProperties,
  foot: { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: '#98A2B3', paddingTop: 10 } as CSSProperties,
  cardHead: { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' } as CSSProperties,
  mask: { position: 'fixed', inset: 0, background: 'rgba(16,24,40,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 } as CSSProperties,
  modal: { width: 'min(880px, 88vw)', maxHeight: '82vh', overflow: 'auto', background: '#fff', borderRadius: 12, padding: 14, display: 'grid', gap: 8 } as CSSProperties,
  img: { maxWidth: '100%', borderRadius: 8, border: '1px solid #EAECF0' } as CSSProperties,
  pre: { margin: 0, fontSize: 11.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', background: '#FBFCFD', padding: 10, borderRadius: 8, maxHeight: '64vh', overflow: 'auto' } as CSSProperties,
} satisfies Record<string, CSSProperties>
