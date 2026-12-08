/**
 * workspace-layered-memory-service - L0-L5 分层记忆逻辑
 *
 * 依据《多层级AI工作台架构与记忆控制中枢》落地：
 * - L0 宪法层：memory/constitution.md —— 不可逾越的底层规则，Agent 只读
 * - L2 场景层：memory/scenes/<slug>/ —— 定位卡 / 场景画像 / 私有记忆 / 私有技能
 * - L3 个人层：memory/personal/ —— 私密分层（复用已有 user-profile.md 作为主画像）
 * - L5 原始层：memory/.raw/ —— 只加不减
 * - 人工闸门：memory/.pending/ —— 自动归纳候选，须确认后才进主题层
 * - S0 交接：<sessionDir>/handoff.md —— 换画时无缝接管
 *
 * 场景粒度按用户决策采用「一个项目 = 一个场景」：scenes/ 用于同一项目内的职责切分
 * （如运维 / 品质 / GUI），隔离靠工作区边界 + 场景内文件边界。
 *
 * 全部写入复用 workspace-memory-service 的路径沙箱与原子写，不重复实现。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { getConfigDirName } from './config-paths'
import { getWorkspaceAutoMemoryDir } from './agent-workspace-manager'
import { memoryRevision } from './workspace-memory-service'

// ===== 通用 =====

/** 隐藏的结构层目录 */
const RAW_DIR = '.raw'
const PENDING_DIR = '.pending'
/** 会话交接文件名 */
const HANDOFF_FILE = 'handoff.md'

/** 单个记忆文件大小上限（与既有实现一致） */
const MAX_FILE_BYTES = 10 * 1024 * 1024

function memoryDirOf(workspaceSlug: string): string {
  return getWorkspaceAutoMemoryDir(workspaceSlug)
}

/** 只允许安全的相对路径片段作为 slug */
function assertSafeSlug(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`${label} 不能为空`)
  if (isAbsolute(trimmed) || /[\\/]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error(`${label} 必须是单层名称，不能包含路径分隔符`)
  }
  if (!/^[A-Za-z0-9._\u4e00-\u9fa5-]+$/.test(trimmed)) {
    throw new Error(`${label} 只能包含字母、数字、下划线、点、短横线或中文`)
  }
  return trimmed
}

function writeFileSafe(path: string, content: string): void {
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_FILE_BYTES) {
    throw new Error(`内容过大（${(bytes / 1024 / 1024).toFixed(2)} MB），超过 10 MB 限制`)
  }
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, content, 'utf8')
  // 用 rename 覆盖，保证原子性
  renameSync(tmp, path)
  if (readFileSync(path, 'utf8') !== content) {
    throw new Error('写入后回读内容不一致，已放弃本次修改')
  }
}

function nonWhitespace(content: string): number {
  return content.replace(/\s/g, '').length
}

