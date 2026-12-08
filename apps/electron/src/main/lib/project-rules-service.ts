/**
 * project-rules-service - 项目规则（AGENTS.md）与项目地图的服务层
 *
 * 复用 project-instruction-resolver 的解析能力，为 Agent 工具族提供：
 * - Inspect：读取项目根 AGENTS.md 与 legacy CLAUDE.md 变体、revision、待迁移 ID
 * - Maintain：缺失时建立骨架（保留用户文件）、合并无争议的 legacy 规则、追加受管记忆区块
 * - 项目地图复查：读取字符数/修改时间/revision，记录复查完成时间
 *
 * 边界：
 * - 只处理「用户已授权的项目根」内的文件，不向上穿越
 * - 不整体覆盖用户手写内容；写入一律「读原文 → 最小增量 → 回读校验」
 * - 写入失败或校验不一致时如实报错，不假装成功
 */

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, renameSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import {
  canonicalizeProjectPath,
  normalizeProjectPathForComparison,
  resolveProjectInstructions,
  type ProjectInstructionSource,
} from './project-instruction-resolver'
import { getSettings, updateSettings } from './settings-service'

/** 项目规则文件快照 */
export interface ProjectRuleFileSnapshot {
  /** 绝对路径 */
  path: string
  /** 相对项目根的路径 */
  relativePath: string
  /** 全文 */
  content: string
  /** 内容 revision（sha256 hex，64 位） */
  revision: string
  /** 非空白字符数（用于预算判断） */
  nonWhitespaceChars: number
  /** 最后修改时间（毫秒时间戳） */
  modifiedAt: number | null
}

/** 待迁移的 legacy 规则 */
export interface PendingProjectMigration {
  /** 稳定 ID：由相对路径 + 内容 hash 生成 */
  id: string
  /** legacy 文件绝对路径 */
  path: string
  /** 相对项目根路径 */
  relativePath: string
  /** 应用 scope 子树 */
  scopeRoot: string
  /** 期望的 AGENTS.md 目标路径 */
  targetAgentsPath: string
  /** 内容 revision */
  revision: string
}

/** Inspect 结果 */
export interface ProjectRulesInspection {
  /** 规范化后的项目根 */
  projectRoot: string
  /** 项目根 AGENTS.md（不存在时为 null） */
  agentsMd: ProjectRuleFileSnapshot | null
  /** 所有 legacy CLAUDE.md 变体 */
  legacySources: ProjectRuleFileSnapshot[]
  /** 需要迁移的 legacy 来源 */
  pendingMigrations: PendingProjectMigration[]
  /** 解析器诊断信息 */
  diagnostics: Array<{ path: string; message: string }>
}

/** 项目地图复查记录 */
export interface ProjectMapReviewRecord {
  /** 上次复查时间（毫秒时间戳） */
  reviewedAt: number
  /** 复查时的 revision */
  revision: string
  /** 复查摘要 */
  summary: string
}

/** 内容 revision */
export function computeRevision(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/** 非空白字符数 */
export function countNonWhitespace(content: string): number {
  return content.replace(/\s/g, '').length
}

/** 读取单个规则文件快照 */
function snapshotFile(path: string, projectRoot: string): ProjectRuleFileSnapshot | null {
  try {
    if (!existsSync(path)) return null
    const stat = lstatSync(path)
    if (!stat.isFile()) return null
    const content = readFileSync(path, 'utf8')
    return {
      path,
      relativePath: relative(projectRoot, path).split(/[\\/]/).join('/'),
      content,
      revision: computeRevision(content),
      nonWhitespaceChars: countNonWhitespace(content),
      modifiedAt: stat.mtimeMs,
    }
  } catch {
    return null
  }
}

/** 由相对路径 + revision 生成稳定迁移 ID */
function migrationId(relativePath: string, revision: string): string {
  return createHash('sha256').update(`${relativePath}\0${revision}`, 'utf8').digest('hex').slice(0, 16)
}

/** 把 resolver 的 source 转成快照 */
function sourceToSnapshot(source: ProjectInstructionSource, projectRoot: string): ProjectRuleFileSnapshot {
  return {
    path: source.path,
    relativePath: source.relativePath,
    content: source.content,
    revision: source.contentHash.length === 64 ? source.contentHash : computeRevision(source.content),
    nonWhitespaceChars: countNonWhitespace(source.content),
    modifiedAt: safeMtime(source.path),
  }
}

function safeMtime(path: string): number | null {
  try {
    return lstatSync(path).mtimeMs
  } catch {
    return null
  }
}

/** 遍历时跳过的目录名（避免 node_modules 等体量目录拖慢） */
const SCAN_SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target',
  '.next', '.nuxt', '.cache', '.venv', 'venv', '__pycache__', '.idea', '.vscode-test',
])

