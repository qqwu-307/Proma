/**
 * 项目规则 service 的真实行为验证（不依赖 Electron）
 *
 * 覆盖：Inspect / Maintain（骨架 + 受管区块幂等）/ revision 校验 / 写入回读
 * 运行：bun run scripts/verify-project-rules.ts
 */

import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectProjectRules, maintainProjectRules, computeRevision, countNonWhitespace, writeFileVerified } from '../apps/electron/src/main/lib/project-rules-service'

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const root = mkdtempSync(join(tmpdir(), 'proma-rules-test-'))
console.log(`\n[测试目录] ${root}\n`)

try {
  // ---------- 1. 空目录：Inspect ----------
  console.log('1. 空目录 Inspect')
  const empty = inspectProjectRules(root)
  check('无 AGENTS.md', empty.agentsMd === null)
  check('无 legacy', empty.legacySources.length === 0)
  check('无待迁移', empty.pendingMigrations.length === 0)

  // ---------- 2. 空目录：Maintain 建骨架 ----------
  console.log('\n2. 空目录 Maintain（建骨架）')
  const created = maintainProjectRules(root, '测试项目')
  check('created=true', created.created === true)
  check('memoryBlockAdded=true', created.memoryBlockAdded === true)
  const scaffoldPath = join(root, 'AGENTS.md')
  const scaffold = readFileSync(scaffoldPath, 'utf8')
  check('骨架含项目名', scaffold.includes('测试项目'))
  check('骨架含受管区块', scaffold.includes('<!-- proma:memory:start -->'))
  check('骨架含记忆维护标题', scaffold.includes('## 记忆维护'))

  // ---------- 3. 幂等：再 Maintain 不重复写 ----------
  console.log('\n3. Maintain 幂等性')
  const before = readFileSync(scaffoldPath, 'utf8')
  const again = maintainProjectRules(root, '测试项目')
  const after = readFileSync(scaffoldPath, 'utf8')
  check('第二次 changed=false', again.changed === false)
  check('第二次 created=false', again.created === false)
  check('内容未变化', before === after)
  check('受管区块只出现一次', (after.match(/proma:memory:start/g) ?? []).length === 1)

  // ---------- 4. 已有用户内容：不覆盖 ----------
  console.log('\n4. 已有用户内容不被覆盖')
  const userRoot = mkdtempSync(join(tmpdir(), 'proma-rules-user-'))
  const userContent = '# 我的项目\n\n## 红线\n\n- 绝对不能删数据库\n'
  writeFileSync(join(userRoot, 'AGENTS.md'), userContent, 'utf8')
  const userResult = maintainProjectRules(userRoot, '用户项目')
  const userAfter = readFileSync(join(userRoot, 'AGENTS.md'), 'utf8')
  check('未标记 created', userResult.created === false)
  check('用户原文完整保留', userAfter.includes('绝对不能删数据库'))
  check('追加了受管区块', userAfter.includes('proma:memory:start'))
  rmSync(userRoot, { recursive: true, force: true })

  // ---------- 5. legacy CLAUDE.md 被发现 ----------
  console.log('\n5. legacy CLAUDE.md 检测')
  const legacyRoot = mkdtempSync(join(tmpdir(), 'proma-rules-legacy-'))
  mkdirSync(join(legacyRoot, 'sub'), { recursive: true })
  writeFileSync(join(legacyRoot, 'sub', 'CLAUDE.md'), '# 旧规则\n\n用 npm run build\n', 'utf8')
  const legacyInspect = inspectProjectRules(legacyRoot)
  check('发现 1 个 legacy', legacyInspect.legacySources.length === 1)
  check('待迁移 1 项', legacyInspect.pendingMigrations.length === 1)
  const pending = legacyInspect.pendingMigrations[0]
  check('迁移 ID 非空', Boolean(pending && pending.id))
  check('目标为同目录 AGENTS.md', Boolean(pending && pending.targetAgentsPath.endsWith('sub\\AGENTS.md') || pending?.targetAgentsPath.endsWith('sub/AGENTS.md')))
  check('scopeRoot 正确', pending?.scopeRoot === 'sub')
  rmSync(legacyRoot, { recursive: true, force: true })

  // ---------- 6. revision 语义 ----------
  console.log('\n6. revision 语义')
  const a = computeRevision('hello')
  const b = computeRevision('hello')
  const c = computeRevision('hello ')
  check('同内容 revision 相同', a === b)
  check('不同内容 revision 不同', a !== c)
  check('revision 为 64 位 hex', /^[0-9a-f]{64}$/.test(a))

  // ---------- 7. 非空白字符计数 ----------
  console.log('\n7. 非空白字符计数')
  check('空格与换行不计', countNonWhitespace('a b\nc\t d') === 4)
  check('中文按字计', countNonWhitespace('项目 规则') === 4)

  // ---------- 8. 写入校验 ----------
  console.log('\n8. 写入校验')
  const writeTarget = join(root, 'nested', 'deep', 'AGENTS.md')
  writeFileVerified(writeTarget, '# 深层写入\n')
  check('自动创建父目录并写入', readFileSync(writeTarget, 'utf8') === '# 深层写入\n')

  // ---------- 9. Inspect 反映最新 revision ----------
  console.log('\n9. Inspect 反映最新状态')
  const finalInspect = inspectProjectRules(root)
  check('有 AGENTS.md', finalInspect.agentsMd !== null)
  check('revision 与文件一致', finalInspect.agentsMd?.revision === computeRevision(readFileSync(join(root, 'AGENTS.md'), 'utf8')))
  check('非空白字符数 > 0', (finalInspect.agentsMd?.nonWhitespaceChars ?? 0) > 0)
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(`\n${'='.repeat(40)}`)
console.log(`通过 ${passed}，失败 ${failed}`)
process.exit(failed === 0 ? 0 : 1)