function nowStamp(): string {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

// ===== L0 宪法层 =====

/** 宪法层默认模板（用户可改，Agent 不可改） */
export function buildConstitutionScaffold(projectName?: string): string {
  const title = projectName ? `${projectName} · 工作台宪法` : '工作台宪法'
  return `# ${title}

> 本文件是宿主级底层契约，优先级高于任何记忆、项目规则或 Agent 自行推断。
> **只有用户能修改**；Agent 只能读取与遵守，不得写入或建议绕过。

## 主权

1. 宿主（用户）对工作台的最终决定权不可让渡；Agent 的一切产出须经用户验收才算完成。
2. Agent 不得自行扩大授权范围：新增目录访问、安装依赖、修改系统配置、对外发送内容，均须用户明确同意。

## 读写隔离

3. 记忆分层只读/只写边界固定：宪法层仅用户写；原始层只追加；场景私有记忆仅自身场景可写，跨场景读需说明用途。
4. 未经人工闸门确认的归纳候选（\`.pending/\`）不得当作既有事实引用。

## 权限分层

5. 破坏性操作（删除、大段覆盖、批量重命名、推送远端）在任何层级都先确认；不可用记忆里的旧授权替代本次确认。
6. 敏感信息（密钥、口令、令牌、个人隐私）不进任何记忆层；只记录获取方式与其安全存放位置。

## 禁止

7. 不得以「记忆里有」为由跳过当前事实核验；记忆是历史依据，不替代现场证据。
8. 不得把会话原始记录复制进记忆层；原始层已由追加式存储承担。
`
}

export interface ConstitutionSnapshot {
  exists: boolean
  path: string | null
  content: string
  revision: string | null
  nonWhitespaceChars: number
}

/** 读取宪法层（不存在时返回默认模板内容但不落盘） */
export function readConstitution(workspaceSlug: string): ConstitutionSnapshot {
  const memoryDir = memoryDirOf(workspaceSlug)
  const path = join(memoryDir, 'constitution.md')
  if (!existsSync(path)) {
    const scaffold = buildConstitutionScaffold()
    return {
      exists: false,
      path: null,
      content: scaffold,
      revision: null,
      nonWhitespaceChars: nonWhitespace(scaffold),
    }
  }
  const content = readFileSync(path, 'utf8')
  return {
    exists: true,
    path,
    content,
    revision: memoryRevision(content),
    nonWhitespaceChars: nonWhitespace(content),
  }
}

/** 建立宪法层（幂等；已存在则不覆盖） */
export function ensureConstitution(workspaceSlug: string, projectName?: string): { created: boolean; snapshot: ConstitutionSnapshot } {
  const memoryDir = memoryDirOf(workspaceSlug)
  const path = join(memoryDir, 'constitution.md')
  if (existsSync(path)) {
    return { created: false, snapshot: readConstitution(workspaceSlug) }
  }
  writeFileSafe(path, buildConstitutionScaffold(projectName))
  return { created: true, snapshot: readConstitution(workspaceSlug) }
}

// ===== L5 原始层（只加不减） =====

export interface RawEntry {
  relativePath: string
  size: number
  modifiedAt: number | null
}

function rawDirOf(workspaceSlug: string): string {
  return join(memoryDirOf(workspaceSlug), RAW_DIR)
}

/**
 * 追加一条原始记录。
 *
 * 原始层语义是「只加不减」：本函数只创建新文件，绝不覆盖既有内容；
 * 同名时自动加序号后缀。
 */
export function appendToRaw(
  workspaceSlug: string,
  title: string,
  content: string,
  options: { topic?: string; source?: string } = {},
): { relativePath: string; bytes: number } {
  const dir = rawDirOf(workspaceSlug)
  mkdirSync(dir, { recursive: true })

  const safeTitle = title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'record'
  const baseName = `${nowStamp()}-${safeTitle}`
  let fileName = `${baseName}.md`
  let counter = 2
  while (existsSync(join(dir, fileName))) {
    fileName = `${baseName}-${counter}.md`
    counter++
    if (counter > 999) throw new Error('同名原始记录过多，请提供更具体的标题')
  }

  const header = [
    `# ${title.trim() || '原始记录'}`,
    '',
    `- 归档时间：${new Date().toISOString()}`,
    options.topic ? `- 主题：${options.topic}` : undefined,
    options.source ? `- 来源：${options.source}` : undefined,
    '',
    '---',
    '',
  ].filter((line) => line !== undefined).join('\n')

  const full = `${header}${content.trimEnd()}\n`
  const target = join(dir, fileName)
  writeFileSafe(target, full)

  return {
    relativePath: `${RAW_DIR}/${fileName}`,
    bytes: Buffer.byteLength(full, 'utf8'),
  }
}

/** 列出原始层条目（按时间倒序） */
export function listRawEntries(workspaceSlug: string, limit = 50): RawEntry[] {
  const dir = rawDirOf(workspaceSlug)
  if (!existsSync(dir)) return []
  const entries: RawEntry[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue
    const absPath = join(dir, name)
    try {
      const stat = statSync(absPath)
      if (!stat.isFile()) continue
      entries.push({ relativePath: `${RAW_DIR}/${name}`, size: stat.size, modifiedAt: stat.mtimeMs })
    } catch {
      // 单个不可读就跳过
    }
  }
  entries.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
  return entries.slice(0, Math.max(1, Math.min(limit, 200)))
}

/** 在原始层内检索（只读） */
export function searchRaw(
  workspaceSlug: string,
  query: string,
  limit = 20,
): Array<{ relativePath: string; line: number; snippet: string }> {
  const dir = rawDirOf(workspaceSlug)
  if (!existsSync(dir)) return []
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []

  const hits: Array<{ relativePath: string; line: number; snippet: string }> = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue
    let content: string
    try {
      content = readFileSync(join(dir, name), 'utf8')
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const lower = lines[i]!.toLowerCase()
      if (terms.every((term) => lower.includes(term))) {
        hits.push({ relativePath: `${RAW_DIR}/${name}`, line: i + 1, snippet: lines[i]!.trim().slice(0, 300) })
      }
      if (hits.length >= limit) return hits
    }
  }
  return hits
}

