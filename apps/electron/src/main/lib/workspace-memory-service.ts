/**
 * workspace-memory-service - 协作记忆的结构化读写服务
 *
 * 在既有「memory/ 目录 + MEMORY.md 索引」约定之上补充：
 * - 版本化读写（乐观锁：提交 revision，与当前不一致则拒绝写入）
 * - 历史快照（每次写入前把旧内容存入 memory/.history/，可回溯）
 * - 关键词检索（在 memory/*.md 内做行级搜索，返回文件/行号/片段）
 * - 可恢复归档（移动到 memory/.archive/ 并从索引移除路由）
 *
 * 边界：
 * - 只操作当前工作区的 memory/ 目录，不越界
 * - .history / .archive 为隐藏目录，不进入记忆文件树、不被当作主题
 * - 归档不删除内容，只移出有效入口
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  getWorkspaceAutoMemoryDir,
  readWorkspaceAutoMemoryFile,
  writeWorkspaceAutoMemoryFile,
} from './agent-workspace-manager'

/** 内存文件大小上限（与 agent-workspace-manager 保持一致） */
const MAX_FILE_BYTES = 10 * 1024 * 1024
/** 历史快照保留数量 */
const MAX_HISTORY_VERSIONS = 20

/** 内容 revision */
export function memoryRevision(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/** 历史目录 */
function historyDir(memoryDir: string): string {
  return join(memoryDir, '.history')
}

/**
 * 归档目录：按 L0-L5 分层设计的 L5「原始层」语义，
 * 归档即沉淀到只加不减的 .raw/ 下，而不是另建一套 .archive/。
 */
function archiveDir(memoryDir: string): string {
  return join(memoryDir, '.raw', 'archived')
}

/** 把相对路径约束在 memory 目录内 */
function resolveInsideMemory(memoryDir: string, relativePath: string): string {
  if (typeof relativePath !== 'string' || !relativePath.trim()) {
    throw new Error('相对路径不能为空')
  }
  if (isAbsolute(relativePath)) {
    throw new Error('禁止传入绝对路径')
  }
  const normalized = relativePath.replace(/\\/g, '/')
  if (
    normalized.startsWith('.history/') ||
    normalized.startsWith('.archive/') ||
    normalized.startsWith('.raw/') ||
    normalized.startsWith('.pending/')
  ) {
    throw new Error('该路径由记忆历史/原始层/待确认机制管理，不能直接写入')
  }
  const resolved = resolve(memoryDir, normalized)
  const rel = relative(memoryDir, resolved)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('非法路径：禁止访问记忆目录之外')
  }
  return resolved
}

/** 记忆文件条目 */
export interface MemoryFileEntry {
  relativePath: string
  size: number
  modifiedAt: number | null
  revision: string
}

/** 记忆总览 */
export interface MemoryInspection {
  /** memory 目录绝对路径 */
  memoryDir: string
  /** MEMORY.md 是否存在 */
  indexExists: boolean
  /** MEMORY.md 快照（索引层） */
  index: MemoryFileEntry | null
  /** user-profile.md（个人层，可选） */
  userProfile: MemoryFileEntry | null
  /** 全部主题文件（不含索引与隐藏目录） */
  topics: MemoryFileEntry[]
}

function entryOf(memoryDir: string, absPath: string): MemoryFileEntry | null {
  try {
    if (!existsSync(absPath)) return null
    const stat = statSync(absPath)
    if (!stat.isFile()) return null
    const content = readFileSync(absPath, 'utf8')
    return {
      relativePath: relative(memoryDir, absPath).split(/[\\/]/).join('/'),
      size: stat.size,
      modifiedAt: stat.mtimeMs,
      revision: memoryRevision(content),
    }
  } catch {
    return null
  }
}

/**
 * 由自身工具管理的结构性目录：不参与「主题文件」枚举，避免场景/私密分层
 * 被当成普通记忆主题重复统计。
 */
const STRUCTURAL_DIRS = new Set(['scenes', 'personal'])

/** 递归列出记忆主题文件（跳过隐藏目录、结构性目录与隐藏文件） */
function listMemoryFiles(memoryDir: string, currentDir = memoryDir, depth = 0, out: string[] = []): string[] {
  if (depth > 4) return out
  let entries: import('node:fs').Dirent[]
  try {
    entries = readdirSync(currentDir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const absPath = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      // 顶层结构性目录由专用工具管理，不作为主题递归
      if (depth === 0 && STRUCTURAL_DIRS.has(entry.name)) continue
      listMemoryFiles(memoryDir, absPath, depth + 1, out)
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      out.push(absPath)
    }
  }
  return out
}

