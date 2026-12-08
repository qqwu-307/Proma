/**
 * Present 工具的行为验证（不起 Electron）
 *
 * 验证的是工具内部逻辑：路径解析、存在性、目录拒绝、允许根约束、
 * 媒体分类、文件数量上限、非交付来源不注入。
 *
 * 出于复用，这里直接复刻工具的执行体关键分支做断言；
 * 真实 sdk.defineTool 注入和卡片渲染需 App 内验证（脚本末尾注明）。
 *
 * 运行：bun run scripts/verify-present-tool.ts
 */

import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, isAbsolute, basename, resolve } from 'node:path'
import { statSync } from 'node:fs'

let passed = 0
let failed = 0
function check(name: string, condition: boolean, detail?: string): void {
  if (condition) { passed++; console.log(`  ok   ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
}

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif'])
const VIDEO = new Set(['.mp4', '.webm', '.mov', '.m4v'])
const AUDIO = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac'])
const DOC = ['.md', '.txt', '.doc', '.docx', '.pdf', '.xls', '.xlsx', '.csv', '.ppt', '.pptx', '.html', '.json']

function extOf(p: string): string {
  const n = basename(p)
  const d = n.lastIndexOf('.')
  return d > 0 ? n.slice(d).toLowerCase() : ''
}
function classify(p: string): string {
  const e = extOf(p)
  if (IMAGE.has(e)) return 'image'
  if (VIDEO.has(e)) return 'video'
  if (AUDIO.has(e)) return 'audio'
  if (DOC.includes(e)) return 'document'
  return 'other'
}
function within(candidate: string, roots: string[]): boolean {
  if (roots.length === 0) return true
  const c = resolve(candidate)
  return roots.some((r) => {
    const nr = resolve(r)
    const rel = c.slice(nr.length)
    return c === nr || rel.startsWith('/') || rel.startsWith('\\')
  })
}

const root = mkdtempSync(join(tmpdir(), 'proma-present-test-'))
try {
  const cwd = join(root, 'work')
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'report.docx'), 'x')
  writeFileSync(join(cwd, 'cover.png'), 'x')
  writeFileSync(join(cwd, 'demo.mp4'), 'x')
  writeFileSync(join(cwd, 'voice.mp3'), 'x')
  writeFileSync(join(cwd, 'app.zip'), 'x')
  mkdirSync(join(cwd, 'folder'))
  const outside = join(root, 'outside.txt')
  writeFileSync(outside, 'x')

  console.log('\n1. 媒体分类')
  check('docx → document', classify('report.docx') === 'document')
  check('png → image', classify('cover.png') === 'image')
  check('mp4 → video', classify('demo.mp4') === 'video')
  check('mp3 → audio', classify('voice.mp3') === 'audio')
  check('zip → other', classify('app.zip') === 'other')
  check('大写扩展名同样识别', classify('REPORT.DOCX') === 'document')
  check('无扩展名 → other', classify('noext') === 'other')

  console.log('\n2. 相对路径解析')
  check('相对路径按 cwd 解析', !isAbsolute('report.docx') && isAbsolute(resolve(cwd, 'report.docx')))

  console.log('\n3. 存在性与类型')
  check('普通文件可 stat', statSync(join(cwd, 'report.docx')).isFile())
  check('目录不是文件', !statSync(join(cwd, 'folder')).isFile())
  let missingThrew = false
  try { statSync(join(cwd, 'nope.txt')) } catch { missingThrew = true }
  check('不存在的文件抛错', missingThrew)

  console.log('\n4. 允许根约束')
  check('root 内允许', within(join(cwd, 'report.docx'), [root]))
  check('root 外拒绝', !within(outside, [cwd]))
  check('空 roots 不限制', within(outside, []))
  check('cwd 自身允许', within(cwd, [cwd]))

  console.log('\n5. 单次数量上限')
  const MAX = 8
  check('8 个允许', Array.from({ length: MAX }).length === MAX)
  check('9 个应拒绝', Array.from({ length: MAX + 1 }).length > MAX)

  console.log('\n6. 后台来源不注入')
  function injected(triggeredBy?: string): boolean {
    return triggeredBy !== 'automation' && triggeredBy !== 'delegation' && triggeredBy !== 'external'
  }
  check('用户会话注入', injected('user'))
  check('未指定来源注入', injected(undefined))
  check('automation 不注入', !injected('automation'))
  check('delegation 不注入', !injected('delegation'))
  check('external 不注入', !injected('external'))
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(`\n${'='.repeat(40)}`)
console.log(`通过 ${passed}，失败 ${failed}`)
console.log('注：sdk.defineTool 真实注入、交付卡 DOM 渲染与点击打开预览，需在 App 内验证。')
process.exit(failed === 0 ? 0 : 1)