/** 读取原始层某条记录（只读） */
export function readRawEntry(workspaceSlug: string, relativePath: string): { content: string; revision: string } {
  const normalized = relativePath.replace(/\\/g, '/')
  if (!normalized.startsWith(`${RAW_DIR}/`)) {
    throw new Error(`只能读取 ${RAW_DIR}/ 下的原始记录`)
  }
  const dir = memoryDirOf(workspaceSlug)
  const absPath = resolve(dir, normalized)
  const rel = relative(dir, absPath)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('非法原始记录路径')
  if (!existsSync(absPath)) throw new Error(`原始记录不存在：${normalized}`)
  const content = readFileSync(absPath, 'utf8')
  return { content, revision: memoryRevision(content) }
}

// ===== 人工闸门（.pending） =====

export interface PendingEntry {
  relativePath: string
  size: number
  modifiedAt: number | null
  /** 候选主题名（由文件名推导） */
  topic: string
}

function pendingDirOf(workspaceSlug: string): string {
  return join(memoryDirOf(workspaceSlug), PENDING_DIR)
}

/** 提交一条待确认的记忆候选 */
export function createMemoryPending(
  workspaceSlug: string,
  topic: string,
  content: string,
  source?: string,
): { relativePath: string; revision: string } {
  const dir = pendingDirOf(workspaceSlug)
  mkdirSync(dir, { recursive: true })

  const safeTopic = topic.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'candidate'
  let fileName = `${safeTopic}.md`
  let counter = 2
  while (existsSync(join(dir, fileName))) {
    fileName = `${safeTopic}-${counter}.md`
    counter++
  }

  const header = [
    `# 待确认记忆：${topic.trim() || '未命名'}`,
    '',
    `- 生成时间：${new Date().toISOString()}`,
    `- 来源：${source?.trim() || '自动归纳，待用户确认'}`,
    '',
    '> 这是**候选**，未经用户确认前不得作为既有事实引用。',
    '',
    '---',
    '',
  ].join('\n')

  const full = `${header}${content.trimEnd()}\n`
  writeFileSafe(join(dir, fileName), full)
  return { relativePath: `${PENDING_DIR}/${fileName}`, revision: memoryRevision(full) }
}

/** 列出待确认候选 */
export function listMemoryPending(workspaceSlug: string): PendingEntry[] {
  const dir = pendingDirOf(workspaceSlug)
  if (!existsSync(dir)) return []
  const entries: PendingEntry[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue
    const absPath = join(dir, name)
    try {
      const stat = statSync(absPath)
      if (!stat.isFile()) continue
      entries.push({
        relativePath: `${PENDING_DIR}/${name}`,
        size: stat.size,
        modifiedAt: stat.mtimeMs,
        topic: name.replace(/\.md$/i, '').replace(/-\d+$/, ''),
      })
    } catch {
      // 跳过不可读
    }
  }
  entries.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
  return entries
}

/**
 * 确认一条候选：移入正式记忆主题层。
 * 目标文件已存在时拒绝（避免覆盖既有事实），由调用方决定合并策略。
 */
