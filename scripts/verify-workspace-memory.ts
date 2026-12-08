/**
 * 协作记忆 service 的纯逻辑验证
 *
 * workspace-memory-service 的读写路径依赖 Electron app（getWorkspaceAutoMemoryDir），
 * 无法在纯 bun 下直接调用。本脚本验证可独立测试的部分：
 * memoryRevision 语义、路径越界拒绝规则、快照命名约定、检索匹配逻辑。
 *
 * 涉及真实文件读写的完整链路（Update 乐观锁 / History 快照 / Archive 移动）
 * 由 Electron 内运行时验证，此处明确不做假装覆盖。
 *
 * 运行：bun run scripts/verify-workspace-memory.ts
 */

let passed = 0
let failed = 0
function check(name: string, condition: boolean, detail?: string): void {
  if (condition) { passed++; console.log(`  ok   ${name}`) }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
}

console.log('\n1. revision 语义（sha256）')
const svc = await import('../apps/electron/src/main/lib/workspace-memory-service')
const a = svc.memoryRevision('hello')
const b = svc.memoryRevision('hello')
const c = svc.memoryRevision('hello ')
check('同内容 revision 相同', a === b)
check('不同内容 revision 不同', a !== c)
check('revision 为 64 位 hex', /^[0-9a-f]{64}$/.test(a))
check('空字符串也有稳定 revision', svc.memoryRevision('') === svc.memoryRevision(''))

console.log('\n2. 快照命名约定（服务内部规则复刻校验）')
// 服务内部用 relativePath.replace(/[\\/]/g,'__') + '~' + timestamp + '.md'
function snapshotName(relativePath: string, ts: number): string {
  return `${relativePath.replace(/[\\/]/g, '__')}~${ts}.md`
}
check('根文件命名', snapshotName('MEMORY.md', 1700000000000) === 'MEMORY.md~1700000000000.md')
check('子目录文件扁平化', snapshotName('sub/topic.md', 1) === 'sub__topic.md~1.md')
check('Windows 分隔符同样扁平化', snapshotName('sub\\topic.md', 1) === 'sub__topic.md~1.md')
check('不同时间戳产生不同快照名', snapshotName('MEMORY.md', 1) !== snapshotName('MEMORY.md', 2))

console.log('\n3. 路径越界拒绝规则（复刻 resolveInsideMemory 判定）')
function isAllowed(relativePath: string, memoryDir: string): boolean {
  if (!relativePath || !relativePath.trim()) return false
  if (/^([A-Za-z]:[\\/]|[\\/])/.test(relativePath)) return false // 绝对路径
  const normalized = relativePath.replace(/\\/g, '/')
  if (normalized.startsWith('.history/') || normalized.startsWith('.archive/')) return false
  const { resolve, relative, isAbsolute } = require('node:path') as typeof import('node:path')
  const resolved = resolve(memoryDir, normalized)
  const rel = relative(memoryDir, resolved)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}
const dir = '/fake/memory'
check('普通主题文件允许', isAllowed('topic.md', dir))
check('子目录文件允许', isAllowed('sub/topic.md', dir))
check('索引允许', isAllowed('MEMORY.md', dir))
check('绝对路径拒绝', !isAllowed('/etc/passwd', dir))
check('Windows 绝对路径拒绝', !isAllowed('C:\\Windows\\x', dir))
check('父目录穿越拒绝', !isAllowed('../outside.md', dir))
check('深层穿越拒绝', !isAllowed('sub/../../outside.md', dir))
check('.history 直写拒绝', !isAllowed('.history/x~1.md', dir))
check('.archive 直写拒绝', !isAllowed('.archive/2026/x.md', dir))
check('空路径拒绝', !isAllowed('', dir))

console.log('\n4. 检索匹配打分规则（复刻 searchWorkspaceMemory 逻辑）')
function scoreLine(line: string, terms: string[]): number {
  const lower = line.toLowerCase()
  let matched = 0
  for (const t of terms) if (lower.includes(t)) matched++
  if (matched === 0) return 0
  return matched === terms.length ? matched * 10 : matched
}
check('全部命中得满分', scoreLine('用户偏好中文输出', ['用户', '中文']) === 20)
check('部分命中得较低分', scoreLine('用户偏好英文输出', ['用户', '中文']) === 1)
check('未命中为 0', scoreLine('无关内容', ['用户']) === 0)
check('大小写不敏感', scoreLine('MEMORY Index', ['memory']) === 10)

console.log(`\n${'='.repeat(40)}`)
console.log(`通过 ${passed}，失败 ${failed}`)
console.log('注：Update 乐观锁 / History 实际快照 / Archive 移动等依赖 Electron 的链路，')
console.log('    需在 App 内运行时验证；本脚本不声称覆盖。')
process.exit(failed === 0 ? 0 : 1)
