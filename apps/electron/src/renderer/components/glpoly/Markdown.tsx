/**
 * Minimal Markdown renderer for note previews.
 *
 * Covers what notes actually use: headings, bold/italic/inline code, fenced
 * code, lists, blockquotes, tables, links, Obsidian wikilinks and embeds.
 * Built on React elements — never injects raw HTML — so a note cannot run
 * script inside the client.
 */
import type { CSSProperties, ReactNode } from 'react'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

/** Callbacks the preview needs from its host. */
export interface MdHandlers {
  readonly onOpenNote?: (name: string) => void
  readonly token?: () => string
}

/** Render inline spans: bold, italic, code, links, wikilinks, images. */
function inline(text: string, h: MdHandlers, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(!?)\[\[([^\]]+)\]\]|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)|!\[([^\]]*)\]\(([^)]+)\)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${keyBase}-${i++}`
    if (m[1] === '!' && m[2] !== undefined) {
      // ![[附件]] —— 图片内嵌
      const name = m[2]!.split('|')[0]!.trim()
      out.push(<img key={k} src={assetUrl(name, h)} alt={name} style={S.img} />)
    } else if (m[2] !== undefined) {
      // [[笔记名]] 或 [[笔记名|显示名]]
      const [target, label] = m[2]!.split('|')
      out.push(
        <button key={k} type="button" style={S.wiki} onClick={() => h.onOpenNote?.(target!.trim())}>
          {label?.trim() || target!.trim()}
        </button>,
      )
    } else if (m[3] !== undefined) {
      out.push(<strong key={k}>{m[3]}</strong>)
    } else if (m[4] !== undefined) {
      out.push(<code key={k} style={S.code}>{m[4]}</code>)
    } else if (m[5] !== undefined) {
      out.push(<em key={k}>{m[5]}</em>)
    } else if (m[6] !== undefined) {
      out.push(<a key={k} href={m[7]} target="_blank" rel="noreferrer" style={S.link}>{m[6]}</a>)
    } else if (m[8] !== undefined) {
      out.push(<img key={k} src={assetUrl(m[9] ?? '', h)} alt={m[8]} style={S.img} />)
    }
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** Absolute URL for an attachment inside the Vault. */
function assetUrl(path: string, h: MdHandlers): string {
  const p = path.trim().replace(/^\.\//, '')
  return `${API}/notes/asset?path=${encodeURIComponent(p)}`
}

/**
 * Render one Markdown document.
 * @param props - source text plus link handlers.
 * @returns the rendered blocks.
 */
export function Markdown({ text, handlers }: { text: string; handlers: MdHandlers }): ReactNode {
  const lines = text.split(/\r?\n/)
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0

  while (i < lines.length) {
    const line = lines[i]!

    // frontmatter
    if (i === 0 && line.trim() === '---') {
      const end = lines.findIndex((l, idx) => idx > 0 && l.trim() === '---')
      if (end > 0) {
        blocks.push(
          <pre key={`fm-${key++}`} style={S.front}>{lines.slice(1, end).join('\n')}</pre>,
        )
        i = end + 1
        continue
      }
    }

    // fenced code
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim()
      const buf: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i]!)) { buf.push(lines[i]!); i++ }
      i++
      blocks.push(
        <pre key={`code-${key++}`} style={S.codeBlock}>
          {lang !== '' ? <span style={S.lang}>{lang}</span> : null}
          {buf.join('\n')}
        </pre>,
      )
      continue
    }

    // heading
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h !== null) {
      const level = h[1]!.length
      const size = [22, 19, 16.5, 15, 14, 13.5][level - 1]!
      blocks.push(
        <div key={`h-${key++}`} style={{ ...S.heading, fontSize: size }}>
          {inline(h[2]!, handlers, `h${key}`)}
        </div>,
      )
      i++
      continue
    }

    // blockquote
    if (/^>\s?/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i]!)) { buf.push(lines[i]!.replace(/^>\s?/, '')); i++ }
      blocks.push(
        <blockquote key={`q-${key++}`} style={S.quote}>{inline(buf.join(' '), handlers, `q${key}`)}</blockquote>,
      )
      continue
    }

    // table
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1]!)) {
      const head = line.split('|').slice(1, -1).map(c => c.trim())
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\|/.test(lines[i]!)) {
        rows.push(lines[i]!.split('|').slice(1, -1).map(c => c.trim()))
        i++
      }
      blocks.push(
        <table key={`t-${key++}`} style={S.table}>
          <thead><tr>{head.map((c, ci) => <th key={ci} style={S.th}>{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>{r.map((c, ci) => <td key={ci} style={S.td}>{inline(c, handlers, `t${key}-${ri}-${ci}`)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      )
      continue
    }

    // list
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      const ordered = /^\s*\d+\.\s+/.test(line)
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]!) || /^\s*\d+\.\s+/.test(lines[i]!))) {
        items.push(lines[i]!.replace(/^\s*([-*+]|\d+\.)\s+/, ''))
        i++
      }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(
        <Tag key={`l-${key++}`} style={S.list}>
          {items.map((it, ii) => <li key={ii} style={S.li}>{inline(it, handlers, `l${key}-${ii}`)}</li>)}
        </Tag>,
      )
      continue
    }

    // blank
    if (line.trim() === '') { i++; continue }

    // paragraph
    const buf: string[] = []
    while (i < lines.length && lines[i]!.trim() !== '' && !/^(#{1,6}\s|>|\||```|\s*[-*+]\s|\s*\d+\.\s)/.test(lines[i]!)) {
      buf.push(lines[i]!)
      i++
    }
    blocks.push(<p key={`p-${key++}`} style={S.p}>{inline(buf.join(' '), handlers, `p${key}`)}</p>)
  }
  return <div>{blocks}</div>
}