export function confirmMemoryPending(
  workspaceSlug: string,
  pendingRelativePath: string,
  targetTopic: string,
): { writtenTo: string; revision: string } {
  const pendingPath = resolveInsidePending(workspaceSlug, pendingRelativePath)
  if (!existsSync(pendingPath)) throw new Error(`候选不存在：${pendingRelativePath}`)

  const topic = assertSafeSlug(targetTopic, '目标主题名')
  const targetRelative = `${topic}.md`
  const memoryDir = memoryDirOf(workspaceSlug)
  const targetAbs = join(memoryDir, targetRelative)
  if (existsSync(targetAbs)) {
    throw new Error(`目标主题已存在：${targetRelative}。请改用 MemoryUpdate 合并，或换一个主题名。`)
  }

  const content = readFileSync(pendingPath, 'utf8')
  writeFileSafe(targetAbs, content)
  // 确认后从待确认区移除（移动语义：内容已落到正式层）
  renameSync(pendingPath, join(pendingDirOf(workspaceSlug), `.confirmed-${basename(pendingPath)}-${Date.now()}`))

  return { writtenTo: targetRelative, revision: memoryRevision(readFileSync(targetAbs, 'utf8')) }
}

/** 拒绝一条候选：移入原始层保留痕迹，不删除 */
export function rejectMemoryPending(
  workspaceSlug: string,
  pendingRelativePath: string,
  reason?: string,
): { movedTo: string } {
  const pendingPath = resolveInsidePending(workspaceSlug, pendingRelativePath)
  if (!existsSync(pendingPath)) throw new Error(`候选不存在：${pendingRelativePath}`)

  const content = readFileSync(pendingPath, 'utf8')
  const raw = appendToRaw(
    workspaceSlug,
    `未采纳的归纳候选-${basename(pendingPath).replace(/\.md$/i, '')}`,
    `${reason ? `> 未采纳原因：${reason}\n\n` : ''}${content}`,
    { source: `pending/${basename(pendingPath)}` },
  )
  renameSync(pendingPath, join(pendingDirOf(workspaceSlug), `.rejected-${basename(pendingPath)}-${Date.now()}`))
  return { movedTo: raw.relativePath }
}

function resolveInsidePending(workspaceSlug: string, relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  if (!normalized.startsWith(`${PENDING_DIR}/`)) {
    throw new Error(`只能操作 ${PENDING_DIR}/ 下的候选`)
  }
  const dir = memoryDirOf(workspaceSlug)
  const absPath = resolve(dir, normalized)
  const rel = relative(dir, absPath)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('非法候选路径')
  return absPath
}

// ===== L2 场景层 =====

/** 场景内固定文件 */
const SCENE_POSITION = 'position.md'
const SCENE_PERSONA = 'persona.md'
const SCENE_MEMORY = 'memory.md'
const SCENE_SKILLS_DIR = 'skills'

export interface SceneFileSnapshot {
  exists: boolean
  content: string
  revision: string | null
  nonWhitespaceChars: number
}

export interface SceneSummary {
  slug: string
  positionTitle: string | null
  /** 定位卡非空白字符数（用于预算提示） */
  positionChars: number
  hasPersona: boolean
  memoryChars: number
  skillCount: number
  updatedAt: number | null
}

function scenesDirOf(workspaceSlug: string): string {
  return join(memoryDirOf(workspaceSlug), 'scenes')
}

function sceneDirOf(workspaceSlug: string, sceneSlug: string): string {
  return join(scenesDirOf(workspaceSlug), assertSafeSlug(sceneSlug, '场景名'))
}

function snapshotSceneFile(path: string): SceneFileSnapshot {
  if (!existsSync(path)) return { exists: false, content: '', revision: null, nonWhitespaceChars: 0 }
  const content = readFileSync(path, 'utf8')
  return { exists: true, content, revision: memoryRevision(content), nonWhitespaceChars: nonWhitespace(content) }
}

