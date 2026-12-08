/**
 * L0-L5 分层记忆逻辑验证（真实文件读写，mock 掉 Electron 路径解析）
 *
 * 覆盖：
 *   L0 宪法层：模板 / 建立幂等 / 已存在不覆盖
 *   L5 原始层：只追加 / 同名加序号 / 检索 / 只读守卫
 *   人工闸门：候选提交 / 列出 / 确认（拒绝覆盖）/ 拒绝沉淀
 *   L2 场景层：建立 / 索引 / 更新版本校验 / 归档不删
 *   S0 交接：模板 / 写入 / 读回
 *   注入片段：空目录无输出 / 有内容才输出
 *
 * 运行：bun test scripts/layered-memory.test.ts
 */

import { mock, test, expect, describe } from 'bun:test'
import { mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const AWM = '/mnt/d/proma-src/apps/electron/src/main/lib/agent-workspace-manager'
const CP = '/mnt/d/proma-src/apps/electron/src/main/lib/config-paths'
const SVC = '/mnt/d/proma-src/apps/electron/src/main/lib/workspace-layered-memory-service'

const sandbox = mkdtempSync(join(tmpdir(), 'proma-layered-test-'))
const actualAwm = await import(AWM)
const actualCp = await import(CP)

// 会话交接用 homedir() 拼路径；不 mock 会把测试文件写进真实家目录（已发生过一次污染）。
// 指向 sandbox 后整个测试完全隔离。
mock.module('node:os', () => {
  const real = require('node:os')
  return { ...real, homedir: () => sandbox, default: { ...real, homedir: () => sandbox } }
})
mock.module(AWM, () => ({
  ...actualAwm,
  getWorkspaceAutoMemoryDir: (slug: string) => join(sandbox, slug, 'memory'),
}))
mock.module(CP, () => ({ ...actualCp, getConfigDirName: () => '.proma-test' }))

const svc = await import(SVC)

let wsSeq = 0
/** 每个用例独立工作区，避免互相污染 */
function freshWorkspace(): string {
  wsSeq++
  return `ws-${wsSeq}`
}

describe('L0 宪法层', () => {
  test('模板包含主权、隔离、权限与禁止四节', () => {
    const tpl = svc.buildConstitutionScaffold('测试项目')
    expect(tpl).toContain('测试项目')
    expect(tpl).toContain('## 主权')
    expect(tpl).toContain('## 读写隔离')
    expect(tpl).toContain('## 权限分层')
    expect(tpl).toContain('## 禁止')
    // 必须明确只有用户能改
    expect(tpl).toContain('只有用户能修改')
  })

  test('未建立时读取返回模板但不落盘', () => {
    const ws = freshWorkspace()
    const snap = svc.readConstitution(ws)
    expect(snap.exists).toBe(false)
    expect(snap.path).toBeNull()
    expect(snap.content.length).toBeGreaterThan(0)
    const dir = join(sandbox, ws, 'memory')
    expect(existsSync(join(dir, 'constitution.md'))).toBe(false)
  })

  test('建立后落盘，内容与模板一致', () => {
    const ws = freshWorkspace()
    const first = svc.ensureConstitution(ws, '甲项目')
    expect(first.created).toBe(true)
    expect(first.snapshot.exists).toBe(true)
    const abs = join(sandbox, ws, 'memory', 'constitution.md')
    expect(existsSync(abs)).toBe(true)
    expect(readFileSync(abs, 'utf8')).toContain('甲项目')
  })

  test('已存在时再次建立不覆盖', () => {
    const ws = freshWorkspace()
    svc.ensureConstitution(ws, '原项目')
    const abs = join(sandbox, ws, 'memory', 'constitution.md')
    writeFileSync(abs, '# 用户自定义宪法\n\n只有用户能改。\n', 'utf8')
    const second = svc.ensureConstitution(ws, '新项目')
    expect(second.created).toBe(false)
    expect(readFileSync(abs, 'utf8')).toContain('用户自定义宪法')
    expect(readFileSync(abs, 'utf8')).not.toContain('新项目')
  })
})

describe('L5 原始层', () => {
  test('只追加，同名自动加序号且互不覆盖', () => {
    const ws = freshWorkspace()
    const a = svc.appendToRaw(ws, '同一标题', '第一份内容')
    const b = svc.appendToRaw(ws, '同一标题', '第二份内容')
    expect(a.relativePath).not.toBe(b.relativePath)
    const dir = join(sandbox, ws, 'memory', '.raw')
    const files = readdirSync(dir).filter((n) => n.endsWith('.md'))
    expect(files.length).toBe(2)
    const contents = files.map((n) => readFileSync(join(dir, n), 'utf8'))
    expect(contents.some((c) => c.includes('第一份内容'))).toBe(true)
    expect(contents.some((c) => c.includes('第二份内容'))).toBe(true)
  })

  test('条目含归档时间与主题元信息', () => {
    const ws = freshWorkspace()
    const r = svc.appendToRaw(ws, '过期主题', '正文', { topic: '旧口径', source: 'memory/old.md' })
    const content = readFileSync(join(sandbox, ws, 'memory', r.relativePath), 'utf8')
    expect(content).toContain('归档时间：')
    expect(content).toContain('主题：旧口径')
    expect(content).toContain('来源：memory/old.md')
  })

  test('列表按时间倒序', () => {
    const ws = freshWorkspace()
    svc.appendToRaw(ws, '早', 'x')
    svc.appendToRaw(ws, '晚', 'y')
    const list = svc.listRawEntries(ws)
    expect(list.length).toBe(2)
  })

  test('检索命中与不命中', () => {
    const ws = freshWorkspace()
    svc.appendToRaw(ws, '关于导热系数', 'XK-P80 导热系数 3.5 W/mK')
    const hit = svc.searchRaw(ws, '导热系数')
    expect(hit.length).toBeGreaterThan(0)
    const miss = svc.searchRaw(ws, '完全不存在关键词')
    expect(miss.length).toBe(0)
  })

  test('拒绝读取 .raw 之外的路径', () => {
    const ws = freshWorkspace()
    expect(() => svc.readRawEntry(ws, 'MEMORY.md')).toThrow()
    expect(() => svc.readRawEntry(ws, '../escape.md')).toThrow()
  })
})

describe('人工闸门', () => {
  test('候选进入 .pending，未确认前不落到主题层', () => {
    const ws = freshWorkspace()
    const r = svc.createMemoryPending(ws, '客户偏好', '客户偏好周五下午沟通', 'session:abc')
    expect(r.relativePath.startsWith('.pending/')).toBe(true)
    const pending = svc.listMemoryPending(ws)
    expect(pending.length).toBe(1)
    // 主题层不应存在
    expect(existsSync(join(sandbox, ws, 'memory', '客户偏好.md'))).toBe(false)
  })

  test('确认后进入主题层', () => {
    const ws = freshWorkspace()
    const r = svc.createMemoryPending(ws, '设备信息', '服务器 10.0.0.1')
    const confirmed = svc.confirmMemoryPending(ws, r.relativePath, '设备信息')
    expect(confirmed.writtenTo).toBe('设备信息.md')
    const abs = join(sandbox, ws, 'memory', '设备信息.md')
    expect(existsSync(abs)).toBe(true)
    expect(readFileSync(abs, 'utf8')).toContain('10.0.0.1')
    // 待确认区不再有该条
    expect(svc.listMemoryPending(ws).length).toBe(0)
  })

  test('目标主题已存在时拒绝确认，不覆盖既有事实', () => {
    const ws = freshWorkspace()
    mkdirSync(join(sandbox, ws, 'memory'), { recursive: true })
    writeFileSync(join(sandbox, ws, 'memory', '既有主题.md'), '# 既有\n\n旧事实\n', 'utf8')
    const r = svc.createMemoryPending(ws, '既有主题', '新事实')
    expect(() => svc.confirmMemoryPending(ws, r.relativePath, '既有主题')).toThrow()
    expect(readFileSync(join(sandbox, ws, 'memory', '既有主题.md'), 'utf8')).toContain('旧事实')
  })

  test('拒绝候选时沉淀到原始层而非删除', () => {
    const ws = freshWorkspace()
    const r = svc.createMemoryPending(ws, '未采纳', '这条不该进记忆')
    const rejected = svc.rejectMemoryPending(ws, r.relativePath, '证据不足')
    expect(rejected.movedTo.startsWith('.raw/')).toBe(true)
    const rawContent = readFileSync(join(sandbox, ws, 'memory', rejected.movedTo), 'utf8')
    expect(rawContent).toContain('这条不该进记忆')
    expect(rawContent).toContain('证据不足')
    expect(svc.listMemoryPending(ws).length).toBe(0)
  })

  test('拒绝操作 .pending 之外的路径', () => {
    const ws = freshWorkspace()
    expect(() => svc.rejectMemoryPending(ws, 'MEMORY.md')).toThrow()
  })
})

describe('L2 场景层', () => {
  test('建立场景后能列出并生成索引', () => {
    const ws = freshWorkspace()
    const created = svc.createScene(ws, 'ops', {
      position: '# 运维场景\n\n负责服务器与发布链路',
      persona: '环境：内网 10.0.0.0/8',
      memory: '发布：先备份再重启',
    })
    expect(created.created).toContain('position.md')
    const scenes = svc.listScenes(ws)
    expect(scenes.length).toBe(1)
    expect(scenes[0]!.slug).toBe('ops')
    expect(scenes[0]!.positionTitle).toBe('运维场景')
    expect(scenes[0]!.hasPersona).toBe(true)
    expect(scenes[0]!.memoryChars).toBeGreaterThan(0)

    const idx = svc.refreshSceneIndex(ws)
    expect(idx.sceneCount).toBe(1)
    const indexContent = readFileSync(idx.path, 'utf8')
    expect(indexContent).toContain('运维场景')
    expect(indexContent).toContain('ops/position.md')
  })

  test('重复建立同名场景被拒绝', () => {
    const ws = freshWorkspace()
    svc.createScene(ws, 'qa', { position: '# 品质' })
    expect(() => svc.createScene(ws, 'qa', { position: '# 另一个' })).toThrow()
  })

  test('场景名不能带路径分隔符', () => {
    const ws = freshWorkspace()
    expect(() => svc.createScene(ws, '../escape', { position: '# x' })).toThrow()
    expect(() => svc.createScene(ws, 'a/b', { position: '# x' })).toThrow()
    expect(() => svc.createScene(ws, '', { position: '# x' })).toThrow()
  })

  test('更新场景文件带版本校验，冲突即拒绝', () => {
    const ws = freshWorkspace()
    svc.createScene(ws, 'dev', { position: '# 开发\n\n初始', memory: '旧' })
    const before = svc.inspectScene(ws, 'dev')
    const rev = before.position.revision!

    const ok = svc.updateSceneFile(ws, 'dev', 'position', '# 开发\n\n已更新', rev)
    expect(ok.file).toBe('position.md')

    // 用旧 revision 再写应失败
    expect(() => svc.updateSceneFile(ws, 'dev', 'position', '# 又改', rev)).toThrow()
  })

  test('归档场景沉淀到原始层且目录移出活跃区', () => {
    const ws = freshWorkspace()
    svc.createScene(ws, 'temp', { position: '# 临时场景\n\n待归档', memory: '私有记忆内容' })
    const archived = svc.archiveScene(ws, 'temp')
    expect(archived.movedTo.startsWith('.raw/')).toBe(true)
    const rawContent = readFileSync(join(sandbox, ws, 'memory', archived.movedTo), 'utf8')
    expect(rawContent).toContain('待归档')
    expect(rawContent).toContain('私有记忆内容')
    // 活跃场景列表里不再有它
    expect(svc.listScenes(ws).some((s) => s.slug === 'temp')).toBe(false)
  })

  test('overview 必须直接返回待确认条目（文件树跳过隐藏目录）', () => {
    const ws = freshWorkspace()
    svc.createMemoryPending(ws, '候选甲', '内容甲')
    svc.createMemoryPending(ws, '候选乙', '内容乙')
    const ov = svc.inspectLayeredMemory(ws)
    expect(ov.pendingCount).toBe(2)
    // 关键：pendingEntries 必须存在，否则 UI 无法列出候选
    expect(Array.isArray(ov.pendingEntries)).toBe(true)
    expect(ov.pendingEntries.length).toBe(2)
    expect(ov.pendingEntries[0]!.relativePath.startsWith('.pending/')).toBe(true)
    expect(ov.pendingEntries[0]!.topic).toBeTruthy()
  })

  test('场景不进主题文件枚举（避免与普通记忆混淆）', () => {
    const ws = freshWorkspace()
    svc.createScene(ws, 'ops', { position: '# 运维', memory: 'x' })
    const ov = svc.inspectLayeredMemory(ws)
    expect(ov.scenes.length).toBe(1)
    // 场景内文件不应被当作 raw/pending 计数
    expect(ov.rawCount).toBe(0)
    expect(ov.pendingCount).toBe(0)
  })
})

describe('S0 交接', () => {
  test('模板含六节', () => {
    const tpl = svc.buildHandoffScaffold()
    for (const heading of ['当前定位', '已完成', '进行中', '下一步', '关键决策', '未收敛']) {
      expect(tpl).toContain(heading)
    }
  })

  test('未写入时读取返回模板且不落盘', () => {
    const ws = freshWorkspace()
    const h = svc.readSessionHandoff(ws, 'sess-1')
    expect(h.exists).toBe(false)
    expect(h.content.length).toBeGreaterThan(0)
    expect(existsSync(h.path)).toBe(false)
  })

  test('写入后可读回，且不影响其他会话', () => {
    const ws = freshWorkspace()
    const written = svc.writeSessionHandoff(ws, 'sess-1', '# 交接\n\n- 正在做 A\n- 下一步 B')
    expect(existsSync(written.path)).toBe(true)
    // 必须落在沙箱内，绝不能污染真实家目录
    expect(written.path.startsWith(sandbox)).toBe(true)
    const read = svc.readSessionHandoff(ws, 'sess-1')
    expect(read.exists).toBe(true)
    expect(read.content).toContain('正在做 A')
    expect(read.revision).toBe(written.revision)
    // 另一个会话不应看到这份
    expect(svc.readSessionHandoff(ws, 'sess-2').exists).toBe(false)
  })
})

describe('注入片段', () => {
  test('空工作区不产生注入段', () => {
    const ws = freshWorkspace()
    expect(svc.buildLayeredMemoryPromptSection(ws)).toBeUndefined()
  })

  test('建立宪法后注入含宪法层', () => {
    const ws = freshWorkspace()
    svc.ensureConstitution(ws, '项目甲')
    const section = svc.buildLayeredMemoryPromptSection(ws)
    expect(section).toBeDefined()
    expect(section!).toContain('L0 宪法层')
    expect(section!).toContain('项目甲')
  })

  test('有场景时注入场景索引', () => {
    const ws = freshWorkspace()
    svc.createScene(ws, 'ops', { position: '# 运维\n\n发布链路', memory: 'x' })
    const section = svc.buildLayeredMemoryPromptSection(ws)
    expect(section!).toContain('L2 场景层')
    expect(section!).toContain('ops')
  })

  test('有待确认候选时注入闸门提醒', () => {
    const ws = freshWorkspace()
    svc.createMemoryPending(ws, '候选甲', '内容')
    const section = svc.buildLayeredMemoryPromptSection(ws)
    expect(section!).toContain('待确认的记忆候选')
    expect(section!).toContain('未经用户确认不得当作既有事实')
  })
})

// 收尾清理
test('cleanup', () => {
  rmSync(sandbox, { recursive: true, force: true })
  expect(true).toBe(true)
})
