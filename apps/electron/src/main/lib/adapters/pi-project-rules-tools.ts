/**
 * pi-project-rules-tools - 项目规则与项目地图的 Agent 工具族
 *
 * 把 project-rules-service 的能力暴露给 Agent：
 * - ProjectInstructionsInspect：只读，报告项目规则现状、revision、待迁移项
 * - ProjectInstructionsMaintain：建立骨架 / 补全受管区块 / 返回迁移任务
 * - ProjectInstructionsMigrate：语义合并一个 legacy CLAUDE.md 到同目录 AGENTS.md
 * - ProjectMapInspect：读取项目地图（字符数、revision、修改/复查时间）
 * - ProjectMapReviewComplete：记录实际完成的复查
 *
 * 安全边界：只读写用户已授权项目根内的文件；写入前读原文、最小增量、写后回读校验。
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Type } from 'typebox'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import { serializePiToolResultPayload } from './pi-tool-result-json'
import { getAgentWorkspace, getAgentWorkspaceBySlug } from '../agent-workspace-manager'
import {
  inspectProjectRules,
  maintainProjectRules,
  getProjectMapReview,
  recordProjectMapReview,
  computeRevision,
  countNonWhitespace,
  writeFileVerified,
  type ProjectRulesInspection,
} from '../project-rules-service'
import { canonicalizeProjectPath } from '../project-instruction-resolver'

type PiSdk = typeof import('@earendil-works/pi-coding-agent')

/** 本工具族需要的上下文（与 PiBuiltinToolsContext 兼容的子集） */
export interface ProjectRulesToolsContext {
  workspaceSlug?: string
  agentCwd?: string
  triggeredBy?: string
}

function jsonToolResult(payload: unknown): AgentToolResult<unknown> {
  const serialized = serializePiToolResultPayload(payload)
  return {
    content: [{ type: 'text', text: serialized.text }],
    details: serialized.details,
  } as AgentToolResult<unknown>
}

/**
 * 解析当前会话的项目根。
 * 优先使用工作区登记的本地项目根，其次退回 Agent cwd。
 */
export function resolveProjectRootForTools(ctx: ProjectRulesToolsContext): string | null {
  if (ctx.workspaceSlug) {
    try {
      const workspace = getAgentWorkspaceBySlug(ctx.workspaceSlug) ?? getAgentWorkspace(ctx.workspaceSlug)
      if (workspace?.projectRootPath && existsSync(workspace.projectRootPath)) {
        return canonicalizeProjectPath(workspace.projectRootPath)
      }
    } catch {
      // 工作区查询失败时退回 cwd
    }
  }
  if (ctx.agentCwd && existsSync(ctx.agentCwd)) {
    return canonicalizeProjectPath(ctx.agentCwd)
  }
  return null
}

/** 把 Inspect 结果裁剪成工具返回结构 */
function summarizeInspection(inspection: ProjectRulesInspection): Record<string, unknown> {
  return {
    projectRoot: inspection.projectRoot,
    agentsMd: inspection.agentsMd
      ? {
          path: inspection.agentsMd.path,
          relativePath: inspection.agentsMd.relativePath,
          revision: inspection.agentsMd.revision,
          nonWhitespaceChars: inspection.agentsMd.nonWhitespaceChars,
          modifiedAt: inspection.agentsMd.modifiedAt,
        }
      : null,
    legacySources: inspection.legacySources.map((source) => ({
      path: source.path,
      relativePath: source.relativePath,
      revision: source.revision,
      nonWhitespaceChars: source.nonWhitespaceChars,
    })),
    pendingMigrations: inspection.pendingMigrations,
    diagnostics: inspection.diagnostics,
  }
}

function buildInspectTool(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ProjectInstructionsInspect',
    label: '检查项目规则',
    description: 'Read the canonical project AGENTS.md and every legacy CLAUDE.md variant inside the authorized project root, with their content revisions and pending migration IDs. Read-only: no writes, no conflict resolution. Read this before Maintain or Migrate so you act on current content, not a guess.',
    promptSnippet: 'Before creating or merging project rules, inspect what already exists and which legacy files still need migration.',
    parameters: Type.Object({}),
    async execute() {
      const projectRoot = resolveProjectRootForTools(ctx)
      if (!projectRoot) {
        throw new Error('当前会话没有可用的项目根目录，无法检查项目规则')
      }
      const inspection = inspectProjectRules(projectRoot)
      return jsonToolResult(summarizeInspection(inspection))
    },
  })] as ToolDefinition[]
}

