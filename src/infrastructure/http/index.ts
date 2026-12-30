import { openAsBlob } from 'node:fs'
import { webAccessResult, webCall, webCatalog, webRejection, WebRejection } from './web-apps'
import { readWebAttachment } from './web-attachment'
import type { AppListing, WebApp } from '../../contracts/apps'
import { receiveFile, remoteItem, remotePage } from './remote'
import {
  accessBody,
  accessResult,
  appBody,
  appDirectory,
  appGrants,
  moduleId,
  revision,
  appPermission,
  parseAppJSON,
  selectModules,
} from './apps'
import { onlineProcessor, processorEntry, processorGrant } from './processors'
import { sameRules, type OnlineProcessor } from '../../contracts/processors'
import type { AppCall, AppGrant, AppModule, AppPolicy, AppSlot } from '../../contracts/apps'
import type { components } from '../../contracts/api.generated'
import {
  parseSettings,
  sameSchema,
  sameValues,
  settingsChange,
  type PersonalSettings,
  type SettingsChange,
} from '../../contracts/module-settings'
import type { InstanceBinding } from '../settings'
import { ApiError, InstanceMismatch } from './errors'
import {
  bindTransport,
  type BoundTarget,
  type Endpoint,
  type RequestTransport,
  type TransportRequest,
  type TransportTarget,
} from './transport'
import type { ErrorCode } from '../../contracts/errors'
import {
  apiProtocols,
  isNewerProtocol,
  isProtocol,
  TEST_INSTANCE,
  TEST_ORIGIN,
  type Info,
  type Login,
  type Metadata,
  type Receipt,
  type RemoteItem,
  type Registration,
  type User,
} from '../../contracts/desktop'

const grantPath = '/users/me/module-grants'
const settingsPrefix = '/users/me/module-settings/'
const problems = 'https://example.com/problems/'
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const tokenPattern = /^[a-zA-Z0-9._~+/-]+=*$/

export { ApiError, InstanceMismatch } from './errors'
export {
  HttpsTransport,
  type BoundTarget,
  type Endpoint,
  type RequestTransport,
  type TransportRequest,
  type TransportTarget,
} from './transport'

function invalid(): never {
  throw new ApiError('服务端响应格式异常，请检查服务版本。')
}

function unknownSettingsResult(): never {
  throw new ApiError('无法确认设置是否已保存，请重新读取后核对。', false, 'app-unknown')
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value))
    invalid()
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 23) !== value.slice(0, 23))
    invalid()
  return value
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function user(value: unknown): User {
  const { id, username, display_name, is_admin } = object(value)
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof username !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username) ||
    typeof display_name !== 'string' ||
    !display_name.trim() ||
    [...display_name].length > 64 ||
    /\p{Cc}/u.test(display_name) ||
    typeof is_admin !== 'boolean'
  )
    invalid()
  return { id, username, display_name, is_admin }
}

function retryHint(value: string | null) {
  if (!value) return '请稍后再试。'
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isSafeInteger(seconds) && seconds > 0
    ? `请在 ${seconds} 秒后重试。`
    : '请稍后再试。'
}

type WebRequest = { app: WebApp; method: string }

// Project only IDs from the original export. A concurrent revocation can change
// the policy in flight; the host must check the exact delta against a fresh catalog.
function webPermission(value: unknown, { app, method }: WebRequest) {
  const needs = app.needs[method]
  if (!needs || !value || typeof value !== 'object' || Array.isArray(value)) return
  const hint = value as Record<string, unknown>
  if (
    Object.keys(hint).length !== 6 ||
    hint.app_id !== app.id ||
    hint.app_revision !== app.app_revision ||
    hint.method !== method ||
    typeof hint.policy_revision !== 'string' ||
    !/^[0-9a-f]{64}$/.test(hint.policy_revision)
  )
    return
  function subset(input: unknown, declared: string[]) {
    if (!Array.isArray(input) || input.length > declared.length) return
    const ids = declared.filter((id) => input.includes(id))
    // The declaration has unique IDs, so this also rejects duplicate hints.
    if (ids.length === input.length) return ids
  }
  const missing_permissions = subset(hint.missing_permissions, needs.permissions)
  const missing_scope_ids = subset(hint.missing_scope_ids, needs.scope_ids)
  if (
    !missing_permissions ||
    !missing_scope_ids ||
    !(missing_permissions.length || missing_scope_ids.length)
  )
    return
  return { method, policy_revision: hint.policy_revision, missing_permissions, missing_scope_ids }
}