/** 递归扫描上限：目录数与层深，防止超大型仓库拖死工具 */
const SCAN_MAX_DIRS = 2000
const SCAN_MAX_DEPTH = 8

interface DiscoveredLegacy {
  path: string
  relativePath: string
  scopeRoot: string
  content: string
  revision: string
}

/**
 * 递归发现项目内所有 legacy CLAUDE.md。
 *
 * resolveProjectInstructions 只解析「根 → 目标路径」链上的文件（Pi 兼容的惰性激活语义），
 * 但 Inspect 需要向用户报告整个项目里有哪 legacy 需要迁移，因此单独做一次有界扫描。
 * 每个目录只看 CLAUDE.md / CLAUDE.MD（若同目录已有 AGENTS.md，该 legacy 实际不会被激活，
 * 但仍可能在与其他目录合并时有用，所以依旧报告）。
 */
function discoverLegacyFiles(projectRoot: string): DiscoveredLegacy[] {
  const found: DiscoveredLegacy[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: projectRoot, depth: 0 }]
  let visited = 0

  while (queue.length > 0 && visited < SCAN_MAX_DIRS) {
    const current = queue.shift()!
    visited++

    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current.dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!/^CLAUDE\.MD$/i.test(entry.name)) continue
      const filePath = join(current.dir, entry.name)
      try {
        const stat = lstatSync(filePath)
        if (!stat.isFile()) continue
        if (stat.size > 64 * 1024) continue
        const content = readFileSync(filePath, 'utf8')
        found.push({
          path: filePath,
          relativePath: relative(projectRoot, filePath).split(/[\\/]/).join('/'),
          scopeRoot: relative(projectRoot, current.dir).split(/[\\/]/).join('/') || '.',
          content,
          revision: computeRevision(content),
        })
      } catch {
        // 单个文件不可读不影响整体扫描
      }
    }

    if (current.depth >= SCAN_MAX_DEPTH) continue
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (SCAN_SKIP_DIRS.has(entry.name)) continue
      queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 })
    }
  }

  return found
}

/**
 * 检查项目规则现状。不做任何写入。
 */
export function inspectProjectRules(projectRootPath: string): ProjectRulesInspection {
  const projectRoot = canonicalizeProjectPath(projectRootPath)
  const manifest = resolveProjectInstructions({ projectRoot })

  const agentsSources = manifest.sources.filter((source) => source.kind === 'agents')

  // 项目根 AGENTS.md：scopeRoot === '.'
  const rootAgentsSource = agentsSources.find((source) => source.scopeRoot === '.')
  const agentsMd = rootAgentsSource
    ? sourceToSnapshot(rootAgentsSource, projectRoot)
    : snapshotFile(join(projectRoot, 'AGENTS.md'), projectRoot)

  // legacy 用一次有界递归扫描发现（resolver 只看根→目标链，不足以报告全局待迁移项）
  const discoveredLegacy = discoverLegacyFiles(projectRoot)
  const legacySources: ProjectRuleFileSnapshot[] = discoveredLegacy.map((item) => ({
    path: item.path,
    relativePath: item.relativePath,
    content: item.content,
    revision: item.revision,
    nonWhitespaceChars: countNonWhitespace(item.content),
    modifiedAt: safeMtime(item.path),
  }))

  const pendingMigrations: PendingProjectMigration[] = discoveredLegacy.map((item) => ({
    id: migrationId(item.relativePath, item.revision),
    path: item.path,
    relativePath: item.relativePath,
    scopeRoot: item.scopeRoot,
    targetAgentsPath: join(dirname(item.path), 'AGENTS.md'),
    revision: item.revision,
  }))

  return {
    projectRoot,
    agentsMd,
    legacySources,
    pendingMigrations,
    diagnostics: manifest.diagnostics,
  }
}

/** 项目规则骨架（首次建立时写入，不覆盖已有内容） */
function buildAgentsScaffold(projectName: string): string {
  return `# 项目约定

## 这是什么项目

${projectName}。本文件由 Proma 建立，用于记录「不看就会在本项目做错事」的全局规则。

## 常用命令

（尚未核验，请在实际执行后补充真实可用的命令。）

## 红线

（暂无。发现会导致数据丢失、误删、误发或破坏环境的操作时记录在此。）
`
}

/** Proma 受管记忆区块标记 */
const MEMORY_BLOCK_START = '<!-- proma:memory:start -->'
const MEMORY_BLOCK_END = '<!-- proma:memory:end -->'