/** 从定位卡里取一级标题作为场景显示名 */
function extractTitle(content: string): string | null {
  const match = content.match(/^#\s+(.+)$/m)
  return match?.[1]?.trim() ?? null
}

/** 列出全部场景 */
export function listScenes(workspaceSlug: string): SceneSummary[] {
  const dir = scenesDirOf(workspaceSlug)
  if (!existsSync(dir)) return []

  const out: SceneSummary[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const sceneDir = join(dir, entry.name)
    const position = snapshotSceneFile(join(sceneDir, SCENE_POSITION))
    const persona = snapshotSceneFile(join(sceneDir, SCENE_PERSONA))
    const memory = snapshotSceneFile(join(sceneDir, SCENE_MEMORY))
    const skillsDir = join(sceneDir, SCENE_SKILLS_DIR)
    const skillCount = existsSync(skillsDir)
      ? readdirSync(skillsDir, { withFileTypes: true }).filter((item) => item.isDirectory()).length
      : 0

    let updatedAt: number | null = null
    try {
      updatedAt = statSync(sceneDir).mtimeMs
    } catch {
      updatedAt = null
    }

    out.push({
      slug: entry.name,
      positionTitle: position.exists ? extractTitle(position.content) : null,
      positionChars: position.nonWhitespaceChars,
      hasPersona: persona.exists,
      memoryChars: memory.nonWhitespaceChars,
      skillCount,
      updatedAt,
    })
  }
  out.sort((a, b) => a.slug.localeCompare(b.slug))
  return out
}

/** 读取一个场景的完整内容 */
export function inspectScene(workspaceSlug: string, sceneSlug: string): {
  slug: string
  dir: string
  position: SceneFileSnapshot
  persona: SceneFileSnapshot
  memory: SceneFileSnapshot
  skills: string[]
} {
  const sceneDir = sceneDirOf(workspaceSlug, sceneSlug)
  const skillsDir = join(sceneDir, SCENE_SKILLS_DIR)
  const skills = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    : []
  return {
    slug: sceneSlug,
    dir: sceneDir,
    position: snapshotSceneFile(join(sceneDir, SCENE_POSITION)),
    persona: snapshotSceneFile(join(sceneDir, SCENE_PERSONA)),
    memory: snapshotSceneFile(join(sceneDir, SCENE_MEMORY)),
    skills,
  }
}

/** 建立场景（幂等；已存在则报错，避免覆盖） */
export function createScene(
  workspaceSlug: string,
  sceneSlug: string,
  input: { position: string; persona?: string; memory?: string },
): { slug: string; dir: string; created: string[] } {
  const sceneDir = sceneDirOf(workspaceSlug, sceneSlug)
  if (existsSync(join(sceneDir, SCENE_POSITION))) {
    throw new Error(`场景已存在：${sceneSlug}。请用 SceneInspect 查看或 SceneUpdate 修改。`)
  }

  const created: string[] = []
  mkdirSync(join(sceneDir, SCENE_SKILLS_DIR), { recursive: true })

  writeFileSafe(join(sceneDir, SCENE_POSITION), input.position.trimEnd() + '\n')
  created.push(SCENE_POSITION)

  if (input.persona !== undefined) {
    writeFileSafe(join(sceneDir, SCENE_PERSONA), input.persona.trimEnd() + '\n')
    created.push(SCENE_PERSONA)
  }
  if (input.memory !== undefined) {
    writeFileSafe(join(sceneDir, SCENE_MEMORY), input.memory.trimEnd() + '\n')
    created.push(SCENE_MEMORY)
  }

  return { slug: sceneSlug, dir: sceneDir, created }
}

/** 更新场景内某个固定文件（版本校验） */
export function updateSceneFile(
  workspaceSlug: string,
  sceneSlug: string,
  file: 'position' | 'persona' | 'memory',
  content: string,
  expectedRevision?: string | null,
): { file: string; revision: string } {
  const sceneDir = sceneDirOf(workspaceSlug, sceneSlug)
  const fileName = file === 'position' ? SCENE_POSITION : file === 'persona' ? SCENE_PERSONA : SCENE_MEMORY
  const absPath = join(sceneDir, fileName)
  const exists = existsSync(absPath)
  const currentContent = exists ? readFileSync(absPath, 'utf8') : ''
  const currentRevision = exists ? memoryRevision(currentContent) : null

  if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
    throw new Error(
      `场景文件 ${fileName} 已被修改（期望 ${expectedRevision ? expectedRevision.slice(0, 12) : '不存在'}，实际 ${currentRevision ? currentRevision.slice(0, 12) : '不存在'}）。请重新读取后再提交。`,
    )
  }

  writeFileSafe(absPath, content.trimEnd() + '\n')
  return { file: fileName, revision: memoryRevision(readFileSync(absPath, 'utf8')) }
}

