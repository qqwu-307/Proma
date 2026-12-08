/**
 * cua-driver-service - Cua Driver（Computer Use 驱动）探测与状态服务
 *
 * 职责：
 * - 按 Proma 约定顺序探测 driver 可执行文件（用户配置记录 → 默认安装路径 → 旧版路径 → PATH）
 * - 读取版本号（--version）与 daemon 状态（status）
 * - 提供「打开安装指引」所需的固定信息
 *
 * 不做的事：不自动下载、不自动安装、不启动/停止用户共享的 daemon。
 * 安装与授权由用户在「设置 → Computer Use」或让 Agent 完成。
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import type { CuaDriverStatus } from '../../types/settings'
import { getConfigDirName } from './config-paths'

export type { CuaDriverStatus }

/**
 * 配置记录文件。
 *
 * 优先读本应用品牌目录下的记录；其次兼容上游 Proma 的 ~/.proma/computer-use.md，
 * 让已经按商业版流程装过 Driver 的机器不必重配。
 */
function configRecordCandidates(): string[] {
  return [
    join(homedir(), getConfigDirName(), 'computer-use.md'),
    join(homedir(), '.proma', 'computer-use.md'),
  ]
}

function configRecordPath(): string {
  const candidates = configRecordCandidates()
  return candidates.find((path) => existsSync(path)) ?? candidates[0]!
}

/** 从配置记录中读取 driver_path 行 */
export function readDriverPathFromConfig(): string | null {
  try {
    const file = configRecordPath()
    if (!existsSync(file)) return null
    const text = readFileSync(file, 'utf8')
    const match = text.match(/^\s*driver_path:\s*(.+?)\s*$/m)
    if (!match || !match[1]) return null
    const value = match[1].trim().replace(/^["'`]|["'`]$/g, '')
    return value.length > 0 ? value : null
  } catch {
    return null
  }
}

/** 候选可执行文件名（Windows 带 .exe） */
function exeName(): string {
  return process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
}

/**
 * 按优先级列出候选 driver 路径。
 * 只返回路径字符串，不判断存在性。
 */
export function candidateDriverPaths(): Array<{ path: string; source: CuaDriverStatus['source'] }> {
  const out: Array<{ path: string; source: CuaDriverStatus['source'] }> = []
  const exe = exeName()

  const configured = readDriverPathFromConfig()
  if (configured) out.push({ path: configured, source: 'config' })

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    out.push({
      path: join(localAppData, 'Programs', 'Cua', 'cua-driver', 'bin', exe),
      source: 'default',
    })
    out.push({
      path: join(localAppData, 'Programs', 'trycua', 'cua-driver-rs', 'bin', exe),
      source: 'legacy',
    })
    // 版本化安装目录（当前 junction 指向的 release）
    out.push({
      path: join(homedir(), '.cua-driver', 'packages', 'current', exe),
      source: 'default',
    })
  } else if (process.platform === 'darwin') {
    out.push({ path: join(homedir(), '.local', 'bin', exe), source: 'default' })
    out.push({ path: '/opt/homebrew/bin/' + exe, source: 'default' })
    out.push({ path: '/usr/local/bin/' + exe, source: 'default' })
  } else {
    out.push({ path: join(homedir(), '.local', 'bin', exe), source: 'default' })
    out.push({ path: '/usr/local/bin/' + exe, source: 'default' })
  }

  return out
}

/** 在 PATH 中查找 cua-driver（仅当以上候选都不存在时使用） */
async function resolveFromPath(): Promise<string | null> {
  const exe = exeName()
  const pathEnv = process.env.PATH || process.env.Path || ''
  const sep = process.platform === 'win32' ? ';' : ':'
  const dirs = pathEnv.split(sep).filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, exe)
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // 忽略不可访问目录
    }
  }
  return null
}

/** 执行 driver 子命令，返回 stdout（失败返回 null） */
function runDriver(driverPath: string, args: string[], timeoutMs = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        driverPath,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && !stdout && !stderr) {
            resolve(null)
            return
          }
          resolve(`${stdout || ''}${stderr || ''}`)
        },
      )
    } catch {
      resolve(null)
    }
  })
}

/** 从 --version 输出解析版本号，如 "cua-driver 0.73.3" */
export function parseVersion(output: string | null): string | null {
  if (!output) return null
  const match = output.match(/(\d+\.\d+\.\d+)/)
  return match ? match[1]! : null
}

/** 从 status 输出判断 daemon 是否运行 */
export function parseDaemonRunning(output: string | null): boolean {
  if (!output) return false
  return /daemon is running/i.test(output)
}

/**
 * 探测 Cua Driver 当前状态。
 */
export async function detectCuaDriver(): Promise<CuaDriverStatus> {
  // 1. 候选路径（不含 PATH）
  let driverPath: string | null = null
  let source: CuaDriverStatus['source'] = null

  for (const candidate of candidateDriverPaths()) {
    try {
      if (candidate.path && existsSync(candidate.path)) {
        driverPath = candidate.path
        source = candidate.source
        break
      }
    } catch {
      // 忽略无权限的探测失败
    }
  }

  // 2. 回退到 PATH
  if (!driverPath) {
    driverPath = await resolveFromPath()
    if (driverPath) source = 'path'
  }

  if (!driverPath) {
    return {
      installed: false,
      driverPath: null,
      version: null,
      daemonRunning: false,
      source: null,
      message: '未检测到 Cua Driver',
    }
  }

  // 3. 版本与 daemon 状态
  const versionOut = await runDriver(driverPath, ['--version'])
  const version = parseVersion(versionOut)

  const statusOut = await runDriver(driverPath, ['status'])
  const daemonRunning = parseDaemonRunning(statusOut)

  return {
    installed: version !== null,
    driverPath,
    version,
    daemonRunning,
    source,
    message: version === null ? '找不到可执行文件或无法读取版本' : undefined,
  }
}

/** 平台标识（用于面板显示） */
export function cuaPlatformLabel(): string {
  switch (process.platform) {
    case 'win32':
      return 'Windows'
    case 'darwin':
      return 'macOS'
    case 'linux':
      return 'Linux'
    default:
      return process.platform
  }
}