// Neither a proxy-generated 401 nor invalid login credentials prove a saved token expired.
function problem(
  response: Response,
  type: unknown,
  authenticated: boolean,
  path: string,
): ApiError {
  const { status } = response
  if (path === '/auth/register') {
    if (status === 403 && type === problems + 'registration-disabled')
      return new ApiError('该实例未开放注册，请联系管理员。', false, 'denied')
    if (status === 409 && type === problems + 'username-taken')
      return new ApiError('用户名已被占用，请更换用户名或尝试登录。', false, 'conflict')
  }
  if (status === 409 && type === problems + 'raw-data-conflict' && authenticated)
    return new ApiError('同一编号的原始数据存在冲突，未覆盖已有数据。', false, 'conflict')
  if (status === 429)
    return new ApiError(
      `请求过于频繁，${retryHint(response.headers.get('Retry-After'))}`,
      false,
      'rate-limit',
    )
  if (status === 401 && authenticated && type === problems + 'unauthorized') {
    return new ApiError('登录状态已失效，请重新登录。', true)
  }
  if (status === 401 && path === '/auth/login' && type === problems + 'invalid-credentials') {
    return new ApiError('用户名或密码错误。', false, 'invalid-credentials')
  }
  if (path === '/modules' && status === 404) return new ApiError('当前服务器不支持应用目录。')
  if (path.startsWith(settingsPrefix)) {
    if (status === 409 && type === problems + 'settings-conflict')
      return new ApiError('设置已变化，请重新读取后再确认。', false, 'conflict')
    if (status === 404)
      return new ApiError('此模块不再提供设置，请刷新列表。', false, 'app-changed')
    if (status === 503)
      return new ApiError('此模块暂时不在线，请稍后刷新。', false, 'app-unavailable')
    if ([400, 413, 415, 422].includes(status))
      return new ApiError('设置不符合要求，请检查后再保存。', false, 'invalid-input')
  }
  if (path.startsWith('/modules/') || path === '/app-calls' || path.startsWith(grantPath)) {
    if (status === 404)
      return new ApiError('应用或页面已不可用，请刷新应用列表。', false, 'app-changed')
    if (status === 409 && type === problems + 'policy-conflict' && path.startsWith(grantPath))
      return new ApiError('应用权限已变化，请刷新后重新确认。', false, 'app-changed')
    if (status === 409 && type === problems + 'app-revision-mismatch')
      return new ApiError('应用已更新，请重新打开。', false, 'app-changed')
    if (status === 415) return new ApiError('应用请求的格式不受支持。', false, 'invalid-input')
  }
  const messages: Record<number, string> = {
    400: '请求格式错误。',
    401: '认证失败，无法确认会话状态。',
    403: '当前账号无操作权限。',
    409: '请求与现有数据冲突，请核对后再试。',
    413: '请求内容超过服务器大小限制。',
    415: '服务器不支持该上传格式。',
    422: '数据校验失败，请检查提交内容。',
    503: '服务暂不可用，请检查实例配置。',
  }
  const codes: Partial<Record<number, ErrorCode>> = {
    403: 'denied',
    409: 'conflict',
    422: 'invalid-input',
  }
  return new ApiError(messages[status] ?? '服务器未能完成请求，请稍后再试。', false, codes[status])
}

async function readObject(
  response: Response,
  maximum = 64 * 1024,
  uploadReceipt = false,
  app = false,
) {
  const reader = response.body?.getReader()
  if (!reader) invalid()
  const bytes = new Uint8Array(maximum)
  let size = 0
  while (true) {
    const { done, value } = await reader.read().catch(() => {
      // Only an interrupted stream makes an accepted PUT ambiguous. Malformed
      // JSON or an invalid receipt must still fail closed without replay.
      if (!uploadReceipt) return invalid()
      const interrupted = new ApiError(
        '读取上传回执中断，服务端可能已经保存原件。',
        false,
        'transfer',
      )
      interrupted.retryableUpload = true
      throw interrupted
    })
    if (done) break
    if (size + value.length > bytes.length) {
      await reader.cancel()
      invalid()
    }
    bytes.set(value, size)
    size += value.length
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
  return app ? parseAppJSON(raw) : object(JSON.parse(raw))
}

// Offline unlock is allowed only on recognizable transport failures. Node fetch
// wraps DNS, TCP, certificate and redirect errors alike in TypeError.
const networkCodes = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'UND_ERR_SOCKET',
])
const timeoutCodes = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'])