/** 归档场景：移入原始层（内容不删） */
export function archiveScene(workspaceSlug: string, sceneSlug: string): { movedTo: string } {
  const sceneDir = sceneDirOf(workspaceSlug, sceneSlug)
  if (!existsSync(sceneDir)) throw new Error(`场景不存在：${sceneSlug}`)

  const parts: string[] = []
  for (const file of [SCENE_POSITION, SCENE_PERSONA, SCENE_MEMORY]) {
    const absPath = join(sceneDir, file)
    if (existsSync(absPath)) parts.push(`## ${file}\n\n${readFileSync(absPath, 'utf8')}`)
  }

  const raw = appendToRaw(workspaceSlug, `归档场景-${sceneSlug}`, parts.join('\n\n'), {
    topic: `scene:${sceneSlug}`,
    source: `scenes/${sceneSlug}`,
  })

  // 移出活跃场景区（用 rename 改名后删除目录会丢文件，因此移到 .raw 备份目录）
  const backupDir = join(memoryDirOf(workspaceSlug), RAW_DIR, 'scenes-archived')
  mkdirSync(backupDir, { recursive: true })
  const target = join(backupDir, `${sceneSlug}-${Date.now()}`)
  renameSync(sceneDir, target)

  return { movedTo: raw.relativePath }
}

// ===== S0 交接（会话级） =====

/** 会话目录（与 agent-prompt-builder 的 sessionDir 一致） */
function sessionDirOf(workspaceSlug: string, sessionId: string): string {
  if (!sessionId.trim()) throw new Error('sessionId 不能为空')
  return join(homedir(), getConfigDirName(), 'agent-workspaces', workspaceSlug, sessionId)
}

/** 交接文档模板 */
export function buildHandoffScaffold(): string {
  return `# 会话交接（S0）

> 上下文即将耗尽或需要换画时填写；新会话首轮读本文件即可无缝接管。

## 当前定位

- 正在做什么：
- 所属项目 / 场景：

## 已完成

-

## 进行中（未收敛）

-

## 下一步

1.

## 关键决策与理由

| 决策 | 理由 | 适用范围 |
| --- | --- | --- |

## 未收敛 / 待确认

-
`
}

/** 写交接文档 */
export function writeSessionHandoff(
  workspaceSlug: string,
  sessionId: string,
  content: string,
): { path: string; revision: string } {
  const dir = sessionDirOf(workspaceSlug, sessionId)
  const path = join(dir, HANDOFF_FILE)
  writeFileSafe(path, content.trimEnd() + '\n')
  return { path, revision: memoryRevision(readFileSync(path, 'utf8')) }
}

/** 读交接文档（不存在时返回模板但不落盘） */
export function readSessionHandoff(
  workspaceSlug: string,
  sessionId: string,
): { exists: boolean; path: string; content: string; revision: string | null } {
  const dir = sessionDirOf(workspaceSlug, sessionId)
  const path = join(dir, HANDOFF_FILE)
  if (!existsSync(path)) {
    return { exists: false, path, content: buildHandoffScaffold(), revision: null }
  }
  const content = readFileSync(path, 'utf8')
  return { exists: true, path, content, revision: memoryRevision(content) }
}

// ===== 供工具层使用的只读聚合 =====

/** 分层记忆总览（供 ConstitutionInspect / SceneList 等工具共用） */
export interface LayeredMemoryOverview {
  memoryDir: string
  constitution: { exists: boolean; nonWhitespaceChars: number }
  scenes: SceneSummary[]
  rawCount: number
  pendingCount: number
  /** 待确认条目；记忆文件树跳过隐藏目录，因此必须在此一并返回 */
  pendingEntries: PendingEntry[]
}