function buildMaintainTool(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ProjectInstructionsMaintain',
    label: '维护项目规则',
    description: 'One-time authorized project setup: create an AGENTS.md scaffold when missing (never overwriting existing user content), append the managed memory-maintenance block only if absent, and report legacy CLAUDE.md files that still need semantic migration. Preserve user files; verify by re-reading after write. Never claim completion while pending migrations remain.',
    promptSnippet: 'When a project has no AGENTS.md or is missing the managed memory block, maintain it once instead of hand-writing a whole file.',
    parameters: Type.Object({
      projectName: Type.Optional(Type.String({ description: 'Optional project display name used only when creating a new scaffold.' })),
    }),
    async execute(_toolCallId, params) {
      const projectRoot = resolveProjectRootForTools(ctx)
      if (!projectRoot) {
        throw new Error('当前会话没有可用的项目根目录，无法维护项目规则')
      }
      const rawName = (params as Record<string, unknown>).projectName
      const projectName = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : undefined
      const result = maintainProjectRules(projectRoot, projectName)
      return jsonToolResult({
        projectRoot: result.projectRoot,
        created: result.created,
        memoryBlockAdded: result.memoryBlockAdded,
        changed: result.changed,
        notice: result.notice,
        agentsMd: result.agentsMd
          ? {
              path: result.agentsMd.path,
              revision: result.agentsMd.revision,
              nonWhitespaceChars: result.agentsMd.nonWhitespaceChars,
            }
          : null,
        pendingMigrations: result.pendingMigrations,
        nextStep: result.pendingMigrations.length > 0
          ? '存在 legacy CLAUDE.md，需要逐个调用 ProjectInstructionsMigrate 做语义合并后才能算完成。'
          : undefined,
      })
    },
  })] as ToolDefinition[]
}

function buildMigrateTool(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ProjectInstructionsMigrate',
    label: '迁移 legacy 项目规则',
    description: 'Semantically merge both rule files: preserve valid requirements, deduplicate, resolve conflicts using verifiable project evidence (never by file mtime), and write the merged result to the AGENTS.md in the same directory as the legacy CLAUDE.md. The legacy file is preserved, not deleted. Provide every source path/revision exactly as ProjectInstructionsInspect returned them; a revision mismatch aborts without writing.',
    promptSnippet: 'Migrate one legacy CLAUDE.md by merging its still-valid rules into the sibling AGENTS.md, keeping the original file.',
    parameters: Type.Object({
      legacyPath: Type.String({ description: 'Absolute path of the legacy CLAUDE.md, exactly as returned by ProjectInstructionsInspect.' }),
      legacyRevision: Type.String({ description: 'Content revision of that legacy file, exactly as returned by ProjectInstructionsInspect.' }),
      mergedContent: Type.String({ description: 'Full merged AGENTS.md content to write. Must keep valid legacy rules, drop stale or unverifiable ones, and not copy the legacy file verbatim.' }),
      summary: Type.Optional(Type.String({ description: 'What was kept, dropped or flagged as unresolved.' })),
    }),
    async execute(_toolCallId, params) {
      const projectRoot = resolveProjectRootForTools(ctx)
      if (!projectRoot) {
        throw new Error('当前会话没有可用的项目根目录，无法迁移项目规则')
      }
      const input = params as Record<string, unknown>
      const legacyPath = typeof input.legacyPath === 'string' ? input.legacyPath.trim() : ''
      const legacyRevision = typeof input.legacyRevision === 'string' ? input.legacyRevision.trim() : ''
      const mergedContent = typeof input.mergedContent === 'string' ? input.mergedContent : ''
      const summary = typeof input.summary === 'string' ? input.summary.trim() : undefined
      if (!legacyPath || !legacyRevision) throw new Error('legacyPath 与 legacyRevision 必填')
      if (!mergedContent.trim()) throw new Error('mergedContent 不能为空')

      if (!existsSync(legacyPath)) throw new Error(`找不到 legacy 规则文件：${legacyPath}`)
      const currentLegacy = readFileSync(legacyPath, 'utf8')
      const currentRevision = computeRevision(currentLegacy)
      if (currentRevision !== legacyRevision) {
        throw new Error(`legacy 文件内容已变化（期望 ${legacyRevision.slice(0, 12)}，实际 ${currentRevision.slice(0, 12)}）。请重新 ProjectInstructionsInspect 后再迁移。`)
      }

      const targetAgentsPath = join(dirname(legacyPath), 'AGENTS.md')
      writeFileVerified(targetAgentsPath, mergedContent)

      const after = readFileSync(targetAgentsPath, 'utf8')
      return jsonToolResult({
        written: targetAgentsPath,
        revision: computeRevision(after),
        nonWhitespaceChars: countNonWhitespace(after),
        legacyPreserved: legacyPath,
        summary,
        note: '已写入同目录 AGENTS.md 并回读校验；legacy 文件保持不变。',
      })
    },
  })] as ToolDefinition[]
}

