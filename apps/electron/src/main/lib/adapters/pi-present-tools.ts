/**
 * pi-present-tools - 交付物声明工具（Present）
 *
 * 把本轮真正要交给用户的成品文件声明出去：文档、表格、幻灯片、报告、图片、打包产物。
 * App 会为本轮声明单独出一张交付卡，点开即预览或用系统默认应用打开。
 *
 * 语义边界（与商业版一致）：
 * - 只声明最终交付给用户的文件，通常 1-2 个，不限量但别把历程文件都标一遍
 * - 源代码、配置、临时脚本、随手笔记不要 Present
 * - 只建立指针，不复制、不改动文件
 * - 只声明已真实存在且通过校验的文件
 */

import { existsSync, statSync } from 'node:fs'
import { isAbsolute, basename, resolve } from 'node:path'
import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import { serializePiToolResultPayload } from './pi-tool-result-json'

type PiSdk = typeof import('@earendil-works/pi-coding-agent')

/** 单次声明上限（超出视为误用） */
const MAX_PRESENT_FILES = 8
/** 单文件大小上限：再大就只放普通链接，不做内嵌预览 */
const MAX_INLINE_BYTES = 512 * 1024 * 1024

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v'])
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac'])

export interface PresentToolsContext {
  /** 当前 Agent 工作目录；用于解析相对路径 */
  agentCwd?: string
  /** 允许声明的目录根；声明路径必须落在这些根内 */
  allowedRoots?: string[]
  triggeredBy?: string
}

function jsonToolResult(payload: unknown): AgentToolResult<unknown> {
  const serialized = serializePiToolResultPayload(payload)
  return {
    content: [{ type: 'text', text: serialized.text }],
    details: serialized.details,
  } as AgentToolResult<unknown>
}

function extensionOf(path: string): string {
  const name = basename(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/** 判断路径是否在任一允许根内 */
function withinAllowedRoots(candidate: string, roots: string[]): boolean {
  if (roots.length === 0) return true
  const normalizedCandidate = resolve(candidate)
  return roots.some((root) => {
    const normalizedRoot = resolve(root)
    const rel = normalizedCandidate.slice(normalizedRoot.length)
    return normalizedCandidate === normalizedRoot || rel.startsWith('/') || rel.startsWith('\\')
  })
}

/** 声明后的单个文件信息 */
interface PresentedFile {
  /** 绝对路径（用于打开预览） */
  path: string
  /** 显示名 */
  name: string
  /** 用户给出的用途说明 */
  description?: string
  /** 字节数 */
  size: number
  /** 媒体类型分类：方便前端选择卡片样式 */
  mediaKind: 'image' | 'video' | 'audio' | 'document' | 'other'
  /** 是否适合在对话内内嵌预览 */
  inlinePreview: boolean
}

function classify(path: string): { mediaKind: PresentedFile['mediaKind'] } {
  const ext = extensionOf(path)
  if (IMAGE_EXTENSIONS.has(ext)) return { mediaKind: 'image' }
  if (VIDEO_EXTENSIONS.has(ext)) return { mediaKind: 'video' }
  if (AUDIO_EXTENSIONS.has(ext)) return { mediaKind: 'audio' }
  if (['.md', '.txt', '.doc', '.docx', '.pdf', '.xls', '.xlsx', '.csv', '.ppt', '.pptx', '.html', '.json'].includes(ext)) {
    return { mediaKind: 'document' }
  }
  return { mediaKind: 'other' }
}

function buildPresentTool(sdk: PiSdk, ctx: PresentToolsContext): ToolDefinition[] {
  const cwd = ctx.agentCwd ?? process.cwd()
  const allowedRoots = ctx.allowedRoots ?? []

  return [sdk.defineTool({
    name: 'Present',
    label: '声明交付物',
    description: 'Declare finished files as this turn\'s deliverables for the user: documents, spreadsheets, slide decks, reports, images, or anything they should open or hand off. Call it once the file is final, and normally at the end of your work on it. It does not copy or change the file; the user opens the current file. Do not present source code you merely edited, and do not use it when your reply already carries what the user needs.',
    promptSnippet: 'When you finish a file the user will open or hand off, declare it once at the end so it gets its own deliverable card.',
    parameters: Type.Object({
      files: Type.Array(
        Type.Object({
          path: Type.String({ description: 'Path of an existing regular file. Relative paths resolve against the Agent working directory.' }),
          description: Type.Optional(Type.String({ description: 'One short line telling the user what this file is, in their language.' })),
        }),
        {
          minItems: 1,
          maxItems: MAX_PRESENT_FILES,
          description: 'Usually the 1-2 most important deliverables; never everything a turn touched.',
        },
      ),
    }),
    async execute(_toolCallId, params) {
      const input = params as Record<string, unknown>
      const rawFiles = Array.isArray(input.files) ? input.files : []
      if (rawFiles.length === 0) throw new Error('files 至少需要一个文件')
      if (rawFiles.length > MAX_PRESENT_FILES) {
        throw new Error(`一次最多声明 ${MAX_PRESENT_FILES} 个文件；请只保留真正要交给用户的成品`)
      }

      const presented: PresentedFile[] = []
      const rejected: Array<{ path: string; reason: string }> = []

      for (const item of rawFiles) {
        const entry = item as Record<string, unknown>
        const rawPath = typeof entry.path === 'string' ? entry.path.trim() : ''
        if (!rawPath) {
          rejected.push({ path: '(空路径)', reason: 'path 不能为空' })
          continue
        }

        const absPath = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)

        if (!withinAllowedRoots(absPath, allowedRoots)) {
          rejected.push({ path: rawPath, reason: '路径不在本会话已授权的目录范围内' })
          continue
        }

        let stat
        try {
          stat = statSync(absPath)
        } catch {
          rejected.push({ path: rawPath, reason: '文件不存在或无法访问' })
          continue
        }
        if (!stat.isFile()) {
          rejected.push({ path: rawPath, reason: '不是普通文件' })
          continue
        }
        if (!existsSync(absPath)) {
          rejected.push({ path: rawPath, reason: '文件不存在' })
          continue
        }

        const { mediaKind } = classify(absPath)
        presented.push({
          path: absPath,
          name: basename(absPath),
          description: typeof entry.description === 'string' && entry.description.trim()
            ? entry.description.trim()
            : undefined,
          size: stat.size,
          mediaKind,
          inlinePreview: stat.size <= MAX_INLINE_BYTES,
        })
      }

      if (presented.length === 0) {
        throw new Error(`没有任何文件可以声明：${rejected.map((r) => `${r.path}（${r.reason}）`).join('；')}`)
      }

      return jsonToolResult({
        presented,
        count: presented.length,
        rejected: rejected.length > 0 ? rejected : undefined,
        note: '已在回复中为用户建立交付卡；只建立指针，未复制或修改文件。',
      })
    },
  })] as ToolDefinition[]
}

/**
 * 构建 Present 工具。
 * 自动任务、协作子会话与外部 Bridge 没有可见的交付卡承载，不给该工具。
 */
export function buildPiPresentTools(sdk: PiSdk, ctx: PresentToolsContext): ToolDefinition[] {
  if (ctx.triggeredBy === 'automation' || ctx.triggeredBy === 'delegation' || ctx.triggeredBy === 'external') {
    return []
  }
  try {
    return buildPresentTool(sdk, ctx)
  } catch (error) {
    console.error('[交付物] 注入 Present 工具失败:', error)
    return []
  }
}