export function inspectLayeredMemory(workspaceSlug: string): LayeredMemoryOverview {
  const constitution = readConstitution(workspaceSlug)
  // 记忆文件树会跳过隐藏目录，因此待确认条目必须在这里一并返回，UI 否则永远读不到。
  const pendingEntries = listMemoryPending(workspaceSlug)
  return {
    memoryDir: memoryDirOf(workspaceSlug),
    constitution: { exists: constitution.exists, nonWhitespaceChars: constitution.nonWhitespaceChars },
    scenes: listScenes(workspaceSlug),
    rawCount: listRawEntries(workspaceSlug, 1000).length,
    pendingCount: pendingEntries.length,
    pendingEntries,
  }
}

/** 场景索引文件内容生成（写入 scenes/INDEX.md） */
export function buildSceneIndexContent(workspaceSlug: string): string {
  const scenes = listScenes(workspaceSlug)
  const lines = [
    '# 场景索引',
    '',
    '> 一行一场景：`- [场景名](slug/position.md) — 负责什么`。只有当前场景的定位卡会被注入。',
    '',
  ]
  if (scenes.length === 0) {
    lines.push('（暂无场景。用 SceneCreate 建立）')
  } else {
    for (const scene of scenes) {
      const title = scene.positionTitle || scene.slug
      lines.push(`- [${title}](${scene.slug}/position.md) — ${scene.slug}（私有记忆 ${scene.memoryChars} 字，技能 ${scene.skillCount} 项）`)
    }
  }
  return lines.join('\n') + '\n'
}

/** 把场景索引落盘（幂等覆盖为当前真实状态） */
export function refreshSceneIndex(workspaceSlug: string): { path: string; sceneCount: number } {
  const dir = scenesDirOf(workspaceSlug)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'INDEX.md')
  const content = buildSceneIndexContent(workspaceSlug)
  writeFileSafe(path, content)
  return { path, sceneCount: listScenes(workspaceSlug).length }
}

// ===== 系统提示词注入片段 =====

/** 宪法注入上限（避免占用过多上下文） */
const CONSTITUTION_PROMPT_LIMIT = 4000

/**
 * 生成「分层记忆」提示词片段。
 *
 * 只注入真正存在的内容，避免在空目录上堆模板：
 * - 宪法层存在时注入全文（超限截断）
 * - 有场景时注入场景索引（一行一场景）
 * - 有待确认候选时给出数量与使用规则
 *
 * 返回 undefined 表示三层都没有内容，调用方应跳过该段。
 */
export function buildLayeredMemoryPromptSection(workspaceSlug: string): string | undefined {
  const parts: string[] = []

  const constitution = readConstitution(workspaceSlug)
  if (constitution.exists) {
    const truncated = constitution.content.length > CONSTITUTION_PROMPT_LIMIT
      ? `${constitution.content.slice(0, CONSTITUTION_PROMPT_LIMIT)}\n\n（宪法层内容较长，已在此截断；完整内容见 ${constitution.path}）`
      : constitution.content
    parts.push(`### L0 宪法层（不可逾越，Agent 只读）

${truncated}`)
  }

  const scenes = listScenes(workspaceSlug)
  if (scenes.length > 0) {
    const lines = scenes.map((scene) => {
      const title = scene.positionTitle ?? '（无定位卡）'
      return `- \`${scene.slug}\`：${title}（私有记忆 ${scene.memoryChars} 字，技能 ${scene.skillCount} 项）`
    })
    parts.push(`### L2 场景层（本项目 ${scenes.length} 个职责场景）

${lines.join('\n')}

进入某个场景前先用 \`SceneInspect\` 读它的定位卡与私有记忆；场景私有记忆只服务自身职责，不要跨场景堆叠。`)
  }

  const pending = listMemoryPending(workspaceSlug)
  if (pending.length > 0) {
    parts.push(`### 待确认的记忆候选（${pending.length} 条）

这些是自动归纳的候选，**未经用户确认不得当作既有事实引用**。需要时用 \`MemoryPending\` 列出，用户确认后用 \`MemoryConfirm\` 提升，未采纳用 \`MemoryReject\`（会沉淀到原始层，不删除）。`)
  }

  if (parts.length === 0) return undefined
  return `## 分层记忆（L0-L5）

${parts.join('\n\n')}`
}
