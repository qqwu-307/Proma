/**
 * Notes pane: a lightweight Obsidian viewer/editor backed by the server's
 * Vault REST. Reads and writes the same Markdown files Obsidian opens, so the
 * two never diverge — the pane just saves you switching apps.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { readToken } from '../lib/auth'
import { pickDirectory } from '../lib/open'
import { Markdown } from '../Markdown'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

interface Item { readonly kind: 'dir' | 'note'; readonly name: string; readonly path: string }

/**
 * Directory tree + reader/editor.
 * @returns the pane content.
 */
export function NotesPane(): ReactNode {
  const [cwd, setCwd] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [path, setPath] = useState('')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [note, setNote] = useState('')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Array<{ path: string; line: number; text: string }>>([])
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [vaults, setVaults] = useState<Array<{ id: string; name: string }>>([])
  const [vault, setVault] = useState(() => localStorage.getItem('glpoly.vault') ?? '')
  const [adding, setAdding] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [newName, setNewName] = useState('')

  const token = (): string => readToken()
  const auth = (): { headers: Record<string, string> } => ({ headers: { Authorization: `Bearer ${token()}` } })

  const loadDir = (dir: string): void => {
    fetch(`${API}/notes?path=${encodeURIComponent(dir)}&vault=${encodeURIComponent(vault)}`, auth())
      .then(r => r.json())
      .then((d: { items?: Item[] }) => { setItems(d.items ?? []); setCwd(dir) })
      .catch(() => setItems([]))
  }
  const loadVaults = (): void => {
    fetch(`${API}/notes/vaults`, auth()).then(r => r.json())
      .then((d: { vaults?: Array<{ id: string; name: string }> }) => {
        const list = d.vaults ?? []
        setVaults(list)
        if (vault === '' && list.length > 0) setVault(list[0]!.id)
      }).catch(() => setVaults([]))
  }
  useEffect(loadVaults, [])

  useEffect(() => {
    if (vault !== '') { setPath(''); setText(''); loadDir('') }
  }, [vault])

  // 全局搜索 Ctrl+K 选中一条笔记时，把路径交给这里直接打开。
  useEffect(() => {
    let target = ''
    try {
      target = localStorage.getItem('glpoly.note.open') ?? ''
      if (target !== '') localStorage.removeItem('glpoly.note.open')
    } catch { target = '' }
    if (target !== '') window.setTimeout(() => openNote(target), 300)
  }, [])

  const openNote = (p: string): void => {
    fetch(`${API}/notes/read?path=${encodeURIComponent(p)}&vault=${encodeURIComponent(vault)}`, auth())
      .then(r => r.json())
      .then((d: { content?: string }) => { setPath(p); setText(d.content ?? ''); setEditing(false); setNote('') })
      .catch(() => setNote('读取失败'))
  }

  const save = (): void => {
    fetch(`${API}/notes/write`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content: draft }),
    }).then(r => r.json()).then((d: { ok?: boolean; error?: string }) => {
      if (d.ok) { setText(draft); setEditing(false); setNote('已保存') }
      else setNote(String(d.error ?? '保存失败'))
    }).catch(e => setNote(String(e)))
  }

  const createNote = (title: string): void => {
    if (title.trim() === '') return
    setCreating(false)
    const rel = `${cwd === '' ? '' : cwd + '/'}${title.trim()}.md`
    fetch(`${API}/notes/write`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: rel, content: `# ${title.trim()}\n\n`, vault }),
    }).then(r => r.json()).then((d: { ok?: boolean; error?: string }) => {
      if (d.ok) { loadDir(cwd); setPath(rel); setText(`# ${title.trim()}\n\n`); setEditing(true); setNote('已新建') }
      else setNote(String(d.error ?? '新建失败'))
    }).catch(e => setNote(String(e)))
  }

  /**
   * 添加一个 Vault：手填路径优先，留空时弹系统目录选择器。
   * @param path - 用户手填的目录（可选）。
   * @param vaultName - 显示名（可选，默认取目录名）。
   */
  const addVault = async (path?: string, vaultName?: string): Promise<void> => {
    const picked = path !== undefined && path.trim() !== '' ? path.trim() : await pickDirectory()
    if (picked === undefined || picked === '') { setNote('已取消'); return }
    // Windows 路径转成服务端可读的 WSL 路径（D:\x -> /mnt/d/x）
    const serverPath = picked.replace(/^([A-Za-z]):[\\/]/, (_m: string, drive: string) => `/mnt/${drive.toLowerCase()}/`).replace(/\\/g, '/')
    const name = (vaultName !== undefined && vaultName.trim() !== '') ? vaultName.trim() : (picked.split(/[\\/]/).filter(Boolean).pop() ?? 'Vault')
    setNote('添加中…')
    fetch(`${API}/notes/vaults/add`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, path: serverPath }),
    }).then(r => r.json()).then((d: { ok?: boolean; id?: string; error?: string }) => {
      if (d.ok) {
        setNote(`已添加：${name}`)
        setAdding(false); setNewPath(''); setNewName('')
        loadVaults()
        if (d.id) { setVault(d.id); localStorage.setItem('glpoly.vault', d.id) }
      } else setNote(String(d.error ?? '添加失败'))
    }).catch(e => setNote(String(e)))
  }

  const openByName = (name: string): void => {
    fetch(`${API}/notes/find?name=${encodeURIComponent(name)}&vault=${encodeURIComponent(vault)}`, auth())
      .then(r => r.json())
      .then((d: { path?: string; found?: boolean }) => {
        if (d.found && d.path) openNote(d.path)
        else setNote(`没找到笔记「${name}」`)
      })
      .catch(() => setNote('查找失败'))
  }

  const search = (term: string): void => {
    setQ(term)
    if (term.trim().length < 2) { setHits([]); return }
    fetch(`${API}/notes/search?q=${encodeURIComponent(term.trim())}&vault=${encodeURIComponent(vault)}`, auth())
      .then(r => r.json())
      .then((d: { hits?: Array<{ path: string; line: number; text: string }> }) => setHits(d.hits ?? []))
      .catch(() => setHits([]))
  }

  return (
    <div style={S.root}>
      <div style={S.bar}>
        <b style={S.title}>笔记</b>
        <select
          style={S.vault}
          value={vault}
          onChange={e => { setVault(e.target.value); localStorage.setItem('glpoly.vault', e.target.value) }}
        >
          {vaults.length === 0 ? <option value="">Vault</option> : null}
          {vaults.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        {adding ? (
          <>
            <input style={S.newInput} autoFocus value={newName} placeholder="名称（可空）" onChange={e => setNewName(e.target.value)} />
            <input
              style={S.newInput}
              value={newPath}
              placeholder="目录，如 D:\Obsidian\新库 或 /mnt/d/Obsidian/新库"
              onChange={e => setNewPath(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') addVault(newPath, newName)
                if (e.key === 'Escape') { setAdding(false); setNewPath(''); setNewName('') }
              }}
            />
            <button type="button" style={S.btn} onClick={() => addVault(newPath, newName)}>添加</button>
          </>
        ) : (
          <button type="button" style={S.btnGhost} onClick={() => { setAdding(true); setNewPath(''); setNewName('') }}>＋ Vault</button>
        )}
        <input style={S.search} value={q} placeholder="搜笔记内容…" onChange={e => search(e.target.value)} />
        {creating ? (
          <>
            <input
              style={S.newInput}
              autoFocus
              value={title}
              placeholder="笔记标题，回车创建"
              onChange={e => setTitle(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') createNote(title)
                if (e.key === 'Escape') { setCreating(false); setTitle('') }
              }}
            />
            <button type="button" style={S.btn} onClick={() => createNote(title)}>建</button>
          </>
        ) : (
          <button type="button" style={S.btn} onClick={() => { setCreating(true); setTitle('') }}>＋ 新建</button>
        )}
        <span style={S.meta}>{path !== '' ? path : '个人知识库'}</span>
      </div>
      <div style={S.body}>
        <div style={S.list}>
          {cwd !== '' ? (
            <button type="button" style={S.up} onClick={() => loadDir(cwd.includes('/') ? cwd.split('/').slice(0, -1).join('/') : '')}>
              ‹ 上一级
            </button>
          ) : null}
          {q.trim().length >= 2 ? (
            hits.length === 0 ? <div style={S.empty}>没有匹配</div> : hits.map((h, i) => (
              <button key={i} type="button" style={S.hit} onClick={() => openNote(h.path)}>
                <span style={S.hitPath}>{h.path}:{h.line}</span>
                <span style={S.hitText}>{h.text}</span>
              </button>
            ))
          ) : items.map(it => (
            <button
              key={it.path}
              type="button"
              style={it.path === path ? S.itemOn : S.item}
              onClick={() => (it.kind === 'dir' ? loadDir(it.path) : openNote(it.path))}
            >
              <span style={S.icon}>{it.kind === 'dir' ? '▸' : '·'}</span>
              {it.name}
            </button>
          ))}
          {items.length === 0 && q.trim().length < 2 ? <div style={S.empty}>这个目录还没有笔记</div> : null}
        </div>

        <div style={S.reader}>
          {path === '' ? <div style={S.empty}>选一篇笔记查看；会议纪要写入后也会出现在这里</div> : (
            <>
              <div style={S.readHead}>
                <b style={S.readPath}>{path}</b>
                {note !== '' ? <span style={S.note}>{note}</span> : null}
                <span style={S.sp} />
                {editing ? (
                  <>
                    <button type="button" style={S.btnGhost} onClick={() => { setEditing(false); setDraft('') }}>取消</button>
                    <button type="button" style={S.btn} onClick={save}>保存</button>
                  </>
                ) : (
                  <button type="button" style={S.btn} onClick={() => { setDraft(text); setEditing(true) }}>编辑</button>
                )}
              </div>
              {editing ? (
                <textarea style={S.editor} value={draft} onChange={e => setDraft(e.target.value)} />
              ) : (
                <div style={S.mdWrap}>
                  <Markdown text={text} handlers={{ onOpenNote: openByName, token }} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  bar: {
    display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px',
    borderBottom: '1px solid #E4E7EC', flexWrap: 'wrap', rowGap: 8,
  } as CSSProperties,
  title: { fontSize: 14, whiteSpace: 'nowrap', flex: 'none' } as CSSProperties,
  vault: {
    height: 30, flex: 'none', maxWidth: 140, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 8px',
    fontSize: 12.5, color: '#344054', background: '#fff', cursor: 'pointer',
  } as CSSProperties,
  search: { flex: '0 1 240px', height: 30, borderRadius: 8, border: '1px solid #E4E7EC', padding: '0 10px', fontSize: 12.5 } as CSSProperties,
  meta: { fontSize: 11.5, color: '#98A2B3', marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  body: { flex: 1, display: 'flex', minHeight: 0 } as CSSProperties,
  list: { width: 280, borderRight: '1px solid #E4E7EC', overflow: 'auto', flex: 'none', padding: 6 } as CSSProperties,
  item: {
    display: 'flex', gap: 6, alignItems: 'center', width: '100%', padding: '7px 8px',
    border: 'none', background: 'transparent', fontSize: 12.5, color: '#344054',
    textAlign: 'left', cursor: 'pointer', borderRadius: 7,
  } as CSSProperties,
  itemOn: {
    display: 'flex', gap: 6, alignItems: 'center', width: '100%', padding: '7px 8px',
    border: 'none', background: 'rgba(16,179,165,.10)', fontSize: 12.5, color: '#0E8F84',
    fontWeight: 600, textAlign: 'left', cursor: 'pointer', borderRadius: 7,
  } as CSSProperties,
  icon: { width: 12, color: '#98A2B3' } as CSSProperties,
  up: {
    width: '100%', textAlign: 'left', border: 'none', background: 'transparent',
    padding: '6px 8px', fontSize: 11.5, color: '#667085', cursor: 'pointer',
  } as CSSProperties,
  hit: {
    display: 'grid', gap: 2, width: '100%', padding: '7px 8px', border: 'none',
    background: 'transparent', textAlign: 'left', cursor: 'pointer', borderRadius: 7,
  } as CSSProperties,
  hitPath: { fontSize: 10.5, color: '#98A2B3' } as CSSProperties,
  hitText: { fontSize: 12, color: '#344054', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as CSSProperties,
  reader: { flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 } as CSSProperties,
  readHead: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid #EFF2F5' } as CSSProperties,
  readPath: { fontSize: 12.5 } as CSSProperties,
  note: { fontSize: 11.5, color: '#0E8F84' } as CSSProperties,
  sp: { flex: 1 } as CSSProperties,
  newInput: {
    height: 28, width: 150, flex: 'none', borderRadius: 7, border: '1px solid #10B3A5',
    padding: '0 9px', fontSize: 12.5, outline: 'none',
  } as CSSProperties,
  btn: {
    height: 26, padding: '0 11px', borderRadius: 7, border: 'none',
    background: '#10B3A5', color: '#fff', fontSize: 12, cursor: 'pointer',
    whiteSpace: 'nowrap', flex: 'none',
  } as CSSProperties,
  btnGhost: {
    height: 26, padding: '0 11px', borderRadius: 7, border: '1px solid #E4E7EC',
    background: '#fff', color: '#344054', fontSize: 12, cursor: 'pointer',
    whiteSpace: 'nowrap', flex: 'none',
  } as CSSProperties,
  mdWrap: { flex: 1, overflow: 'auto', padding: '4px 20px 20px' } as CSSProperties,
  editor: {
    flex: 1, margin: 0, padding: '14px 18px', border: 'none', outline: 'none',
    resize: 'none', fontSize: 12.5, lineHeight: 1.85, fontFamily: 'inherit',
  } as CSSProperties,
  empty: { padding: 18, fontSize: 12.5, color: '#667085' } as CSSProperties,
} satisfies Record<string, CSSProperties>
