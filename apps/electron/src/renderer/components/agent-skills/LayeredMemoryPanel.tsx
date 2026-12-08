/**
 * LayeredMemoryPanel — L0-L5 分层记忆面板
 *
 * 把需要人工介入的三块集中呈现：
 * - L0 宪法层：是否已建立、字数、只读说明
 * - L2 场景层：场景列表 + 展开看定位卡/画像/私有记忆
 * - 人工闸门：待确认候选 + 确认/拒绝
 *
 * 设计原则：UI 只做「看 + 确认」，不在这里创造记忆内容。
 * 场景的创建与内容维护由 Agent 通过工具完成，面板负责让人复核。
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  AlertCircle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Scale,
  Shield,
  X,
} from 'lucide-react'
import type {
  LayeredMemoryOverview,
  LayeredMemorySceneDetail,
  LayeredMemorySceneSummary,
} from '@proma/shared'
import { cn } from '@/lib/utils'

interface LayeredMemoryPanelProps {
  workspaceSlug: string
  /** 嵌入模式：更紧凑的间距 */
  embedded?: boolean
}

function formatChars(count: number): string {
  if (count <= 0) return '空'
  if (count < 1000) return `${count} 字`
  return `${(count / 1000).toFixed(1)}k 字`
}

/** 区块标题 */
function SectionHeader({
  icon,
  title,
  hint,
  trailing,
}: {
  icon: React.ReactNode
  title: string
  hint?: string
  trailing?: React.ReactNode
}): React.ReactElement {
  return (
    <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2">
      <span className="text-muted-foreground">{icon}</span>
      <span className="text-[13px] font-medium text-foreground/80">{title}</span>
      {hint && <span className="text-[11px] text-muted-foreground/70">{hint}</span>}
      {trailing && <div className="ml-auto flex items-center gap-1.5">{trailing}</div>}
    </div>
  )
}