function buildProjectMapInspectTool(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ProjectMapInspect',
    label: '读取项目地图',
    description: 'Read the current project AGENTS.md with its character count, modification time, last review time and revision. Does not write files and does not mark a review complete. Use it before deciding whether the project map needs updating.',
    promptSnippet: 'Check the project map size, freshness and last review before changing or completing a review.',
    parameters: Type.Object({}),
    async execute() {
      const projectRoot = resolveProjectRootForTools(ctx)
      if (!projectRoot) throw new Error('当前会话没有可用的项目根目录，无法读取项目地图')

      const inspection = inspectProjectRules(projectRoot)
      const agentsMd = inspection.agentsMd
      const review = getProjectMapReview(projectRoot)
      const isStale = !review || (agentsMd ? review.revision !== agentsMd.revision : true)

      return jsonToolResult({
        projectRoot,
        exists: Boolean(agentsMd),
        path: agentsMd?.path ?? join(projectRoot, 'AGENTS.md'),
        revision: agentsMd?.revision ?? null,
        nonWhitespaceChars: agentsMd?.nonWhitespaceChars ?? 0,
        modifiedAt: agentsMd?.modifiedAt ?? null,
        lastReview: review
          ? { reviewedAt: review.reviewedAt, revision: review.revision, summary: review.summary }
          : null,
        reviewDue: isStale,
        note: agentsMd && agentsMd.nonWhitespaceChars < 200
          ? '项目地图内容偏少（少于 200 非空白字符），复查完成后仍会被标记为需要补充。'
          : undefined,
      })
    },
  })] as ToolDefinition[]
}

function buildProjectMapReviewCompleteTool(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  return [sdk.defineTool({
    name: 'ProjectMapReviewComplete',
    label: '完成项目地图复查',
    description: 'Record an actually completed project-map review. First call ProjectMapInspect and verify real project facts; pass the exact revision it returned. Do not call this for a reminder alone, insufficient evidence, ordinary Q&A, plan mode or read-only tasks.',
    promptSnippet: 'After you have really verified project facts, record the review with the exact revision from ProjectMapInspect.',
    parameters: Type.Object({
      revision: Type.String({ description: 'Exact revision returned by the latest ProjectMapInspect in this run.' }),
      summary: Type.String({ minLength: 1, maxLength: 2000, description: 'What was actually checked, supporting facts, and what was updated or why no update was needed.' }),
    }),
    async execute(_toolCallId, params) {
      const projectRoot = resolveProjectRootForTools(ctx)
      if (!projectRoot) throw new Error('当前会话没有可用的项目根目录，无法记录复查')
      const input = params as Record<string, unknown>
      const revision = typeof input.revision === 'string' ? input.revision.trim() : ''
      const summary = typeof input.summary === 'string' ? input.summary.trim() : ''
      if (!revision) throw new Error('revision 必填，请先调用 ProjectMapInspect')
      if (!summary) throw new Error('summary 必填')

      const inspection = inspectProjectRules(projectRoot)
      const currentRevision = inspection.agentsMd?.revision ?? null
      if (currentRevision !== revision) {
        throw new Error(`revision 不匹配（提交 ${revision.slice(0, 12)}，当前 ${currentRevision ? currentRevision.slice(0, 12) : '无 AGENTS.md'}）。请重新 ProjectMapInspect 后重试。`)
      }

      const record = recordProjectMapReview(projectRoot, revision, summary)
      return jsonToolResult({
        projectRoot,
        reviewedAt: record.reviewedAt,
        revision: record.revision,
        summary: record.summary,
      })
    },
  })] as ToolDefinition[]
}

/**
 * 构建项目规则与项目地图工具族。
 * 自动任务与协作子 Agent 不写项目规则（扩大授权范围），只保留只读检查。
 */
export function buildPiProjectRulesTools(sdk: PiSdk, ctx: ProjectRulesToolsContext): ToolDefinition[] {
  const tools: ToolDefinition[] = []
  const readOnlySource = ctx.triggeredBy === 'automation' || ctx.triggeredBy === 'delegation' || ctx.triggeredBy === 'external'

  try {
    tools.push(...buildInspectTool(sdk, ctx))
  } catch (error) {
    console.error('[项目规则] 注入 Inspect 工具失败:', error)
  }

  if (!readOnlySource) {
    try {
      tools.push(...buildMaintainTool(sdk, ctx))
      tools.push(...buildMigrateTool(sdk, ctx))
      tools.push(...buildProjectMapReviewCompleteTool(sdk, ctx))
    } catch (error) {
      console.error('[项目规则] 注入写入类工具失败:', error)
    }
  }

  try {
    tools.push(...buildProjectMapInspectTool(sdk, ctx))
  } catch (error) {
    console.error('[项目规则] 注入项目地图工具失败:', error)
  }

  return tools
}
