/**
 * pi-layered-memory-tools - L0-L5 分层记忆工具族
 *
 * 与 pi-memory-tools（L1/L3 通用读写）互补，本文件提供分层专属能力：
 * - ConstitutionInspect：读取 L0 宪法层（只读，Agent 不可写）
 * - ArchiveToRaw / RawList / RawRead：L5 原始层（只追加）
 * - MemoryPending / MemoryConfirm / MemoryReject：人工闸门
 * - SceneList / SceneInspect / SceneCreate / SceneUpdate / SceneArchive：L2 场景层
 * - SessionHandoff：S0 交接文档
 * - LayeredMemoryInspect：分层总览
 *
 * 权限：automation / delegation / external 只拿只读工具，不写宪法/场景/闸门。
 */

import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import { serializePiToolResultPayload } from './pi-tool-result-json'
import {
  readConstitution,
  ensureConstitution,
  appendToRaw,
  listRawEntries,
  readRawEntry,
  searchRaw,
  createMemoryPending,
  listMemoryPending,
  confirmMemoryPending,
  rejectMemoryPending,
  listScenes,
  inspectScene,
  createScene,
  updateSceneFile,
  archiveScene,
  writeSessionHandoff,
  readSessionHandoff,
  buildHandoffScaffold,
  inspectLayeredMemory,
  refreshSceneIndex,
} from '../workspace-layered-memory-service'

type PiSdk = typeof import('@earendil-works/pi-coding-agent')

export interface LayeredMemoryToolsContext {
  workspaceSlug?: string
  sessionId?: string
  triggeredBy?: string
}

function jsonToolResult(payload: unknown): AgentToolResult<unknown> {
  const serialized = serializePiToolResultPayload(payload)
  return {
    content: [{ type: 'text', text: serialized.text }],
    details: serialized.details,
  } as AgentToolResult<unknown>
}

function requireWorkspace(ctx: LayeredMemoryToolsContext): string {
  if (!ctx.workspaceSlug) throw new Error('当前会话没有工作区，无法访问分层记忆')
  return ctx.workspaceSlug
}

function requireSession(ctx: LayeredMemoryToolsContext): { workspaceSlug: string; sessionId: string } {
  const workspaceSlug = requireWorkspace(ctx)
  if (!ctx.sessionId) throw new Error('当前会话缺少 sessionId，无法访问交接文档')
  return { workspaceSlug, sessionId: ctx.sessionId }
}

// ===== L0 宪法层 =====

function buildConstitutionTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ConstitutionInspect',
    label: '读取工作台宪法',
    description: 'Read the L0 constitution (memory/constitution.md): the non-negotiable host contract covering sovereignty, read/write isolation and permission layering. Read-only. Pass createIfMissing=true only when the user explicitly asks to establish the constitution; existing files are never overwritten.',
    promptSnippet: 'The constitution outranks every other rule; read it before deciding whether an action is allowed.',
    parameters: Type.Object({
      createIfMissing: Type.Optional(Type.Boolean({ description: 'Create the scaffold only when it does not exist yet. Requires the user explicitly asking for it.' })),
      projectName: Type.Optional(Type.String({ description: 'Optional project name used in the scaffold title.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      if (input.createIfMissing === true) {
        const created = ensureConstitution(slug, typeof input.projectName === 'string' ? input.projectName : undefined)
        return jsonToolResult({
          created: created.created,
          path: created.snapshot.path,
          revision: created.snapshot.revision,
          nonWhitespaceChars: created.snapshot.nonWhitespaceChars,
          content: created.snapshot.content,
          note: created.created ? '已建立宪法层骨架；只有用户能修改它。' : '宪法层已存在，未做改动。',
        })
      }
      const snapshot = readConstitution(slug)
      return jsonToolResult({
        exists: snapshot.exists,
        path: snapshot.path,
        revision: snapshot.revision,
        nonWhitespaceChars: snapshot.nonWhitespaceChars,
        content: snapshot.content,
        note: snapshot.exists ? undefined : '宪法层尚未建立；以下是默认契约内容（未落盘）。可提示用户用 createIfMissing 建立。',
      })
    },
  })] as ToolDefinition[]
}

