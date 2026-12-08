import { readToken } from './auth'

const API = 'https://api.glpolyai.com.cn/kbmcp/api/v1'

type Fields = Record<string, unknown>
type Check = (value: unknown) => boolean

/** HTTP, authentication, or response validation failure from a business endpoint. */
export class BusinessRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'BusinessRequestError'
  }
}

/** Validates required object fields received over the wire. */
export function fields(value: unknown, checks: Record<string, Check>): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(checks).every(([key, check]) => check(Reflect.get(value, key)))
}

/** Requires a JSON string. */
export const text = (value: unknown): boolean => typeof value === 'string'
/** Requires a finite JSON number. */
export const number = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
/** Requires a JSON boolean. */
export const bool = (value: unknown): boolean => typeof value === 'boolean'
/** Validates every element of a required JSON array. */
export const rows = (check: Check): Check => value => Array.isArray(value) && value.every(check)
/** Validates a JSON object using explicit required fields. */
export const object = (checks: Record<string, Check>): Check => value => fields(value, checks)

function message(status: number, detail?: string): string {
  if (status === 401) return '请在「知识库」页签完成企微扫码后重试'
  if (status === 403) return detail || '当前账号没有此项操作权限'
  return detail || `请求失败（HTTP ${status}）`
}

async function call(path: string, init: RequestInit): Promise<{ response: Response; token: string }> {
  const token = readToken()
  if (token === '') throw new BusinessRequestError(message(401), 401)
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  return { response: await fetch(`${API}${path}`, { ...init, headers }), token }
}

function checkActive(token: string, signal?: AbortSignal | null): void {
  signal?.throwIfAborted()
  if (token !== readToken()) throw new BusinessRequestError('登录状态已变化，请重新加载')
}

function responseError(value: unknown): string | undefined {
  if (!fields(value, {})) return undefined
  return typeof value.error === 'string' && value.error.trim() !== '' ? value.error : undefined
}

/** Reads a business JSON response, checking the status, error envelope and required fields. */
export async function businessJson<T>(path: string, checks: Record<string, Check>, init: RequestInit = {}): Promise<T> {
  const { response, token } = await call(path, init)
  let value: unknown
  try {
    value = await response.json()
  } catch (error) {
    init.signal?.throwIfAborted()
    if (!response.ok) throw new BusinessRequestError(message(response.status), response.status)
    throw new BusinessRequestError('服务返回了无法读取的数据，请刷新重试', response.status)
  }
  if (!response.ok) throw new BusinessRequestError(message(response.status, responseError(value)), response.status)
  checkActive(token, init.signal)
  const error = responseError(value)
  if (error !== undefined) throw new BusinessRequestError(error, response.status)
  if (!fields(value, checks) || value.ok === false || (value.error !== undefined && value.error !== null && value.error !== '')) {
    throw new BusinessRequestError('服务返回了不完整的数据，请刷新重试', response.status)
  }
  return value as T
}

/** Reads a download only after validating status and rejecting JSON error responses. */
export async function businessBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const { response, token } = await call(path, { signal: signal ?? null })
  const isJson = response.headers.get('content-type')?.includes('json') === true
  const isAttachment = response.headers.get('content-disposition')?.startsWith('attachment') === true
  if (!response.ok || (isJson && !isAttachment)) {
    const value: unknown = await response.json().catch(() => undefined)
    throw new BusinessRequestError(message(response.status, responseError(value)), response.status)
  }
  const blob = await response.blob()
  checkActive(token, signal)
  return blob
}

/** Returns displayable text for an error caught by a panel. */
export function requestMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