function transportError(error: unknown, signal: AbortSignal): ApiError {
  const cause = error instanceof Error ? (error.cause ?? error) : error
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
  if (
    (signal.aborted && error === signal.reason) ||
    (typeof code === 'string' && timeoutCodes.has(code))
  )
    return new ApiError('请求超时，结果尚未确认。', false, 'timeout')
  if (typeof code === 'string' && networkCodes.has(code))
    return new ApiError('网络连接失败，请检查网络和服务地址。', false, 'network')
  if (typeof code === 'string' && /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))
    return new ApiError('无法验证服务器的 TLS 证书或安全连接，已停止请求。')
  return new ApiError('无法完成请求，请检查网络和服务连接。')
}

function apiSender(target: TransportTarget, adapter: RequestTransport | typeof fetch) {
  const request = bindTransport(target, adapter)

  return async function send(
    path: string,
    method: TransportRequest['method'],
    token?: string,
    body?: string | FormData,
    cancel?: AbortSignal,
    fileSink?: (response: Response, signal: AbortSignal) => Promise<void>,
    route?: AppSlot | WebRequest,
  ) {
    const appCall = path === '/app-calls'
    const webCallRequest = appCall && target.protocol === 'dev0-3'
    const personalSettings = path.startsWith(settingsPrefix)
    const app =
      personalSettings ||
      appCall ||
      path === '/modules' ||
      path.startsWith('/modules/') ||
      path.startsWith(grantPath)
    const upload = method === 'PUT' && path.startsWith('/raw-data/')
    if (app && target.protocol === 'dev0-1')
      throw new ApiError('当前服务器只支持旧版资料接口，无法使用应用。', false, 'app-unavailable')
    if (app && (typeof token !== 'string' || !token))
      throw new ApiError('请登录后再访问应用。', false, 'session')
    const headers = new Headers()
    if (token !== undefined) {
      if (!tokenPattern.test(token)) throw new ApiError('本地凭据格式无效，请重新登录。')
      headers.set('Authorization', `Bearer ${token}`)
    }
    if (typeof body === 'string') headers.set('Content-Type', 'application/json')
    const appDownload = app && !!fileSink
    const timeout = AbortSignal.timeout(
      appDownload ? (appCall ? 30_000 : 60_000) : upload || fileSink ? 20 * 60_000 : 15_000,
    )
    const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout
    let response: Response
    try {
      response = await request({
        path: path === '/info' ? path : `/api/${target.protocol}${path}`,
        method,
        headers,
        signal,
        ...(body !== undefined && { body }),
      })
    } catch (error) {
      if (cancel?.aborted) throw new ApiError('已停止传输，在途请求可能已送达。', false, 'paused')
      if (error instanceof InstanceMismatch) throw error
      throw transportError(error, signal)
    }
    // From here on a server did respond: no malformed body, redirect, HTTP
    // status or body read error may grant offline access.
    try {
      if (response.redirected || (response.status >= 300 && response.status < 400))
        throw new ApiError('拒绝服务端重定向。')
      const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      if (!response.ok) {
        let type: unknown
        let permission: unknown
        if (mime === 'application/problem+json') {
          // Status and Retry-After survive even when the optional problem body
          // is interrupted. Never infer revocation from a bare 401.
          const error = await readObject(
            response,
            webCallRequest && response.status === 422 ? 256 * 1024 : 64 * 1024,
            false,
            app,
          ).catch(() => null)
          if (error?.status === response.status) {
            type = error.type
            permission = error.permission_request
            if (webCallRequest && response.status === 422 && type === problems + 'app-error') {
              const rejection = webRejection(error.app_error)
              if (rejection) throw rejection
            }
          }
        } else await response.body?.cancel().catch(() => undefined)
        const failure = problem(response, type, token !== undefined, path)
        failure.status = response.status
        if (app && typeof type === 'string' && type.startsWith(problems)) {
          const suffix = type.slice(problems.length)
          if (/^[a-z][a-z0-9-]{0,63}$/.test(suffix)) failure.problem = suffix
          if (appCall && response.status === 403 && suffix === 'permission-denied') {
            if (webCallRequest) {
              const hint = typeof route === 'object' && webPermission(permission, route)
              if (hint) failure.webPermission = hint
            } else {
              const missing = appPermission(permission)
              if (missing) failure.permission = missing
            }
          }
        }
        const hint = response.headers.get('retry-after')
        if (hint) {
          const delay = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
          if (Number.isSafeInteger(delay) && delay > 0) failure.retryAfterMs = delay
        }
        throw failure
      }
      if (fileSink) {
        if (response.status !== 200 || !response.body) {
          await response.body?.cancel().catch(() => undefined)
          invalid()
        }
        await fileSink(response, signal)
        return {}
      }
      if (path === '/auth/logout' || method === 'DELETE') {
        if (response.status !== 204) invalid()
        return {}
      }
      const accepted = appCall && route === 'generate' && response.status === 202
      if (
        mime !== 'application/json' ||
        (path === '/auth/register'
          ? response.status !== 201
          : response.status !== 200 &&
            !(upload && response.status === 201) &&
            !accepted &&
            !(webCallRequest && response.status === 202))
      ) {
        await response.body?.cancel()
        invalid()
      }
      const limit = webCallRequest
        ? 256 * 1024
        : app && path.includes('/resources/')
          ? 128 * 1024
          : app || path.startsWith('/raw-data?')
            ? 1024 * 1024
            : 64 * 1024
      // A duplicate API version or instance key must not silently win during
      // discovery, especially when the result can update a persisted binding.
      const data = await readObject(response, limit, upload, app || path === '/info')
      if (accepted) {
        if (
          data.status !== 'running' ||
          typeof data.task_id !== 'string' ||
          !uuid7.test(data.task_id)
        )
          invalid()
      }
      return data
    } catch (error) {
      if (cancel?.aborted) throw new ApiError('已停止传输，在途请求可能已送达。', false, 'paused')
      if (appDownload && timeout.aborted)
        throw new ApiError(
          appCall ? '请求超时，结果尚未确认。' : '下载应用资源包超时。',
          false,
          'timeout',
        )
      // A malformed 2xx could follow a committed replacement. Do not treat it
      // as an upload receipt failure, nor offer a transparent replay.
      if (personalSettings && method === 'PUT' && response.ok) unknownSettingsResult()
      if (error instanceof ApiError) throw error
      invalid()
    }
  }
}

