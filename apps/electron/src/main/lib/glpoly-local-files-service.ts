/**
 * glpoly-local-files-service - 本机文件列举与打开
 *
 * 替代 DSH 的 localFiles RPC 契约（原实现走宿主 service 调用）。
 * 这里直接用主进程 fs 操作当前工作区的项目根目录，并用系统默认应用打开文件。
 *
 * 安全边界：
 * - 所有相对路径都解析到项目根内，禁止越界
 * - 只读列举；打开文件交给 shell.openPath，不执行内容
 */

import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { shell } from 'electron'
import { getAgentWorkspaceBySlug, getAgentWorkspace } from './agent-workspace-manager'
import { getProjectFilesPath } from './agent-workspace-manager'
import type { GlpolyLocalFileEntry } from '../../types/settings'

/** 单次列举上限，避免超大目录拖死 UI */
const MAX_ENTRIES = 2000
/** recent 扫描上限（防大项目卡住） */
const MAX_WALK_DIRS = 3000
const MAX_WALK_DEPTH = 6
/** 默认跳过的大体量/无关目录 */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', '__pycache__', '.venv'])

/** 解析工作区项目根 */
function resolveWorkspaceRoot(workspaceSlug: string): string {
  const workspace = getAgentWorkspaceBySlug(workspaceSlug) ?? getAgentWorkspace(workspaceSlug)
  if (!workspace) throw new Error('找不到工作区')
  // 本地目录项目用用户选择的目录，托管项目用 workspace-files
  const root = workspace.projectRootPath ?? getProjectFilesPath(workspaceSlug)
  if (!existsSync(root)) throw new Error('项目根目录不存在')
  return root
}

/** 把相对路径约束在项目根内 */
function resolveInside(root: string, relPath: string): string {
  const normalized = (relPath || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (isAbsolute(normalized)) throw new Error('禁止传入绝对路径')
  const target = resolve(root, normalized)
  const realRoot = existsSync(root) ? realpathSync(root) : root
  const rel = relative(realRoot, target)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('非法路径：禁止访问项目根之外')
  return target
}

/**
 * 列出某个目录下的条目（不含递归）。
 */
export function listLocalFiles(workspaceSlug: string, relPath = ''): GlpolyLocalFileEntry[] {
  const root = resolveWorkspaceRoot(workspaceSlug)
  const target = resolveInside(root, relPath)
  if (!existsSync(target)) return []
  const stat = statSync(target)
  if (!stat.isDirectory()) throw new Error('目标不是目录')

  const out: GlpolyLocalFileEntry[] = []
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    if (out.length >= MAX_ENTRIES) break
    const absPath = join(target, entry.name)
    let size = 0
    let mtime = 0
    try {
      const st = lstatSync(absPath)
      size = st.size
      mtime = st.mtimeMs
    } catch {
      // 属性不可读就留 0，不阻断列表
    }
    out.push({
      name: entry.name,
      rel: relative(root, absPath).split(/[\\/]/).join('/'),
      dir: entry.isDirectory(),
      size,
      mtime,
    })
  }
  // 目录在前，同类按名称
  out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1))
  return out
}

/**
 * 列出最近 N 小时内修改的文件。
 */
export function recentLocalFiles(workspaceSlug: string, hours: number): GlpolyLocalFileEntry[] {
  const root = resolveWorkspaceRoot(workspaceSlug)
  const cutoff = Date.now() - Math.max(1, hours) * 3600 * 1000

  const found: GlpolyLocalFileEntry[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  let visited = 0

  while (queue.length > 0 && visited < MAX_WALK_DIRS) {
    const current = queue.shift()!
    visited++
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const absPath = join(current.dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        if (current.depth < MAX_WALK_DEPTH) {
          queue.push({ dir: absPath, depth: current.depth + 1 })
        }
        continue
      }
      if (!entry.isFile()) continue
      try {
        const st = statSync(absPath)
        if (st.mtimeMs < cutoff) continue
        found.push({
          name: entry.name,
          rel: relative(root, absPath).split(/[\\/]/).join('/'),
          dir: false,
          size: st.size,
          mtime: st.mtimeMs,
        })
      } catch {
        // 单个不可读就跳过
      }
    }
  }

  found.sort((a, b) => b.mtime - a.mtime)
  return found.slice(0, 200)
}

/**
 * 用系统默认应用打开项目内文件。
 */
export async function openLocalFile(workspaceSlug: string, relPath: string): Promise<void> {
  const root = resolveWorkspaceRoot(workspaceSlug)
  const target = resolveInside(root, relPath)
  if (!existsSync(target)) throw new Error('文件不存在')
  const error = await shell.openPath(target)
  if (error) throw new Error(`打开失败：${error}`)
}
