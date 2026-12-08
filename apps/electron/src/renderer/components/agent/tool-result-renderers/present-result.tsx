/**
 * PresentResultRenderer — 交付物卡片
 *
 * Present 工具只建立指针、不复制文件，所以卡片展示的是「文件现在长这样」：
 * 图标 + 名称 + 用途说明 + 打开入口。
 * 图片/视频/音频类额外给一个内联预览按钮（走既有预览面板，避免重复实现协议）。
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { FileText, Image as ImageIcon, Film, Music, Package, AlertCircle, ExternalLink } from 'lucide-react'
import { currentAgentSessionIdAtom } from '@/atoms/agent-atoms'
import { useOpenPreview } from '@/components/diff/preview-opener'
import { cn } from '@/lib/utils'

interface PresentedFile {
  path: string
  name: string
  description?: string
  size: number
  mediaKind?: 'image' | 'video' | 'audio' | 'document' | 'other'
  inlinePreview?: boolean
}

interface PresentResult {
  presented?: PresentedFile[]
  count?: number
  note?: string
}

function parseResult(result: string): PresentResult | null {
  try {
    const parsed = JSON.parse(result) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as PresentResult
    if (Array.isArray(obj.presented)) return obj
    // 兼容 details 包装：有些路径会把 payload 放在 result.presented 之外
    const nested = (parsed as { details?: PresentResult }).details
    if (nested && Array.isArray(nested.presented)) return nested
    return null
  } catch {
    return null
  }
}

/** 字节数格式化 */
function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex++
  }
  return `${value >= 10 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`
}

function mediaIcon(kind: PresentedFile['mediaKind']): React.ReactNode {
  switch (kind) {
    case 'image':
      return <ImageIcon size={16} className="text-emerald-600 dark:text-emerald-400" />
    case 'video':
      return <Film size={16} className="text-sky-600 dark:text-sky-400" />
    case 'audio':
      return <Music size={16} className="text-violet-600 dark:text-violet-400" />
    case 'document':
      return <FileText size={16} className="text-amber-600 dark:text-amber-400" />
    default:
      return <Package size={16} className="text-muted-foreground" />
  }
}

/** 单张交付卡 */
function DeliverableItem({ file }: { file: PresentedFile }): React.ReactElement {
  const sessionId = useAtomValue(currentAgentSessionIdAtom)
  const openPreview = useOpenPreview()
  const canOpen = Boolean(sessionId && file.path)

  const handleOpen = (): void => {
    if (!canOpen) return
    openPreview(sessionId!, { filePath: file.path, previewOnly: true, readOnly: true })
  }

  return (
    <button
      type="button"
      onClick={handleOpen}
      disabled={!canOpen}
      className={cn(
        'group flex w-full items-start gap-3 rounded-lg border border-border/60 bg-content-area px-3 py-2.5 text-left',
        'transition-colors duration-150',
        canOpen ? 'hover:border-border hover:bg-muted/40 cursor-pointer' : 'cursor-default opacity-80',
      )}
      title={canOpen ? '打开预览' : file.path}
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted">
        {mediaIcon(file.mediaKind)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-foreground">{file.name}</span>
          {file.size > 0 && (
            <span className="shrink-0 text-[11px] text-muted-foreground/70">{formatSize(file.size)}</span>
          )}
        </span>
        {file.description && (
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{file.description}</span>
        )}
        <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground/50">{file.path}</span>
      </span>
      {canOpen && (
        <ExternalLink
          size={13}
          className="mt-1 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-muted-foreground"
        />
      )}
    </button>
  )
}

interface PresentResultRendererProps {
  result: string
  isError: boolean
  input: Record<string, unknown>
}

export function PresentResultRenderer({ result, isError, input }: PresentResultRendererProps): React.ReactElement {
  if (isError) {
    return (
      <pre className="rounded-md p-3 text-[12px] font-mono text-destructive/80 bg-destructive/5 whitespace-pre-wrap break-all overflow-x-auto">
        {result}
      </pre>
    )
  }

  const parsed = parseResult(result)
  // 工具结果还没结构化（例如流式中间态）时，退回用 input.files 渲染，避免空白
  const fallbackFiles: PresentedFile[] = []
  if (Array.isArray(input.files)) {
    for (const item of input.files) {
      const entry = item as Record<string, unknown>
      const path = typeof entry.path === 'string' ? entry.path : ''
      if (!path) continue
      fallbackFiles.push({
        path,
        name: path.split(/[\\/]/).pop() || path,
        description: typeof entry.description === 'string' ? entry.description : undefined,
        size: 0,
      })
    }
  }

  const files = parsed?.presented && parsed.presented.length > 0 ? parsed.presented : fallbackFiles

  if (files.length === 0) {
    return (
      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <AlertCircle size={13} />
        没有可展示的交付文件
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
        交付物
        <span className="rounded bg-muted px-1 py-px text-[10px] font-normal normal-case text-muted-foreground">
          {files.length}
        </span>
      </div>
      <div className="space-y-1.5">
        {files.map((file) => (
          <DeliverableItem key={file.path} file={file} />
        ))}
      </div>
    </div>
  )
}