/** 读取记忆总览（只读） */
export function inspectWorkspaceMemory(workspaceSlug: string): MemoryInspection {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const indexPath = join(memoryDir, 'MEMORY.md')
  const profilePath = join(memoryDir, 'user-profile.md')

  const index = entryOf(memoryDir, indexPath)
  const userProfile = entryOf(memoryDir, profilePath)

  const topics: MemoryFileEntry[] = []
  for (const absPath of listMemoryFiles(memoryDir)) {
    const rel = relative(memoryDir, absPath).split(/[\\/]/).join('/')
    if (rel === 'MEMORY.md' || rel === 'user-profile.md') continue
    const entry = entryOf(memoryDir, absPath)
    if (entry) topics.push(entry)
  }
  topics.sort((a, b) => a.relativePath.localeCompare(b.relativePath))

  return {
    memoryDir,
    indexExists: Boolean(index),
    index,
    userProfile,
    topics,
  }
}

/** 检索结果片段 */
export interface MemorySearchHit {
  relativePath: string
  line: number
  snippet: string
  score: number
}

/**
 * 在 memory/*.md 内做关键词检索。
 * 支持以空格分隔的多关键词（全部命中才计入，按命中数打分）。
 */
export function searchWorkspaceMemory(
  workspaceSlug: string,
  query: string,
  limit = 20,
): { hits: MemorySearchHit[]; scannedFiles: number } {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return { hits: [], scannedFiles: 0 }

  const files = listMemoryFiles(memoryDir)
  const hits: MemorySearchHit[] = []

  for (const absPath of files) {
    let content: string
    try {
      content = readFileSync(absPath, 'utf8')
    } catch {
      continue
    }
    const relativePath = relative(memoryDir, absPath).split(/[\\/]/).join('/')
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const lower = lines[i]!.toLowerCase()
      let matched = 0
      for (const term of terms) {
        if (lower.includes(term)) matched++
      }
      if (matched === 0) continue
      // 全部关键词命中优先，其次按命中数
      const score = matched === terms.length ? matched * 10 : matched
      hits.push({
        relativePath,
        line: i + 1,
        snippet: lines[i]!.trim().slice(0, 300),
        score,
      })
    }
  }

  hits.sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath) || a.line - b.line)
  return { hits: hits.slice(0, Math.max(1, Math.min(limit, 100))), scannedFiles: files.length }
}

/** 历史版本条目 */
export interface MemoryHistoryEntry {
  /** 快照时间（毫秒） */
  savedAt: number
  /** 快照来源文件相对路径 */
  sourceRelativePath: string
  /** 快照文件的相对路径（相对 memory/） */
  snapshotRelativePath: string
  /** 快照内容 revision */
  revision: string
  size: number
}

/** 快照文件名：<safe-path>~<timestamp>.md */
function snapshotFileName(relativePath: string, timestamp: number): string {
  const safe = relativePath.replace(/[\\/]/g, '__')
  return `${safe}~${timestamp}.md`
}

/** 写入前生成历史快照 */
function saveHistorySnapshot(memoryDir: string, relativePath: string, previousContent: string): void {
  if (!previousContent) return
  const dir = historyDir(memoryDir)
  try {
    mkdirSync(dir, { recursive: true })
    const fileName = snapshotFileName(relativePath, Date.now())
    writeFileSync(join(dir, fileName), previousContent, 'utf8')

    // 只保留最近 MAX_HISTORY_VERSIONS 个该文件的快照
    const prefix = relativePath.replace(/[\\/]/g, '__') + '~'
    const existing = readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .sort()
    while (existing.length > MAX_HISTORY_VERSIONS) {
      const oldest = existing.shift()
      if (!oldest) break
      try {
        renameSync(join(dir, oldest), join(archiveDir(memoryDir), 'history-overflow', oldest))
      } catch {
        // 归档失败就留在原地，不因为清理失败丢数据
      }
    }
  } catch {
    // 快照失败不应阻断主写入，但会在结果中提示
  }
}

/** 更新结果 */
export interface MemoryUpdateResult {
  relativePath: string
  revision: string
  previousRevision: string | null
  bytes: number
  historySaved: boolean
}

/**
 * 版本化写入记忆文件。
 *
 * @param expectedRevision 期望的当前 revision。传 null 表示要求文件不存在；
 *                         传 undefined 表示不校验（新手建立场景）。
 */