async function readInfo(send: ReturnType<typeof apiSender>): Promise<Info> {
  const { instance_id, mode, server_version, api_versions } = await send('/info', 'GET')
  if (mode !== 'normal') throw new InstanceMismatch('未确认正常服务模式，已停止连接。')
  if (typeof instance_id !== 'string' || !uuid7.test(instance_id))
    throw new InstanceMismatch('服务实例编号无效，已停止连接。')
  if (
    typeof server_version !== 'string' ||
    !server_version.trim() ||
    !Array.isArray(api_versions) ||
    !api_versions.every((v) => typeof v === 'string')
  )
    invalid()
  preferredProtocol({ api_versions })
  return { instance_id, mode, server_version, api_versions }
}

export function preferredProtocol(info: Pick<Info, 'api_versions'>): InstanceBinding['protocol'] {
  const version = apiProtocols.find((protocol) => info.api_versions.includes(protocol))
  if (version) return version
  throw new InstanceMismatch('当前服务器不支持所需的 API 版本。')
}

export async function discoverInstance(
  origin: string | Endpoint,
  request: typeof fetch | RequestTransport = fetch,
): Promise<Info> {
  const endpoint: Endpoint =
    typeof origin === 'string' ? { channel: 'https', address: origin } : origin
  const protocol = typeof request === 'function' ? apiProtocols[0] : request.target.protocol
  return readInfo(apiSender({ ...endpoint, instanceId: null, protocol }, request))
}