// ===== L5 原始层 =====

function buildRawTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  const tools: ToolDefinition[] = []

  tools.push(sdk.defineTool({
    name: 'RawList',
    label: '列出原始层',
    description: 'List records in the L5 raw layer (memory/.raw), newest first. The raw layer is append-only: records are never edited or deleted. Read-only.',
    promptSnippet: 'Check what raw evidence already exists before re-deriving it.',
    parameters: Type.Object({
      limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200, description: 'Max entries, default 50.' })),
      query: Type.Optional(Type.String({ description: 'Optional keyword filter; runs a search across raw records.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      if (query) {
        return jsonToolResult({ query, hits: searchRaw(slug, query, 30) })
      }
      const limit = typeof input.limit === 'number' ? input.limit : 50
      return jsonToolResult({ entries: listRawEntries(slug, limit) })
    },
  }))

  tools.push(sdk.defineTool({
    name: 'RawRead',
    label: '读取原始记录',
    description: 'Read one record from the L5 raw layer by its .raw/... path. Read-only.',
    parameters: Type.Object({
      relativePath: Type.String({ minLength: 1, description: 'Path relative to memory/, must start with .raw/.' }),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const relativePath = typeof input.relativePath === 'string' ? input.relativePath.trim() : ''
      if (!relativePath) throw new Error('relativePath 必填')
      const record = readRawEntry(slug, relativePath)
      return jsonToolResult({ relativePath, revision: record.revision, content: record.content })
    },
  }))

  const readOnly = isReadOnlySource(ctx)
  if (!readOnly) {
    tools.push(sdk.defineTool({
      name: 'ArchiveToRaw',
      label: '沉淀到原始层',
      description: 'Append a record to the L5 raw layer (memory/.raw). Append-only by design: it never overwrites or deletes existing records, and a duplicate title gets a numeric suffix. Use it to sink expired topics, superseded notes, or unadopted candidates so nothing is lost.',
      promptSnippet: 'Sink outdated or unadopted material into the append-only raw layer instead of deleting it.',
      parameters: Type.Object({
        title: Type.String({ minLength: 1, maxLength: 120, description: 'Short record title; used in the file name.' }),
        content: Type.String({ minLength: 1, description: 'Record body to preserve.' }),
        topic: Type.Optional(Type.String({ description: 'Optional topic label for retrieval.' })),
        source: Type.Optional(Type.String({ description: 'Where this record came from, e.g. memory/old-topic.md.' })),
      }),
      async execute(_toolCallId, params) {
        const slug = requireWorkspace(ctx)
        const input = params as Record<string, unknown>
        const title = typeof input.title === 'string' ? input.title.trim() : ''
        const content = typeof input.content === 'string' ? input.content : ''
        if (!title) throw new Error('title 必填')
        if (!content.trim()) throw new Error('content 不能为空')
        const result = appendToRaw(slug, title, content, {
          topic: typeof input.topic === 'string' ? input.topic : undefined,
          source: typeof input.source === 'string' ? input.source : undefined,
        })
        return jsonToolResult({ ...result, note: '已追加到原始层；不会被后续覆盖。' })
      },
    }))
  }

  return tools
}

// ===== 人工闸门 =====

function buildPendingTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  const tools: ToolDefinition[] = []

  tools.push(sdk.defineTool({
    name: 'MemoryPending',
    label: '列出待确认候选',
    description: 'List memory candidates waiting for user confirmation in memory/.pending. Candidates are NOT facts until confirmed; do not cite them as established knowledge. Read-only.',
    promptSnippet: 'Show the user any auto-distilled candidates still awaiting confirmation.',
    parameters: Type.Object({}),
    async execute() {
      const slug = requireWorkspace(ctx)
      const entries = listMemoryPending(slug)
      return jsonToolResult({
        count: entries.length,
        entries,
        note: entries.length > 0 ? '这些是候选，须用户确认后才能当作事实使用。' : undefined,
      })
    },
  }))

  if (isReadOnlySource(ctx)) return tools

  tools.push(sdk.defineTool({
    name: 'MemorySubmitPending',
    label: '提交记忆候选',
    description: 'Submit an auto-distilled memory candidate into memory/.pending for the user to confirm. Use this instead of writing straight into the topic layer when the knowledge is inferred rather than user-stated or verified. The candidate is not a fact until confirmed.',
    promptSnippet: 'When you infer something worth remembering but the user has not confirmed it, submit it as a pending candidate.',
    parameters: Type.Object({
      topic: Type.String({ minLength: 1, maxLength: 60, description: 'Topic name for the candidate file.' }),
      content: Type.String({ minLength: 1, description: 'Candidate body.' }),
      source: Type.Optional(Type.String({ description: 'Evidence source, e.g. session id or file path.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const topic = typeof input.topic === 'string' ? input.topic.trim() : ''
      const content = typeof input.content === 'string' ? input.content : ''
      if (!topic) throw new Error('topic 必填')
      if (!content.trim()) throw new Error('content 不能为空')
      const result = createMemoryPending(slug, topic, content, typeof input.source === 'string' ? input.source : undefined)
      return jsonToolResult({ ...result, note: '已进入待确认区；用户确认前不得当作既有事实。' })
    },
  }))

  tools.push(sdk.defineTool({
    name: 'MemoryConfirm',
    label: '确认记忆候选',
    description: 'Promote one pending candidate into the memory topic layer after the USER confirms. Refuses when the target topic already exists, so existing facts are never overwritten. Only call after explicit user approval.',
    promptSnippet: 'Only after the user approves a candidate, promote it into the topic layer.',
    parameters: Type.Object({
      pendingRelativePath: Type.String({ minLength: 1, description: 'Candidate path returned by MemoryPending, e.g. .pending/topic.md.' }),
      targetTopic: Type.String({ minLength: 1, maxLength: 60, description: 'Topic file name without .md.' }),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const pendingRelativePath = typeof input.pendingRelativePath === 'string' ? input.pendingRelativePath.trim() : ''
      const targetTopic = typeof input.targetTopic === 'string' ? input.targetTopic.trim() : ''
      if (!pendingRelativePath) throw new Error('pendingRelativePath 必填')
      if (!targetTopic) throw new Error('targetTopic 必填')
      const result = confirmMemoryPending(slug, pendingRelativePath, targetTopic)
      return jsonToolResult({ ...result, note: '已进入正式记忆层；请同步更新 MEMORY.md 的路由。' })
    },
  }))

  tools.push(sdk.defineTool({
    name: 'MemoryReject',
    label: '拒绝记忆候选',
    description: 'Reject one pending candidate: sink it into the append-only raw layer instead of deleting it, so the reasoning is still recoverable.',
    parameters: Type.Object({
      pendingRelativePath: Type.String({ minLength: 1, description: 'Candidate path returned by MemoryPending.' }),
      reason: Type.Optional(Type.String({ description: 'Why it was not adopted.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const pendingRelativePath = typeof input.pendingRelativePath === 'string' ? input.pendingRelativePath.trim() : ''
      if (!pendingRelativePath) throw new Error('pendingRelativePath 必填')
      const result = rejectMemoryPending(slug, pendingRelativePath, typeof input.reason === 'string' ? input.reason : undefined)
      return jsonToolResult({ ...result, note: '未采纳的候选已沉淀到原始层，未删除。' })
    },
  }))

  return tools
}

// ===== L2 场景层 =====

function buildSceneTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  const tools: ToolDefinition[] = []

  tools.push(sdk.defineTool({
    name: 'SceneList',
    label: '列出场景',
    description: 'List the responsibility scenes of this project (memory/scenes/*): position title, private-memory size, skill count. Read-only.',
    promptSnippet: 'Check which scenes exist before assuming a responsibility area.',
    parameters: Type.Object({}),
    async execute() {
      const slug = requireWorkspace(ctx)
      const scenes = listScenes(slug)
      return jsonToolResult({ count: scenes.length, scenes })
    },
  }))

  tools.push(sdk.defineTool({
    name: 'SceneInspect',
    label: '读取场景',
    description: 'Read one scene: its position card, persona, private memory and private skill list. Read-only.',
    parameters: Type.Object({
      scene: Type.String({ minLength: 1, description: 'Scene slug.' }),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
      if (!scene) throw new Error('scene 必填')
      const detail = inspectScene(slug, scene)
      return jsonToolResult({
        slug: detail.slug,
        position: detail.position,
        persona: detail.persona,
        memory: detail.memory,
        skills: detail.skills,
      })
    },
  }))

  if (isReadOnlySource(ctx)) return tools

  tools.push(sdk.defineTool({
    name: 'SceneCreate',
    label: '建立场景',
    description: 'Create a responsibility scene under memory/scenes/<slug>/ with a position card (what it owns), optional persona (environment/tools/layout) and optional private memory. Refuses if the scene already exists. Keep the private memory tiny: it is for高频职责, not a knowledge base.',
    promptSnippet: 'When the user defines a new responsibility area within this project, create a scene with a small position card.',
    parameters: Type.Object({
      scene: Type.String({ minLength: 1, maxLength: 60, description: 'Scene slug, single path segment.' }),
      position: Type.String({ minLength: 1, description: 'Position card: what this scene owns and its core direction.' }),
      persona: Type.Optional(Type.String({ description: 'Scene persona: environment, available tools, window layout.' })),
      memory: Type.Optional(Type.String({ description: 'Private memory: credentials-by-reference and operating rules. Keep it minimal.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
      const position = typeof input.position === 'string' ? input.position : ''
      if (!scene) throw new Error('scene 必填')
      if (!position.trim()) throw new Error('position 不能为空')
      const result = createScene(slug, scene, {
        position,
        persona: typeof input.persona === 'string' ? input.persona : undefined,
        memory: typeof input.memory === 'string' ? input.memory : undefined,
      })
      const index = refreshSceneIndex(slug)
      return jsonToolResult({ ...result, sceneCount: index.sceneCount })
    },
  }))

  tools.push(sdk.defineTool({
    name: 'SceneUpdate',
    label: '更新场景文件',
    description: 'Update one fixed file of a scene (position/persona/memory) with an optional revision check. A revision mismatch aborts without writing, so concurrent edits are never silently lost.',
    parameters: Type.Object({
      scene: Type.String({ minLength: 1, description: 'Scene slug.' }),
      file: Type.Union([Type.Literal('position'), Type.Literal('persona'), Type.Literal('memory')], { description: 'Which scene file to update.' }),
      content: Type.String({ minLength: 1, description: 'Full new content.' }),
      expectedRevision: Type.Optional(Type.Union([Type.String(), Type.Null()], { description: 'Current revision from SceneInspect; null means the file must not exist yet.' })),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
      const file = input.file
      const content = typeof input.content === 'string' ? input.content : ''
      if (!scene) throw new Error('scene 必填')
      if (file !== 'position' && file !== 'persona' && file !== 'memory') throw new Error('file 必须是 position / persona / memory')
      if (!content.trim()) throw new Error('content 不能为空')
      let expected: string | null | undefined
      if ('expectedRevision' in input) {
        const raw = input.expectedRevision
        expected = raw === null ? null : typeof raw === 'string' ? raw.trim() : undefined
      }
      const result = updateSceneFile(slug, scene, file, content, expected)
      refreshSceneIndex(slug)
      return jsonToolResult(result)
    },
  }))

  tools.push(sdk.defineTool({
    name: 'SceneArchive',
    label: '归档场景',
    description: 'Archive a scene: sink its content into the append-only raw layer and move the scene directory out of the active area. Nothing is deleted.',
    parameters: Type.Object({
      scene: Type.String({ minLength: 1, description: 'Scene slug.' }),
    }),
    async execute(_toolCallId, params) {
      const slug = requireWorkspace(ctx)
      const input = params as Record<string, unknown>
      const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
      if (!scene) throw new Error('scene 必填')
      const result = archiveScene(slug, scene)
      refreshSceneIndex(slug)
      return jsonToolResult({ ...result, note: '场景已归档到原始层，内容保留可恢复。' })
    },
  }))

  return tools
}

// ===== S0 交接 =====

function buildHandoffTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  const tools: ToolDefinition[] = []

  tools.push(sdk.defineTool({
    name: 'SessionHandoffRead',
    label: '读取会话交接',
    description: 'Read this session\'s handoff document (S0). When taking over from a previous instance, read it first to recover position, progress, decisions and open items. Read-only.',
    promptSnippet: 'If you are continuing someone else\'s work, read the handoff document first.',
    parameters: Type.Object({}),
    async execute() {
      const { workspaceSlug, sessionId } = requireSession(ctx)
      const handoff = readSessionHandoff(workspaceSlug, sessionId)
      return jsonToolResult({
        exists: handoff.exists,
        path: handoff.path,
        revision: handoff.revision,
        content: handoff.content,
        note: handoff.exists ? undefined : '尚未建立交接文档；以下是模板（未落盘）。',
      })
    },
  }))

  if (isReadOnlySource(ctx)) return tools

  tools.push(sdk.defineTool({
    name: 'SessionHandoffWrite',
    label: '写入会话交接',
    description: 'Write this session\'s handoff document (S0) before context runs out or a model switch happens, so the next instance can take over seamlessly. Pass the full document; omitted sections should stay as explicit empty markers rather than being dropped.',
    promptSnippet: 'Before a handoff or model switch, write the structured S0 so nothing critical is lost.',
    parameters: Type.Object({
      content: Type.Optional(Type.String({ description: 'Full handoff document. Omit to get the scaffold template without writing.' })),
    }),
    async execute(_toolCallId, params) {
      const { workspaceSlug, sessionId } = requireSession(ctx)
      const input = params as Record<string, unknown>
      const content = typeof input.content === 'string' ? input.content : ''
      if (!content.trim()) {
        return jsonToolResult({
          written: false,
          scaffold: buildHandoffScaffold(),
          note: '未写入；以下为模板，填好后带着 content 再次调用。',
        })
      }
      const result = writeSessionHandoff(workspaceSlug, sessionId, content)
      return jsonToolResult({ written: true, path: result.path, revision: result.revision })
    },
  }))

  return tools
}

// ===== 分层总览 =====

function buildOverviewTool(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'LayeredMemoryInspect',
    label: '分层记忆总览',
    description: 'One-call overview of the layered memory: constitution status, scene list, raw-record count and pending-candidate count. Read-only. Use it before deciding which layer to read or write.',
    promptSnippet: 'Get the whole layered-memory picture in one call before acting.',
    parameters: Type.Object({}),
    async execute() {
      const slug = requireWorkspace(ctx)
      return jsonToolResult(inspectLayeredMemory(slug))
    },
  })] as ToolDefinition[]
}

function isReadOnlySource(ctx: LayeredMemoryToolsContext): boolean {
  return ctx.triggeredBy === 'automation' || ctx.triggeredBy === 'delegation' || ctx.triggeredBy === 'external'
}

/**
 * 构建分层记忆工具族。
 */
export function buildPiLayeredMemoryTools(sdk: PiSdk, ctx: LayeredMemoryToolsContext): ToolDefinition[] {
  if (!ctx.workspaceSlug) return []

  const tools: ToolDefinition[] = []
  const groups: Array<[string, () => ToolDefinition[]]> = [
    ['宪法层', () => buildConstitutionTools(sdk, ctx)],
    ['原始层', () => buildRawTools(sdk, ctx)],
    ['人工闸门', () => buildPendingTools(sdk, ctx)],
    ['场景层', () => buildSceneTools(sdk, ctx)],
    ['会话交接', () => buildHandoffTools(sdk, ctx)],
    ['分层总览', () => buildOverviewTool(sdk, ctx)],
  ]

  for (const [label, build] of groups) {
    try {
      tools.push(...build())
    } catch (error) {
      console.error(`[分层记忆] 注入${label}工具失败:`, error)
    }
  }

  return tools
}