export function updateWorkspaceMemory(
  workspaceSlug: string,
  relativePath: string,
  content: string,
  expectedRevision?: string | null,
): MemoryUpdateResult {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const absPath = resolveInsideMemory(memoryDir, relativePath)

  const byteLen = Buffer.byteLength(content, 'utf8')
  if (byteLen > MAX_FILE_BYTES) {
    throw new Error(`内容过大（${(byteLen / 1024 / 1024).toFixed(2)} MB），超过 10 MB 限制`)
  }

  const exists = existsSync(absPath)
  const currentContent = exists ? readFileSync(absPath, 'utf8') : ''
  const currentRevision = exists ? memoryRevision(currentContent) : null

  if (expectedRevision === null) {
    if (exists) {
      throw new Error(`目标文件已存在（revision ${currentRevision?.slice(0, 12)}）。若要覆盖，请先读取并提供 expectedRevision。`)
    }
  } else if (expectedRevision !== undefined) {
    if (currentRevision !== expectedRevision) {
      throw new Error(
        `记忆文件已被外部修改（期望 ${expectedRevision.slice(0, 12)}，实际 ${currentRevision ? currentRevision.slice(0, 12) : '文件不存在'}）。请重新读取后再提交。`,
      )
    }
  }

  // 写入前快照旧内容
  if (exists && currentContent) {
    saveHistorySnapshot(memoryDir, relativePath, currentContent)
  }

  // 复用既有写入（内部用 expectedContent 做二次校验 + 原子写）
  writeWorkspaceAutoMemoryFile(workspaceSlug, relativePath, content, exists ? currentContent : undefined)

  const after = readFileSync(absPath, 'utf8')
  return {
    relativePath: relative(memoryDir, absPath).split(/[\\/]/).join('/'),
    revision: memoryRevision(after),
    previousRevision: currentRevision,
    bytes: Buffer.byteLength(after, 'utf8'),
    historySaved: Boolean(exists && currentContent),
  }
}

/** 列出某记忆文件的历史版本 */
export function listMemoryHistory(workspaceSlug: string, relativePath: string, limit = 20): MemoryHistoryEntry[] {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const dir = historyDir(memoryDir)
  if (!existsSync(dir)) return []

  const prefix = relativePath.replace(/[\\/]/g, '__') + '~'
  let names: string[]
  try {
    names = readdirSync(dir).filter((name) => name.startsWith(prefix)).sort().reverse()
  } catch {
    return []
  }

  const entries: MemoryHistoryEntry[] = []
  for (const name of names.slice(0, Math.max(1, Math.min(limit, 50)))) {
    const absPath = join(dir, name)
    try {
      const stat = statSync(absPath)
      const content = readFileSync(absPath, 'utf8')
      const timestampPart = name.slice(prefix.length).replace(/\.md$/i, '')
      const savedAt = Number.parseInt(timestampPart, 10)
      entries.push({
        savedAt: Number.isFinite(savedAt) ? savedAt : stat.mtimeMs,
        sourceRelativePath: relativePath,
        snapshotRelativePath: `.history/${name}`,
        revision: memoryRevision(content),
        size: stat.size,
      })
    } catch {
      // 单个快照不可读就跳过
    }
  }
  return entries
}

/** 读取某历史版本内容 */
export function readMemoryHistorySnapshot(
  workspaceSlug: string,
  snapshotRelativePath: string,
): { content: string; revision: string } {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const normalized = snapshotRelativePath.replace(/\\/g, '/')
  if (!normalized.startsWith('.history/')) {
    throw new Error('只能读取 .history/ 下的历史快照')
  }
  const absPath = resolve(memoryDir, normalized)
  const rel = relative(memoryDir, absPath)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('非法快照路径')
  if (!existsSync(absPath)) throw new Error(`历史快照不存在：${normalized}`)
  const content = readFileSync(absPath, 'utf8')
  return { content, revision: memoryRevision(content) }
}

/** 归档结果 */
export interface MemoryArchiveResult {
  archivedFrom: string
  archivedTo: string
  indexUpdated: boolean
  indexRevision: string | null
  /** 新索引内容 */
  indexContent: string | null
}

/**
 * 可恢复归档一个记忆主题文件。
 *
 * - 文件移动到 memory/.archive/<时间戳>/<相对路径>，内容不删
 * - 若 MEMORY.md 里有指向该文件的路由行，一并移除
 * - 调用方需提供新的索引内容（避免盲改），由本函数做原子写入
 */