export class EarApi {
  private send: ReturnType<typeof apiSender>
  private target: BoundTarget
  constructor(
    private readonly request: typeof fetch | RequestTransport = fetch,
    target: InstanceBinding | BoundTarget = {
      origin: TEST_ORIGIN,
      instanceId: TEST_INSTANCE,
      protocol: 'dev0-2',
    },
    private readonly onUpgrade?: (protocol: InstanceBinding['protocol']) => void,
  ) {
    if (!isProtocol(target.protocol) || !uuid7.test(target.instanceId))
      throw new InstanceMismatch('服务器绑定无效。')
    this.target =
      'origin' in target
        ? {
            channel: 'https',
            address: target.origin,
            instanceId: target.instanceId,
            protocol: target.protocol,
          }
        : { ...target }
    this.send = apiSender(this.target, request)
  }

  get protocol() {
    return this.target.protocol
  }

  async info(): Promise<Info> {
    const info = await readInfo(this.send)
    if (info.instance_id !== this.target.instanceId)
      throw new InstanceMismatch('目标服务实例不匹配，已停止连接。')
    // The existing binding may move forward only after anonymous discovery on
    // the same origin and instance. Never renegotiate in response to a 404.
    const protocol = preferredProtocol(info)
    if (isNewerProtocol(protocol, this.protocol) && typeof this.request === 'function') {
      const next = { ...this.target, protocol }
      const send = apiSender(next, this.request)
      this.onUpgrade?.(protocol)
      this.target = next
      this.send = send
    }
    if (!info.api_versions.includes(this.protocol))
      throw new InstanceMismatch('服务器已不再支持绑定的协议，未降级或改投。')
    return info
  }

  async register({ username, password, displayName }: Registration): Promise<User> {
    const body = JSON.stringify({ username, password, display_name: displayName })
    const data = user(await this.send('/auth/register', 'POST', undefined, body))
    if (data.username !== username.toLowerCase() || data.is_admin) invalid()
    return data
  }

  async login(username: string, password: string, deviceId: string): Promise<Login> {
    const data = await this.send(
      '/auth/login',
      'POST',
      undefined,
      JSON.stringify({ username, password, device_id: deviceId }),
    )
    const account = user(data.user)
    if (
      account.username !== username.toLowerCase() ||
      typeof data.access_token !== 'string' ||
      !tokenPattern.test(data.access_token)
    )
      invalid()
    return {
      user: account,
      access_token: data.access_token,
      expires_at: timestamp(data.expires_at),
    }
  }

  async me(token: string): Promise<User> {
    return user(await this.send('/users/me', 'GET', token))
  }

  async logout(token: string): Promise<void> {
    await this.send('/auth/logout', 'POST', token)
  }

  async processors(token: string) {
    return selectModules(
      (await this.send('/modules', 'GET', token)).modules,
      'processor',
      processorEntry,
    )
  }

  async processorGrants(token: string) {
    return selectModules(
      (await this.send(grantPath, 'GET', token)).grants,
      'processor',
      processorGrant,
    )
  }

  async approveProcessor(token: string, current: OnlineProcessor) {
    const body = {
      base_policy_revision: revision(current.revision),
      confirm_inputs: true,
    } satisfies components['schemas']['Approval']
    const saved = onlineProcessor(
      await this.send(`${grantPath}/${moduleId(current.id)}`, 'PUT', token, JSON.stringify(body)),
    )
    if (
      saved.id !== current.id ||
      saved.version !== current.version ||
      saved.needsConfirmation ||
      !sameRules(saved.inputs, current.inputs)
    )
      throw new ApiError('无法确认处理器授权结果，请刷新核对。', false, 'integrity')
  }

  async apps(token: string): Promise<AppListing[]> {
    const parse = this.protocol === 'dev0-3' ? webCatalog : appDirectory
    return parse(await this.send('/modules', 'GET', token))
  }

  async appGrants(token: string): Promise<AppGrant[]> {
    return appGrants(await this.send(grantPath, 'GET', token))
  }

  appSettings(token: string, id: string) {
    return this.moduleSettings(token, id)
  }

  saveAppSettings(token: string, current: PersonalSettings, change: SettingsChange) {
    return this.saveModuleSettings(token, current, change)
  }