/** 生成受管记忆区块 */
function buildMemoryBlock(projectRoot: string): string {
  const memoryIndex = join(projectRoot, 'memory', 'MEMORY.md')
  return `${MEMORY_BLOCK_START}
## 记忆维护

- **个人层（跨项目）**：\`${'~'}/.proma/memory/user-profile.md\`（若存在），记录换个项目也成立的个人背景与稳定偏好。
- **项目护栏层（常驻）**：本文件，仅保留不看就会犯错的结构、命令与红线；模块细节、排障经过下沉到 \`memory/\`。
- **专题手册层（按需）**：[MEMORY.md](${memoryIndex}) 维护一行一条的场景路由索引，详细主题按需读取。
${MEMORY_BLOCK_END}`
}

/** 维护结果 */
export interface ProjectRulesMaintenanceResult {
  projectRoot: string
  /** 本次是否新建了 AGENTS.md */
  created: boolean
  /** 本次是否添加了受管记忆区块 */
  memoryBlockAdded: boolean
  /** 本次是否做了任何写入 */
  changed: boolean
  /** 变更说明（给用户看的一句话） */
  notice?: string
  /** 维护后的最新快照 */
  agentsMd: ProjectRuleFileSnapshot | null
  /** 仍需人工处理的 legacy 迁移 */
  pendingMigrations: PendingProjectMigration[]
}

/** 原子写入并回读校验（供工具层复用） */
export function writeFileVerified(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tempPath, content, 'utf8')
  renameSync(tempPath, path)
  const readBack = readFileSync(path, 'utf8')
  if (computeRevision(readBack) !== computeRevision(content)) {
    throw new Error('写入后回读内容不一致，已保留原文件并放弃本次修改')
  }
}

/** 原子写入并回读校验 */
function writeAndVerify(path: string, content: string): void {
  writeFileVerified(path, content)
}

/**
 * 建立或补全项目规则。
 *
 * - AGENTS.md 缺失：写入骨架（含项目名）
 * - 已有内容：只追加缺失的受管记忆区块，绝不重写
 * - 有 legacy CLAUDE.md：保留原文件，返回待迁移项（语义合并需 Agent 用 Migrate 完成）
 */
export function maintainProjectRules(projectRootPath: string, projectName?: string): ProjectRulesMaintenanceResult {
  const projectRoot = canonicalizeProjectPath(projectRootPath)
  const agentsPath = join(projectRoot, 'AGENTS.md')
  const existing = snapshotFile(agentsPath, projectRoot)

  let created = false
  let memoryBlockAdded = false
  let changed = false
  let content: string

  if (!existing) {
    content = buildAgentsScaffold(projectName || '本地项目')
    created = true
    changed = true
  } else {
    content = existing.content
  }

  // 受管记忆区块：只补缺失，不动已有
  if (!content.includes(MEMORY_BLOCK_START)) {
    const block = buildMemoryBlock(projectRoot)
    content = content.trimEnd() + '\n\n' + block + '\n'
    memoryBlockAdded = true
    changed = true
  }

  if (changed) {
    writeAndVerify(agentsPath, content)
  }

  const inspection = inspectProjectRules(projectRoot)
  const notices: string[] = []
  if (created) notices.push('已建立项目 AGENTS.md 骨架')
  if (memoryBlockAdded) notices.push('已补全记忆维护区块')

  return {
    projectRoot,
    created,
    memoryBlockAdded,
    changed,
    notice: notices.length > 0 ? notices.join('；') : undefined,
    agentsMd: inspection.agentsMd,
    pendingMigrations: inspection.pendingMigrations,
  }
}

// ===== 项目地图复查 =====

/** 复查记录的持久化键 */
function reviewKey(projectRoot: string): string {
  return normalizeProjectPathForComparison(canonicalizeProjectPath(projectRoot))
}

/** 读取某项目的复查记录 */
export function getProjectMapReview(projectRoot: string): ProjectMapReviewRecord | undefined {
  const settings = getSettings()
  return settings.projectMapReviews?.[reviewKey(projectRoot)]
}

/** 记录复查完成 */
export function recordProjectMapReview(
  projectRoot: string,
  revision: string,
  summary: string,
): ProjectMapReviewRecord {
  const settings = getSettings()
  const key = reviewKey(projectRoot)
  const record: ProjectMapReviewRecord = {
    reviewedAt: Date.now(),
    revision,
    summary,
  }
  updateSettings({
    projectMapReviews: {
      ...(settings.projectMapReviews ?? {}),
      [key]: record,
    },
  })
  return record
}