export function archiveWorkspaceMemory(
  workspaceSlug: string,
  relativePath: string,
  newIndexContent: string | null,
  expectedIndexRevision?: string | null,
): MemoryArchiveResult {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const absPath = resolveInsideMemory(memoryDir, relativePath)
  if (!existsSync(absPath)) throw new Error(`记忆文件不存在：${relativePath}`)
  if (relativePath === 'MEMORY.md') throw new Error('MEMORY.md 是索引，请用 MemoryUpdate 修订而不是归档')

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const targetPath = join(archiveDir(memoryDir), stamp, relativePath.replace(/\\/g, '/'))
  mkdirSync(dirname(targetPath), { recursive: true })
  renameSync(absPath, targetPath)

  let indexUpdated = false
  let indexRevision: string | null = null
  let indexContent: string | null = null

  if (newIndexContent !== null) {
    const indexPath = join(memoryDir, 'MEMORY.md')
    const currentIndex = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : ''
    const currentRevision = existsSync(indexPath) ? memoryRevision(currentIndex) : null
    if (expectedIndexRevision !== undefined && currentRevision !== expectedIndexRevision) {
      throw new Error(
        `MEMORY.md 已被外部修改（期望 ${expectedIndexRevision ? expectedIndexRevision.slice(0, 12) : '不存在'}，实际 ${currentRevision ? currentRevision.slice(0, 12) : '不存在'}）；主题文件已归档，请刷新索引后重新提交新索引。`,
      )
    }
    if (currentIndex) saveHistorySnapshot(memoryDir, 'MEMORY.md', currentIndex)
    writeWorkspaceAutoMemoryFile(workspaceSlug, 'MEMORY.md', newIndexContent, existsSync(indexPath) ? currentIndex : undefined)
    indexContent = readFileSync(indexPath, 'utf8')
    indexRevision = memoryRevision(indexContent)
    indexUpdated = true
  }

  return {
    archivedFrom: relativePath,
    archivedTo: relative(memoryDir, targetPath).split(/[\\/]/).join('/'),
    indexUpdated,
    indexRevision,
    indexContent,
  }
}

/** 初始化结果 */
export interface MemoryInitializeResult {
  memoryDir: string
  indexCreated: boolean
  indexRevision: string | null
  /** 已存在、未改动时为提示 */
  notice?: string
}

/** MEMORY.md 骨架 */
function buildIndexScaffold(): string {
  return `# 项目记忆索引

此文件维护主题入口和适用条件；详细内容按需读取。

## 主题

（暂无。每行一条：- [主题](file.md) — 什么场景读）
`
}

/**
 * 确保 memory/MEMORY.md 存在（幂等）。
 * 只创建缺失的索引；不创建 user-profile.md（个人画像需真实事实支撑）。
 */
export function initializeWorkspaceMemory(workspaceSlug: string): MemoryInitializeResult {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  const indexPath = join(memoryDir, 'MEMORY.md')
  if (existsSync(indexPath)) {
    const content = readFileSync(indexPath, 'utf8')
    return {
      memoryDir,
      indexCreated: false,
      indexRevision: memoryRevision(content),
      notice: 'MEMORY.md 已存在，未做任何改动',
    }
  }
  mkdirSync(memoryDir, { recursive: true })
  writeFileSync(indexPath, buildIndexScaffold(), 'utf8')
  const content = readFileSync(indexPath, 'utf8')
  return {
    memoryDir,
    indexCreated: true,
    indexRevision: memoryRevision(content),
  }
}

/** 供工具层使用：把相对路径转绝对（只读辅助） */
export function memoryAbsolutePath(workspaceSlug: string, relativePath: string): string {
  const memoryDir = getWorkspaceAutoMemoryDir(workspaceSlug)
  return resolveInsideMemory(memoryDir, relativePath)
}

/** 供工具层判断文件是否存在 */
export function memoryFileExists(workspaceSlug: string, relativePath: string): boolean {
  try {
    return existsSync(memoryAbsolutePath(workspaceSlug, relativePath))
  } catch {
    return false
  }
}

/** 供工具层读取原文（避免重复实现路径校验） */
export function readWorkspaceMemoryContent(workspaceSlug: string, relativePath: string): { content: string; revision: string } {
  const file = readWorkspaceAutoMemoryFile(workspaceSlug, relativePath)
  const content = file.content ?? ''
  return { content, revision: memoryRevision(content) }
}
