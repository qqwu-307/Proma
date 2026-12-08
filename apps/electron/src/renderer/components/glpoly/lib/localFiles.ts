/**
 * localFiles.ts - 本机文件访问（Electron 版）
 *
 * 原实现走 DSH 的 localFiles RPC 契约（宿主 service 调用）。
 * Electron 里没有这套契约，改为调用主进程 IPC：
 * - listLocalFiles → 列目录
 * - recentLocalFiles → 按 mtime 过滤最近文件
 * - openLocalFile → 系统默认应用打开
 *
 * 保留与原实现一致的函数签名，面板代码无需改动。
 */

export interface LocalFileEntry {
  name: string
  rel: string
  dir: boolean
  size: number
  mtime: number
}

/** 当前工作区 slug（由 GlpolyWorkbench 在挂载时设置） */
let activeSlug: string | undefined

/** 绑定当前工作区，返回清理函数 */
export function bindLocalFilesWorkspace(slug: string): () => void {
  activeSlug = slug
  return () => {
    if (activeSlug === slug) activeSlug = undefined
  }
}

/** 读取当前工作区 slug */
export function currentLocalSession(): string | undefined {
  return activeSlug
}

function requireSlug(sessionId: string | undefined): string {
  const slug = sessionId ?? activeSlug
  if (!slug) throw new Error('请先打开一个工作区')
  return slug
}

/** 列出目录内容 */
export async function listLocalFiles(sessionId: string | undefined, path: string): Promise<LocalFileEntry[]> {
  const slug = requireSlug(sessionId)
  return window.electronAPI.listGlpolyLocalFiles(slug, path)
}

/** 列出最近 N 小时内修改的文件 */
export async function recentLocalFiles(sessionId: string | undefined, hours: number): Promise<LocalFileEntry[]> {
  const slug = requireSlug(sessionId)
  return window.electronAPI.recentGlpolyLocalFiles(slug, hours)
}

/** 用系统默认应用打开文件 */
export async function openLocalFile(sessionId: string | undefined, path: string): Promise<void> {
  const slug = requireSlug(sessionId)
  await window.electronAPI.openGlpolyLocalFile(slug, path)
}
