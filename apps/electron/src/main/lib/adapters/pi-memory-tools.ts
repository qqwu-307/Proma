/**
 * pi-memory-tools - 协作记忆工具族
 *
 * 在 workspace-memory-service 之上暴露给 Agent：
 * - MemoryInspect：只读总览（索引/个人画像/主题文件与 revision）
 * - MemorySearch：在 memory/*.md 内关键词检索
 * - MemoryUpdate：版本校验写入（乐观锁，避免覆盖他人修改），写入前自动快照
 * - MemoryHistory：列出/读取历史版本
 * - MemoryArchive：可恢复归档（移出有效入口，内容不删）
 * - MemoryInitialize：确保 MEMORY.md 存在（幂等脚手架）
 *
 * 安全边界：只操作当前工作区 memory/；automation/delegation 不写记忆。
 */

import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import { serializePiToolResultPayload } from './pi-tool-result-json'
import {
  inspectWorkspaceMemory,
  searchWorkspaceMemory,
  updateWorkspaceMemory,
  listMemoryHistory,
  readMemoryHistorySnapshot,
  archiveWorkspaceMemory,
  initializeWorkspaceMemory,
  readWorkspaceMemoryContent,
} from '../workspace-memory-service'

type PiSdk = typeof import('@earendil-works/pi-coding-agent')

export interface MemoryToolsContext {
  workspaceSlug?: string
  triggeredBy?: string
}

function jsonToolResult(payload: unknown): AgentToolResult<unknown> {
  const serialized = serializePiToolResultPayload(payload)
  return {
    content: [{ type: 'text', text: serialized.text }],
    details: serialized.details,
  } as AgentToolResult<unknown>
}

function requireWorkspace(ctx: MemoryToolsContext): string {
  if (!ctx.workspaceSlug) {
    throw new Error('当前会话没有工作区，无法访问协作记忆')
  }
  return ctx.workspaceSlug
}

function buildInspectTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemoryInspect',
    label: '读取记忆总览',
    description: 'Read the workspace collaboration memory: whether MEMORY.md exists, the personal profile file, every topic file with its revision, and the memory directory path. Read-only; does not mark reviewed.',
    promptSnippet: 'Read the memory index and topic list before writing, so you update the right file instead of duplicating a theme.',
    parameters: Type.Object({}),
    async execute() {
      const slug = requireWorkspace(ctx)
      const inspection = inspectWorkspaceMemory(slug)
      return jsonToolResult({
        memoryDir: inspection.memoryDir,
        indexExists: inspection.indexExists,
        index: inspection.index,
        userProfile: inspection.userProfile,
        topics: inspection.topics,
        topicCount: inspection.topics.length,
      })
    },
  })] as ToolDefinition[]
}

function buildSearchTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemorySearch',
    label: '检索协作记忆',
    description: 'Search all memory/*.md files by keywords and return line-level snippets with file, line and score. Use when the memory index is long or you are unsure which topic file holds a fact; read the full file only when the snippet is insufficient.',
    promptSnippet: 'Locate the right memory topic with a keyword search instead of reading every file.',
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 500, description: 'Keywords separated by spaces. All terms should ideally match.' }),
      limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100, description: 'Max hits to return, default 20.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      if (!query) throw new Error('query 必填')
      const limit = typeof input.limit === 'number' ? input.limit : 20
      const result = searchWorkspaceMemory(slug, query, limit)
      return jsonToolResult({
        query,
        scannedFiles: result.scannedFiles,
        hitCount: result.hits.length,
        hits: result.hits,
      })
    },
  })] as ToolDefinition[]
}

function buildUpdateTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemoryUpdate',
    label: '写入协作记忆',
    description: 'Version-checked write to one memory file. Pass expectedRevision from MemoryInspect to avoid overwriting someone else’s edit; a mismatch aborts without writing. Pass expectedRevision=null to require the file not exist yet, or omit it to skip the check (only for first-time scaffolding). The previous content is snapshotted to memory/.history before writing. Prefer single-fact edits over rewriting a whole file.',
    promptSnippet: 'Update memory with a revision check so concurrent edits are never silently lost.',
    parameters: Type.Object({
      relativePath: Type.String({ minLength: 1, description: 'Path relative to memory/, e.g. MEMORY.md or topic.md. Hidden .history/.archive paths are rejected.' }),
      content: Type.String({ minLength: 1, description: 'Full new file content. For index/topic files keep unrelated lines intact.' }),
      expectedRevision: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: 'Current revision from MemoryInspect. null means the file must not exist. Omit to skip the check.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const relativePath = typeof input.relativePath === 'string' ? input.relativePath.trim() : ''
      const content = typeof input.content === 'string' ? input.content : ''
      if (!relativePath) throw new Error('relativePath 必填')
      if (!content.trim()) throw new Error('content 不能为空')

      let expected: string | null | undefined
      if ('expectedRevision' in input) {
        const raw = input.expectedRevision
        expected = raw === null ? null : typeof raw === 'string' ? raw.trim() : undefined
      }

      const result = updateWorkspaceMemory(slug, relativePath, content, expected)
      return jsonToolResult({
        relativePath: result.relativePath,
        revision: result.revision,
        previousRevision: result.previousRevision,
        bytes: result.bytes,
        historySaved: result.historySaved,
        note: result.historySaved ? '旧内容已存入 memory/.history，可用 MemoryHistory 回溯。' : undefined,
      })
    },
  })] as ToolDefinition[]
}

function buildHistoryTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemoryHistory',
    label: '查看记忆历史',
    description: 'List saved versions of a memory file (newest first), or read one snapshot’s content by passing snapshotRelativePath. Read-only.',
    promptSnippet: 'Check what a memory file looked like before, or restore facts from a snapshot.',
    parameters: Type.Object({
      relativePath: Type.Optional(Type.String({ description: 'Memory file path relative to memory/, e.g. MEMORY.md.' })),
      snapshotRelativePath: Type.Optional(Type.String({ description: 'Exact .history/... path returned by a previous listing, to read its content.' })),
      limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50, description: 'Max versions to list, default 20.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const snapshotRelativePath = typeof input.snapshotRelativePath === 'string' ? input.snapshotRelativePath.trim() : ''

      if (snapshotRelativePath) {
        const snapshot = readMemoryHistorySnapshot(slug, snapshotRelativePath)
        return jsonToolResult({ snapshotRelativePath, revision: snapshot.revision, content: snapshot.content })
      }

      const relativePath = typeof input.relativePath === 'string' ? input.relativePath.trim() : ''
      if (!relativePath) throw new Error('relativePath 或 snapshotRelativePath 至少提供一个')
      const limit = typeof input.limit === 'number' ? input.limit : 20
      const versions = listMemoryHistory(slug, relativePath, limit)
      return jsonToolResult({
        relativePath,
        versionCount: versions.length,
        versions,
        note: versions.length === 0 ? '该文件还没有历史快照（首次写入时才会生成）。' : undefined,
      })
    },
  })] as ToolDefinition[]
}

function buildArchiveTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemoryArchive',
    label: '归档记忆主题',
    description: 'Recoverably archive one memory topic: move it to memory/.archive/<timestamp>/, and if you also supply newIndexContent with the matching expectedIndexRevision, atomically replace MEMORY.md so the removed route no longer appears. Content is never deleted. Only archive files you verified as expired or superseded — age alone is not expiry.',
    promptSnippet: 'Retire an outdated memory topic without deleting it, and update the index route in the same call.',
    parameters: Type.Object({
      relativePath: Type.String({ minLength: 1, description: 'Topic file path relative to memory/ (not MEMORY.md).' }),
      newIndexContent: Type.Optional(Type.String({ description: 'Optional full new MEMORY.md content with that route removed. Omit if you will update the index separately.' })),
      expectedIndexRevision: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: 'Current MEMORY.md revision from MemoryInspect, to guard the index write.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const relativePath = typeof input.relativePath === 'string' ? input.relativePath.trim() : ''
      if (!relativePath) throw new Error('relativePath 必填')

      const newIndexContent = typeof input.newIndexContent === 'string' ? input.newIndexContent : null
      let expectedIndexRevision: string | null | undefined
      if ('expectedIndexRevision' in input) {
        const raw = input.expectedIndexRevision
        expectedIndexRevision = raw === null ? null : typeof raw === 'string' ? raw.trim() : undefined
      }

      const result = archiveWorkspaceMemory(slug, relativePath, newIndexContent, expectedIndexRevision)
      return jsonToolResult({
        archivedFrom: result.archivedFrom,
        archivedTo: result.archivedTo,
        indexUpdated: result.indexUpdated,
        indexRevision: result.indexRevision,
        note: '内容已移入 memory/.archive 可恢复；未删除任何内容。',
      })
    },
  })] as ToolDefinition[]
}

function buildInitializeTool(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'MemoryInitialize',
    label: '初始化记忆索引',
    description: 'Ensure memory/MEMORY.md exists with a truthful scaffold index; append an explicit memory-maintenance section pointing to the project AGENTS.md when provided. Idempotent: existing files are never overwritten. Does not create a personal profile (that needs real facts).',
    promptSnippet: 'When a workspace has no memory index yet, initialize it once instead of hand-writing the scaffold.',
    parameters: Type.Object({
      agentsMdPath: Type.Optional(Type.String({ description: 'Optional absolute path of the project AGENTS.md to reference in the maintenance section.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const result = initializeWorkspaceMemory(slug)
      const input = params as Record<string, unknown>
      const agentsMdPath = typeof input.agentsMdPath === 'string' ? input.agentsMdPath.trim() : ''

      // 若索引新建且提供了项目规则路径，补一行路由提示（只在新建立时做，避免改动用户内容）
      if (result.indexCreated && agentsMdPath) {
        try {
          const current = readWorkspaceMemoryContent(slug, 'MEMORY.md')
          const addition = `\n## 项目护栏\n\n- 项目规则与红线见 [AGENTS.md](${agentsMdPath})，不看会犯错的结构、命令与边界都在那里。\n`
          updateWorkspaceMemory(
            slug,
            'MEMORY.md',
            current.content.trimEnd() + '\n' + addition,
            current.revision,
          )
        } catch (error) {
          console.error('[记忆] 追加项目护栏链接失败:', error)
        }
      }

      const final = readWorkspaceMemoryContent(slug, 'MEMORY.md')
      return jsonToolResult({
        memoryDir: result.memoryDir,
        indexCreated: result.indexCreated,
        indexRevision: final.revision,
        notice: result.notice,
      })
    },
  })] as ToolDefinition[]
}

/**
 * 构建记忆工具族。
 * automation / delegation / external 来源只保留只读工具，不写记忆。
 */
export function buildPiMemoryTools(sdk: PiSdk, ctx: MemoryToolsContext): ToolDefinition[] {
  if (!ctx.workspaceSlug) return []

  const tools: ToolDefinition[] = []
  const readOnlySource =
    ctx.triggeredBy === 'automation' ||
    ctx.triggeredBy === 'delegation' ||
    ctx.triggeredBy === 'external'

  try {
    tools.push(...buildInspectTool(sdk, ctx))
    tools.push(...buildSearchTool(sdk, ctx))
    tools.push(...buildHistoryTool(sdk, ctx))
  } catch (error) {
    console.error('[记忆] 注入只读工具失败:', error)
  }

  if (!readOnlySource) {
    try {
      tools.push(...buildUpdateTool(sdk, ctx))
      tools.push(...buildArchiveTool(sdk, ctx))
      tools.push(...buildInitializeTool(sdk, ctx))
    } catch (error) {
      console.error('[记忆] 注入写入工具失败:', error)
    }
  }

  return tools
}