/** L0 宪法层卡片 */
function ConstitutionSection({ overview }: { overview: LayeredMemoryOverview }): React.ReactElement {
  const { constitution } = overview
  return (
    <div className="rounded-xl border border-border/60 bg-content-area">
      <SectionHeader
        icon={<Shield size={14} />}
        title="L0 宪法层"
        hint="不可逾越，Agent 只读"
      />
      <div className="px-3 py-2.5">
        {constitution.exists ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Check size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              已建立，{formatChars(constitution.nonWhitespaceChars)}
            </span>
            <span className="text-muted-foreground/50">·</span>
            <span className="text-muted-foreground/80">只有你能修改</span>
          </div>
        ) : (
          <div className="flex items-start gap-2 text-xs text-muted-foreground">
            <AlertCircle size={13} className="mt-px shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              尚未建立。让 Agent 执行 <code className="rounded bg-muted px-1 font-mono text-[11px]">ConstitutionInspect</code> 并指定 createIfMissing 可生成骨架。
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

/** 单个场景行 */
function SceneRow({ workspaceSlug, scene }: { workspaceSlug: string; scene: LayeredMemorySceneSummary }): React.ReactElement {
  const [expanded, setExpanded] = React.useState(false)
  const [detail, setDetail] = React.useState<LayeredMemorySceneDetail | null>(null)
  const [loading, setLoading] = React.useState(false)

  const load = React.useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await window.electronAPI.readLayeredMemoryScene(workspaceSlug, scene.slug)
      setDetail(data)
    } catch (error) {
      console.error('[分层记忆] 读取场景失败:', error)
      toast.error('读取场景失败')
    } finally {
      setLoading(false)
    }
  }, [workspaceSlug, scene.slug])

  const handleToggle = (): void => {
    const next = !expanded
    setExpanded(next)
    if (next && !detail) void load()
  }

  return (
    <div className="rounded-lg border border-border/50 bg-content-area">
      <button
        type="button"
        onClick={handleToggle}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40"
      >
        {expanded ? (
          <ChevronDown size={13} className="shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight size={13} className="shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-foreground">
            {scene.positionTitle ?? scene.slug}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
            <span className="font-mono text-muted-foreground/70">{scene.slug}</span>
            <span className="text-muted-foreground/40">·</span>
            <span>私有记忆 {formatChars(scene.memoryChars)}</span>
            <span className="text-muted-foreground/40">·</span>
            <span>技能 {scene.skillCount}</span>
            {scene.hasPersona && (
              <>
                <span className="text-muted-foreground/40">·</span>
                <span className="text-emerald-700/80 dark:text-emerald-400/80">有画像</span>
              </>
            )}
          </span>
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border/40 px-3 py-2.5">
          {loading && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 size={12} className="animate-spin" />
              读取中...
            </div>
          )}
          {!loading && detail && (
            <div className="space-y-2.5">
              <SceneFileBlock label="定位卡" file={detail.position} />
              {detail.persona.exists && <SceneFileBlock label="场景画像" file={detail.persona} />}
              {detail.memory.exists && <SceneFileBlock label="私有记忆" file={detail.memory} />}
              {detail.skills.length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                    私有技能
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {detail.skills.map((skill) => (
                      <span key={skill} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** 场景内文件内容块 */
function SceneFileBlock({
  label,
  file,
}: {
  label: string
  file: { exists: boolean; content: string; nonWhitespaceChars: number }
}): React.ReactElement {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5">
        <FileText size={11} className="text-muted-foreground/60" />
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">{label}</span>
        <span className="text-[10px] text-muted-foreground/50">{formatChars(file.nonWhitespaceChars)}</span>
      </div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 px-2.5 py-2 text-[11px] leading-relaxed text-foreground/80">
        {file.content.trim() || '（空）'}
      </pre>
    </div>
  )
}

/** 场景区块 */
function ScenesSection({
  workspaceSlug,
  scenes,
}: {
  workspaceSlug: string
  scenes: LayeredMemorySceneSummary[]
}): React.ReactElement {
  return (
    <div className="rounded-xl border border-border/60 bg-content-area">
      <SectionHeader
        icon={<Layers size={14} />}
        title="L2 场景层"
        hint={`${scenes.length} 个职责场景`}
      />
      <div className="space-y-1.5 px-3 py-2.5">
        {scenes.length === 0 ? (
          <div className="py-4 text-center text-xs text-muted-foreground">
            暂无场景。让 Agent 用 <code className="rounded bg-muted px-1 font-mono text-[11px]">SceneCreate</code> 按职责建立。
          </div>
        ) : (
          scenes.map((scene) => (
            <SceneRow key={scene.slug} workspaceSlug={workspaceSlug} scene={scene} />
          ))
        )}
      </div>
    </div>
  )
}

/** 单条待确认候选 */
function PendingRow({
  workspaceSlug,
  entry,
  onResolved,
}: {
  workspaceSlug: string
  entry: { relativePath: string; topic: string; size: number }
  onResolved: () => void
}): React.ReactElement {
  const [expanded, setExpanded] = React.useState(false)
  const [content, setContent] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [targetTopic, setTargetTopic] = React.useState(entry.topic)

  const load = React.useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const file = await window.electronAPI.readLayeredMemoryPending(workspaceSlug, entry.relativePath)
      setContent(file.content ?? '')
    } catch (error) {
      console.error('[分层记忆] 读取候选失败:', error)
      toast.error('读取候选失败')
    } finally {
      setLoading(false)
    }
  }, [workspaceSlug, entry.relativePath])

  const handleToggle = (): void => {
    const next = !expanded
    setExpanded(next)
    if (next && content === null) void load()
  }

  const handleConfirm = async (): Promise<void> => {
    if (!targetTopic.trim()) {
      toast.error('请填写目标主题名')
      return
    }
    setBusy(true)
    try {
      const result = await window.electronAPI.confirmLayeredMemoryPending(workspaceSlug, entry.relativePath, targetTopic.trim())
      toast.success(`已确认并写入 ${result.writtenTo}`, {
        description: '记得同步更新 MEMORY.md 的路由。',
      })
      onResolved()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error('确认失败', { description: message })
    } finally {
      setBusy(false)
    }
  }

  const handleReject = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await window.electronAPI.rejectLayeredMemoryPending(workspaceSlug, entry.relativePath)
      toast.success('已拒绝并沉淀到原始层', {
        description: `保留在 ${result.movedTo}，内容未删除。`,
      })
      onResolved()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error('拒绝失败', { description: message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5">
      <button
        type="button"
        onClick={handleToggle}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        {expanded ? (
          <ChevronDown size={13} className="shrink-0 text-amber-700/70 dark:text-amber-400/70" />
        ) : (
          <ChevronRight size={13} className="shrink-0 text-amber-700/70 dark:text-amber-400/70" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-foreground">{entry.topic}</span>
          <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground/70">{entry.relativePath}</span>
        </span>
        <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
          待确认
        </span>
      </button>

      {expanded && (
        <div className="border-t border-amber-500/20 px-3 py-2.5">
          {loading && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 size={12} className="animate-spin" />
              读取中...
            </div>
          )}
          {!loading && content !== null && (
            <>
              <pre className="mb-2.5 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-content-area px-2.5 py-2 text-[11px] leading-relaxed text-foreground/80">
                {content.trim() || '（空）'}
              </pre>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={targetTopic}
                  onChange={(e) => setTargetTopic(e.target.value)}
                  placeholder="目标主题名（不含 .md）"
                  className="h-7 min-w-[140px] flex-1 rounded-md border border-border/60 bg-content-area px-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/50 focus:border-primary/40 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleConfirm()}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  {busy ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                  确认采纳
                </button>
                <button
                  type="button"
                  onClick={() => void handleReject()}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 disabled:opacity-50"
                >
                  <X size={11} />
                  拒绝
                </button>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                确认会写入主题层（同名已存在则拒绝，不会覆盖既有事实）；拒绝会沉淀到原始层，内容不删除。
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** 人工闸门区块 */
function PendingSection({
  workspaceSlug,
  overview,
  onResolved,
}: {
  workspaceSlug: string
  overview: LayeredMemoryOverview
  onResolved: () => void
}): React.ReactElement {
  // 候选条目直接来自 overview：记忆文件树会跳过隐藏目录，无法从中枚举 .pending/。
  const entries = overview.pendingEntries
  const loading = false

  return (
    <div className="rounded-xl border border-border/60 bg-content-area">
      <SectionHeader
        icon={<Scale size={14} />}
        title="人工闸门"
        hint={overview.pendingCount > 0 ? `${overview.pendingCount} 条待确认` : '无待确认'}
        trailing={
          <button
            type="button"
            onClick={onResolved}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RefreshCw size={11} />
            刷新
          </button>
        }
      />
      <div className="space-y-1.5 px-3 py-2.5">
        {loading ? (
          <div className="flex items-center gap-1.5 py-3 text-xs text-muted-foreground">
            <Loader2 size={12} className="animate-spin" />
            读取中...
          </div>
        ) : entries.length === 0 ? (
          <div className="py-4 text-center text-xs text-muted-foreground">
            没有待确认的候选。Agent 自动归纳的内容会先进这里等你确认。
          </div>
        ) : (
          entries.map((entry) => (
            <PendingRow key={entry.relativePath} workspaceSlug={workspaceSlug} entry={entry} onResolved={onResolved} />
          ))
        )}
      </div>
    </div>
  )
}

/** 原始层与统计条 */
function RawStatsBar({ overview }: { overview: LayeredMemoryOverview }): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        <Archive size={11} />
        L5 原始层 {overview.rawCount} 条
      </span>
      <span className="inline-flex items-center gap-1">
        <Shield size={11} />
        宪法 {overview.constitution.exists ? '已建立' : '未建立'}
      </span>
      <span className="inline-flex items-center gap-1">
        <Layers size={11} />
        场景 {overview.scenes.length}
      </span>
      <span className="inline-flex items-center gap-1">
        <Scale size={11} />
        待确认 {overview.pendingCount}
      </span>
    </div>
  )
}

export function LayeredMemoryPanel({ workspaceSlug, embedded = false }: LayeredMemoryPanelProps): React.ReactElement | null {
  const [overview, setOverview] = React.useState<LayeredMemoryOverview | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const data = await window.electronAPI.getLayeredMemoryOverview(workspaceSlug)
      setOverview(data)
    } catch (err) {
      console.error('[分层记忆] 读取总览失败:', err)
      setError(err instanceof Error ? err.message : '读取失败')
    } finally {
      setLoading(false)
    }
  }, [workspaceSlug])

  React.useEffect(() => {
    void load()
  }, [load])

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
        <Loader2 size={13} className="animate-spin" />
        加载分层记忆...
      </div>
    )
  }

  if (error && !overview) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
        <AlertCircle size={13} className="shrink-0" />
        <span className="flex-1">{error}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded px-1.5 py-0.5 text-[11px] hover:bg-destructive/10"
        >
          重试
        </button>
      </div>
    )
  }

  if (!overview) return null

  return (
    <div className={cn('flex flex-col', embedded ? 'gap-2.5' : 'gap-3.5')}>
      <RawStatsBar overview={overview} />
      <ConstitutionSection overview={overview} />
      <ScenesSection workspaceSlug={workspaceSlug} scenes={overview.scenes} />
      <PendingSection workspaceSlug={workspaceSlug} overview={overview} onResolved={() => void load()} />
    </div>
  )
}
