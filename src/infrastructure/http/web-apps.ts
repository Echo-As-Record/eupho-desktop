import { isDeepStrictEqual, types } from 'node:util'
import type { AppPolicy, WebApp } from '../../contracts/apps'
import {
  appDeclaration,
  appNeeds,
  check,
  member,
  moduleId,
  object,
  revision,
  selectModules,
  verifyAccess,
} from './apps'
import { ApiError } from './errors'

export type { WebApp } from '../../contracts/apps'

// Only the public business payload may cross the bridge, never the surrounding
// HTTP problem or any of its platform fields. details remains opaque JSON.
export class WebRejection extends ApiError {
  constructor(readonly appError: { code: string; message: string; details?: unknown }) {
    super('应用拒绝了此次业务请求。')
    this.status = 422
  }
}

export function webRejection(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { code, message, details } = value as Record<string, unknown>
  if (
    Object.keys(value).some((key) => !['code', 'message', 'details'].includes(key)) ||
    typeof code !== 'string' ||
    !/^[a-zA-Z0-9_.-]{1,128}$/.test(code) ||
    typeof message !== 'string' ||
    !message.length ||
    Array.from(message).length > 1024
  )
    return
  return new WebRejection({ code, message, ...(details !== undefined && { details }) })
}

function desktopFrontend(value: unknown): Pick<WebApp, 'entry' | 'frontend'> {
  const variants = Object.entries(object(value))
  check(variants.length > 0 && variants.length <= 3)
  let entry: WebApp['entry'] = null
  let frontend: WebApp['frontend'] = null
  for (const [key, spec] of variants) {
    check(key === 'desktop' || key === 'default' || key === 'phone')
    const { runtime, size, sha256 } = object(spec)
    check(
      typeof runtime === 'string' &&
        runtime.length <= 21 &&
        /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(runtime),
    )
    check(
      typeof size === 'number' && Number.isInteger(size) && size > 0 && size <= 32 * 1024 * 1024,
    )
    const digest = revision(sha256)
    if (key === 'desktop' || (key === 'default' && entry === null)) {
      entry = key
      frontend = { runtime, size, sha256: digest }
    }
  }
  // Select first, then check compatibility. Never bypass an incompatible desktop entry.
  return frontend?.runtime === '1.0' ? { entry, frontend } : { entry: null, frontend: null }
}

function webApp(m: Record<string, unknown>): WebApp {
  const app = appDeclaration(m)
  const available = app.egress_scopes.map((s) => s.id)
  check(!!available.length === app.requested_permissions.includes('data.egress'))
  const exports = Object.entries(object(m.exports))
  check(exports.length <= 32)
  const needs: WebApp['needs'] = {}
  for (const [key, spec] of exports) {
    const requirement = object(spec)
    check(
      Object.keys(requirement).every((field) => field === 'permissions' || field === 'scope_ids'),
    )
    needs[member(key)] = appNeeds(requirement, app.requested_permissions, available)
  }
  return { ...app, ...desktopFrontend(m.frontend), methods: Object.keys(needs), needs }
}

export function webCatalog(value: unknown): WebApp[] {
  return selectModules(object(value).modules, 'app', webApp)
}

export function webAccessResult(value: unknown, app: WebApp, policy: AppPolicy): WebApp {
  const result = verifyAccess(webApp(object(value)), app, policy)
  // An authorization update does not change the executable, exports or declared scope.
  check(
    result.version === app.version &&
      result.entry === app.entry &&
      isDeepStrictEqual(result.frontend, app.frontend) &&
      isDeepStrictEqual(result.needs, app.needs) &&
      isDeepStrictEqual(result.requested_permissions, app.requested_permissions) &&
      isDeepStrictEqual(result.egress_scopes, app.egress_scopes),
  )
  return result
}

const maxEnvelope = 256 * 1024
const unsafe = new Set(['__proto__', 'prototype', 'constructor'])

function invalid(): never {
  throw new ApiError('应用调用参数无效或请求超过 256 KiB。', false, 'invalid-input')
}

function validateArguments(args: unknown) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) invalid()
  // Bound expansion of shared subtrees before JSON.stringify; measure the complete
  // UTF-8 envelope afterwards. Reject values JSON would omit or silently coerce.
  let remaining = maxEnvelope
  function text(s: string) {
    remaining -= s.length
    if (remaining < 0 || s.includes('\0') || /\p{Cs}/u.test(s)) invalid()
  }
  function visit(value: unknown, depth: number) {
    if (depth > 32 || --remaining < 0) invalid()
    if (value === null || typeof value === 'boolean') return
    if (typeof value === 'string') return text(value)
    if (typeof value === 'number') {
      if (
        !Number.isFinite(value) ||
        Object.is(value, -0) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value))
      )
        invalid()
      return
    }
    if (typeof value !== 'object' || types.isProxy(value)) invalid()
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) invalid()
    const keys = Reflect.ownKeys(value)
    if (array && keys.length !== value.length + 1) invalid()
    for (const [index, key] of keys.entries()) {
      if (array && key === 'length') continue
      if (typeof key !== 'string' || unsafe.has(key) || (array && key !== String(index))) invalid()
      if (!array) text(key)
      const property = Object.getOwnPropertyDescriptor(value, key)
      if (!property?.enumerable || !('value' in property)) invalid()
      visit(property.value, depth + 1)
    }
  }
  visit(args, 0)
}

export function webCall(app: WebApp, method: string, args: unknown = {}, binary = false): string {
  check(app.enabled && app.entry && app.frontend && app.methods.includes(member(method)))
  validateArguments(args)
  const payload = JSON.stringify({
    app_id: moduleId(app.id),
    app_revision: revision(app.app_revision),
    method,
    arguments: args,
    ...(binary && { response_type: 'binary' }),
  })
  if (Buffer.byteLength(payload) > maxEnvelope) invalid()
  return payload
}