  async moduleSettings(token: string, id: string): Promise<PersonalSettings> {
    const result = await this.send(settingsPrefix + moduleId(id), 'GET', token)
    try {
      return parseSettings(result, id)
    } catch {
      throw new ApiError('无法核对个人设置，请刷新列表。', false, 'integrity')
    }
  }

  async saveModuleSettings(
    token: string,
    current: PersonalSettings,
    change: SettingsChange,
  ): Promise<PersonalSettings> {
    const id = moduleId(current.id)
    let snapshot: PersonalSettings
    let request: SettingsChange
    try {
      snapshot = parseSettings(current, id)
      request = settingsChange(snapshot, change) satisfies components['schemas']['SettingsChange']
    } catch {
      throw new ApiError('请核对当前设置和所有选项后再保存。', false, 'invalid-input')
    }
    const result = await this.send(settingsPrefix + id, 'PUT', token, JSON.stringify(request))
    try {
      const saved = parseSettings(result, id)
      if (
        saved.settings_revision !== snapshot.settings_revision &&
        sameSchema(snapshot, saved) &&
        sameValues(request.settings, saved.settings)
      )
        return saved
    } catch {
      // Never surface untrusted values or validation details from a response.
    }
    return unknownSettingsResult()
  }

  async appRevoke(token: string, id: string, policyRevision: string): Promise<void> {
    return this.revokeModule(token, id, policyRevision)
  }

  async revokeModule(token: string, id: string, policyRevision: string): Promise<void> {
    const path = `${grantPath}/${moduleId(id)}?base_policy_revision=${revision(policyRevision)}`
    await this.send(path, 'DELETE', token)
  }

  async appInfo(token: string, id: string): Promise<AppListing> {
    moduleId(id)
    const found = (await this.apps(token)).find((m) => m.id === id)
    if (found) return found
    const error = new ApiError('应用已离线或不再可用，请刷新应用列表。', false, 'app-changed')
    error.status = 404
    error.problem = 'not-found'
    throw error
  }

  async appPage(token: string, app: AppModule, variant: 'desktop' | 'default'): Promise<unknown> {
    if (
      this.protocol === 'dev0-3' ||
      !app.enabled ||
      app.role !== 'app' ||
      (variant !== 'desktop' && variant !== 'default') ||
      !Object.hasOwn(app.ui, variant) ||
      (variant === 'default' && Object.hasOwn(app.ui, 'desktop'))
    )
      throw new ApiError('应用尚未启用或没有适用的桌面页面。', false, 'denied')
    return this.send(
      `/modules/${moduleId(app.id)}/resources/${revision(app.app_revision)}/${variant}`,
      'GET',
      token,
    )
  }

  async appAccess(token: string, app: AppListing, policy: AppPolicy): Promise<AppListing> {
    if ('frontend' in app !== (this.protocol === 'dev0-3')) invalid()
    const path = `${grantPath}/${moduleId(app.id)}`
    const request = accessBody(app, policy)
    const body = JSON.stringify(request)
    if (Buffer.byteLength(body) > 16 * 1024)
      throw new ApiError('应用授权请求过大。', false, 'invalid-input')
    const saved = await this.send(path, 'PUT', token, body)
    return 'frontend' in app
      ? webAccessResult(saved, app, request)
      : accessResult(saved, app, request)
  }

  async appCall(token: string, call: AppCall, slot?: AppSlot): Promise<unknown> {
    if (this.protocol === 'dev0-3') invalid()
    return this.send('/app-calls', 'POST', token, appBody(call, slot), undefined, undefined, slot)
  }

  async frontend(token: string, app: WebApp, cancel: AbortSignal) {
    const { entry, frontend } = app
    if (
      this.protocol !== 'dev0-3' ||
      !app.enabled ||
      !frontend ||
      (entry !== 'desktop' && entry !== 'default') ||
      !Number.isSafeInteger(frontend.size) ||
      frontend.size < 1 ||
      frontend.size > 32 * 1024 * 1024
    )
      invalid()
    const path = `/modules/${moduleId(app.id)}/frontends/${revision(app.app_revision)}/${entry}`
    const zip = await this.webAttachment(token, cancel, { path, frontend })
    return new Uint8Array(zip.buffer)
  }