const S = {
  heading: { fontWeight: 700, margin: '16px 0 6px', color: '#101828', lineHeight: 1.4 } as CSSProperties,
  p: { margin: '7px 0', lineHeight: 1.85, fontSize: 13, color: '#344054' } as CSSProperties,
  list: { margin: '7px 0', paddingLeft: 22, lineHeight: 1.85, fontSize: 13, color: '#344054' } as CSSProperties,
  li: { margin: '2px 0' } as CSSProperties,
  quote: {
    margin: '8px 0', padding: '6px 12px', borderLeft: '3px solid #10B3A5',
    background: '#F8FCFB', color: '#475467', fontSize: 12.5, lineHeight: 1.8,
  } as CSSProperties,
  code: {
    background: '#F2F4F7', borderRadius: 4, padding: '1px 5px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12,
  } as CSSProperties,
  codeBlock: {
    background: '#0F172A', color: '#E2E8F0', borderRadius: 9, padding: '12px 14px',
    fontSize: 12, lineHeight: 1.7, overflow: 'auto', position: 'relative',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', margin: '8px 0',
  } as CSSProperties,
  lang: {
    position: 'absolute', top: 6, right: 10, fontSize: 10, color: '#64748B',
  } as CSSProperties,
  table: { borderCollapse: 'collapse', margin: '8px 0', fontSize: 12.5, width: '100%' } as CSSProperties,
  th: {
    textAlign: 'left', padding: '6px 10px', background: '#FBFCFD',
    border: '1px solid #E4E7EC', color: '#475467', fontWeight: 600,
  } as CSSProperties,
  td: { padding: '6px 10px', border: '1px solid #EFF2F5', color: '#344054' } as CSSProperties,
  link: { color: '#0E8F84', textDecoration: 'underline' } as CSSProperties,
  wiki: {
    border: 'none', background: 'rgba(16,179,165,.10)', color: '#0E8F84',
    borderRadius: 4, padding: '0 4px', fontSize: 'inherit', cursor: 'pointer',
  } as CSSProperties,
  img: { maxWidth: '100%', borderRadius: 8, margin: '6px 0', display: 'block' } as CSSProperties,
  front: {
    background: '#FBFCFD', border: '1px solid #EFF2F5', borderRadius: 8,
    padding: '8px 10px', fontSize: 11.5, color: '#667085', margin: '0 0 12px',
    whiteSpace: 'pre-wrap',
  } as CSSProperties,
} satisfies Record<string, CSSProperties>
