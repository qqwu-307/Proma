/**
 * glpoly-credential-store - 员工令牌的主进程持久化
 *
 * 为什么需要主进程持有：GLPOLY 的 MCP（kb-mcp）与模型网关都按员工令牌鉴权，
 * 它们跑在主进程侧；只存渲染进程 localStorage 的话这两条链路读不到。
 *
 * 存储位置：~/.proma/glpoly-credential.json（用户目录，不进仓库）
 * 写入用临时文件 + rename，避免半截文件。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { getConfigDirName } from './config-paths'

/** 签名后的登出标记，与渲染进程约定一致 */
const SIGNED_OUT = 'signed-out'

interface CredentialFile {
  /** 环境变量名，与渲染进程的 HOST_CREDENTIAL 对齐 */
  name: string
  /** 令牌本体或 signed-out */
  value: string
  /** 写入时间戳 */
  updatedAt: number
}

function credentialPath(): string {
  return join(homedir(), getConfigDirName(), 'glpoly-credential.json')
}

/** 保存一条宿主凭据 */
export function setGlpolyCredential(name: string, value: string): void {
  if (!name.trim()) throw new Error('凭据名不能为空')
  const path = credentialPath()
  mkdirSync(dirname(path), { recursive: true })

  const payload: CredentialFile = {
    name,
    value,
    updatedAt: Date.now(),
  }
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
  renameSync(tmp, path)

  // 回读校验，避免写入静默失败
  const readBack = readFileSync(path, 'utf8')
  if (JSON.parse(readBack).value !== value) {
    throw new Error('凭据写入后回读不一致')
  }
}

/** 读取当前凭据（登出或未登录时返回空字符串） */
export function getGlpolyCredential(name?: string): string {
  const path = credentialPath()
  if (!existsSync(path)) return ''
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<CredentialFile>
    if (typeof parsed.value !== 'string') return ''
    if (name && parsed.name && parsed.name !== name) return ''
    if (parsed.value === SIGNED_OUT) return ''
    return parsed.value
  } catch {
    return ''
  }
}

/** 清除凭据（登出） */
export function clearGlpolyCredential(): void {
  const path = credentialPath()
  try {
    if (existsSync(path)) unlinkSync(path)
  } catch {
    // 删除失败不阻断登出流程
  }
}