  private async webAttachment(
    token: string,
    signal: AbortSignal,
    source: { path: string; frontend: { size: number } } | (WebRequest & { call: string }),
  ) {
    let file: Awaited<ReturnType<typeof readWebAttachment>> | undefined
    const zip = 'frontend' in source
    await this.send(
      zip ? source.path : '/app-calls',
      zip ? 'GET' : 'POST',
      token,
      zip ? undefined : source.call,
      signal,
      async (response, combined) => {
        file = await readWebAttachment(response, combined, zip ? source.frontend : undefined)
      },
      zip ? undefined : source,
    )
    if (!file) invalid()
    return file
  }

  async webInvoke(
    token: string,
    app: WebApp,
    method: string,
    args: unknown,
    signal: AbortSignal,
    binary = false,
  ) {
    if (this.protocol !== 'dev0-3') invalid()
    const call = webCall(app, method, args, binary)
    try {
      if (binary)
        return { attachment: await this.webAttachment(token, signal, { call, app, method }) }
      return {
        value: await this.send('/app-calls', 'POST', token, call, signal, undefined, {
          app,
          method,
        }),
      }
    } catch (error) {
      // Business errors are also results: recheck the active page and grants before delivery.
      if (error instanceof WebRejection) return { appError: error.appError }
      throw error
    }
  }

  async list(token: string, userId: number, cursor?: string) {
    const query = new URLSearchParams({ limit: '20', sort_by: 'uploaded_at', order: 'desc' })
    if (cursor !== undefined) query.set('cursor', cursor)
    return remotePage(await this.send(`/raw-data?${query}`, 'GET', token), userId)
  }

  async detail(token: string, userId: number, id: string) {
    if (!uuid7.test(id)) invalid()
    const item = remoteItem(await this.send(`/raw-data/${id}`, 'GET', token), userId)
    if (item.id !== id) invalid()
    return item
  }

  async download(
    token: string,
    item: RemoteItem,
    destination: string | null,
    signal: AbortSignal,
    onBytes: (received: number) => void,
    guard?: () => void,
  ): Promise<Receipt> {
    if (!uuid7.test(item.id)) invalid()
    await this.send(
      `/raw-data/${item.id}/file`,
      'GET',
      token,
      undefined,
      signal,
      (response, current) => receiveFile(response, item, destination, current, onBytes, guard),
    )
    return {
      id: item.id,
      sha256: item.sha256,
      file_size_bytes: item.file_size_bytes,
      uploaded_at: item.uploaded_at,
    }
  }

  async upload(
    token: string,
    meta: Metadata,
    path: string,
    cancel?: AbortSignal,
    onBytes?: (sent: number) => void,
  ): Promise<Receipt> {
    if (!uuid7.test(meta.id) || !/^[0-9a-f]{64}$/.test(meta.sha256))
      throw new ApiError('原始数据 ID 或文件摘要格式错误。')
    const file = await openAsBlob(path, { type: meta.media_type }).catch(() => {
      throw new ApiError('无法读取本地原件。')
    })
    if (file.size !== meta.file_size_bytes) throw new ApiError('本地原件大小已变化，请检查文件。')
    const body = new FormData()
    body.set('metadata', JSON.stringify(meta))
    body.set('file', file, meta.file_name)
    // Track only bytes consumed by the request stream, never multipart overhead.
    // Reading the last byte does not confirm server persistence.
    const part = body.get('file')
    if (onBytes && part && typeof part !== 'string') {
      const stream = part.stream.bind(part)
      Object.defineProperty(part, 'stream', {
        value: () => {
          let sent = 0
          return stream().pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(bytes, sink) {
                cancel?.throwIfAborted()
                sent += bytes.byteLength
                onBytes(sent)
                sink.enqueue(bytes)
              },
            }),
          )
        },
      })
    }
    const data = await this.send(`/raw-data/${meta.id}`, 'PUT', token, body, cancel)
    cancel?.throwIfAborted()
    const { id, file_size_bytes, sha256, uploaded_at } = data
    if (id !== meta.id || file_size_bytes !== meta.file_size_bytes || sha256 !== meta.sha256)
      throw new ApiError('上传回执与本地原件不一致，未确认上传成功。', false, 'integrity')
    return { id, file_size_bytes, sha256, uploaded_at: timestamp(uploaded_at) }
  }
}
