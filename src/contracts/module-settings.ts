// Shared by the HTTP adapter, host and renderer. This is a closed set of scalar
// fields, not a general JSON Schema interpreter or an authorization mechanism.
export type SettingValue = boolean | number | string
export type SettingsValues = Record<string, SettingValue>
export type SettingField = {
  type: 'boolean' | 'integer' | 'number' | 'string'
  title: string
  description?: string | null
  default: SettingValue
  minimum?: number | null
  maximum?: number | null
  minLength?: number | null
  maxLength?: number | null
  enum?: SettingValue[] | null
}
export type PersonalSettings = {
  id: string
  settings_schema: {
    type: 'object'
    additionalProperties: false
    properties: Record<string, SettingField>
  }
  settings: SettingsValues
  settings_revision: string
}
export type SettingsChange = { base_settings_revision: string; settings: SettingsValues }

// Core 0.11 modules/settings.py: business preferences may not encode host state.
const reserved = new Set([
  'prototype',
  'constructor',
  'id',
  'role',
  'module_id',
  'user_id',
  'subject',
  'user_context',
  'task_context',
  'handle',
  'ticket',
  'caller',
  'binding',
  'token',
  'authorization',
  'password',
  'secret',
  'api_key',
  'proof',
  'session',
  'session_id',
  'installation_id',
  'app_revision',
  'app_id',
  'access_token',
  'instance_id',
  'policy_revision',
  'base_policy_revision',
  'granted_permissions',
  'granted_scope_ids',
  'granted_scopes',
  'requested_permissions',
  'egress_scopes',
  'permissions',
  'enabled',
  'settings',
  'settings_schema',
  'settings_revision',
  'base_settings_revision',
  'service',
  'version',
  'method',
  'input',
  'request_id',
  'raw_data_id',
  'processing_id',
  'processor',
])
const identifier = (s: string) => s.length <= 64 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(s)
const bytes = (input: unknown) => new TextEncoder().encode(JSON.stringify(input)).byteLength

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('设置格式不正确，请重新加载。')
}

// Accept only own enumerable JSON data. HTTP also rejects duplicate keys before
// converting the wire representation into objects.
function object(input: unknown, limit: number): Record<string, unknown> {
  check(input !== null && typeof input === 'object' && !Array.isArray(input))
  const proto = Object.getPrototypeOf(input)
  check(proto === Object.prototype || proto === null)
  const names = Reflect.ownKeys(input)
  check(names.length <= limit)
  for (const name of names) {
    const d = Object.getOwnPropertyDescriptor(input, name)
    check(typeof name === 'string' && d?.enumerable && 'value' in d)
  }
  return input as Record<string, unknown>
}

function exact(input: unknown, keys: string[]) {
  const obj = object(input, keys.length)
  check(keys.every((k) => Object.hasOwn(obj, k)))
  return obj
}

function text(input: unknown, limit: number): input is string {
  return (
    typeof input === 'string' &&
    input.length <= 2 * limit &&
    !/[\0\p{Cs}]/u.test(input) &&
    [...input].length <= limit
  )
}

function numeric(input: unknown, integer: boolean): input is number {
  return (
    typeof input === 'number' &&
    Number.isFinite(input) &&
    (Number.isSafeInteger(input) || (!integer && !Number.isInteger(input)))
  )
}

export function fieldIssue(field: SettingField, value: unknown): string | null {
  switch (field.type) {
    case 'boolean':
      if (typeof value !== 'boolean') return '请选择开启或关闭'
      break
    case 'integer':
    case 'number':
      if (!numeric(value, field.type === 'integer'))
        return field.type === 'integer' ? '请输入有效整数' : '请输入有效数字'
      if (field.minimum != null && value < field.minimum) return '低于允许的最小值'
      if (field.maximum != null && value > field.maximum) return '超过允许的最大值'
      break
    case 'string':
      if (!text(value, 1024)) return '请输入不超过 1024 个字的有效文本'
      if (field.minLength != null && [...value].length < field.minLength) return '内容太短'
      if (field.maxLength != null && [...value].length > field.maxLength) return '内容太长'
      break
    default:
      return '暂不支持这种设置'
  }
  return field.enum && !field.enum.includes(value) ? '请选择列表中的选项' : null
}

function field(input: unknown): SettingField {
  const obj = object(input, 9)
  const { type, title, description } = obj
  check(type === 'number' || type === 'integer' || type === 'string' || type === 'boolean')
  check(text(title, 128) && title.trim())
  const allowed = ['type', 'title', 'default', 'description', 'enum']
  if (type === 'number' || type === 'integer') allowed.push('minimum', 'maximum')
  if (type === 'string') allowed.push('minLength', 'maxLength')
  // Although optional fields are nullable in the generated DTO, Core accepts
  // omission only; the published schema never contains explicit nulls.
  check(Object.keys(obj).every((k) => allowed.includes(k) && obj[k] != null))
  if (description !== undefined) check(text(description, 512) && description.trim())
  for (const k of ['minimum', 'maximum'])
    if (Object.hasOwn(obj, k)) check(numeric(obj[k], type === 'integer'))
  for (const k of ['minLength', 'maxLength']) {
    const n = obj[k]
    if (n !== undefined) check(numeric(n, true) && n >= 0 && n <= 1024)
  }
  const result = { ...obj } as SettingField
  if (obj.enum !== undefined) {
    const options = obj.enum
    check(Array.isArray(options) && Object.getPrototypeOf(options) === Array.prototype)
    check(
      options.length >= 1 &&
        options.length <= 32 &&
        Reflect.ownKeys(options).length === options.length + 1,
    )
    result.enum = []
    for (let i = 0; i < options.length; i++) {
      const d = Object.getOwnPropertyDescriptor(options, i)
      check(d?.enumerable && 'value' in d)
      result.enum.push(d.value as SettingValue)
    }
    check(new Set(result.enum).size === result.enum.length)
    for (const value of result.enum) check(fieldIssue(result, value) === null)
  }
  // A valid default also proves that the inclusive bounds are consistent.
  check(Object.hasOwn(obj, 'default') && fieldIssue(result, result.default) === null)
  return result
}

export function fitsSettings(values: SettingsValues): boolean {
  return bytes(values) <= 8192
}

function values(input: unknown, properties: Record<string, SettingField>): SettingsValues {
  const raw = exact(input, Object.keys(properties))
  const result: SettingsValues = {}
  for (const [name, rule] of Object.entries(properties)) {
    check(fieldIssue(rule, raw[name]) === null)
    result[name] = raw[name] as SettingValue
  }
  check(fitsSettings(result))
  return result
}

export function parseSettings(input: unknown, expectedId: string): PersonalSettings {
  const raw = exact(input, ['id', 'settings_schema', 'settings', 'settings_revision'])
  const { id, settings_revision } = raw
  check(typeof id === 'string' && id === expectedId && id.length <= 194)
  const parts = id.split('.')
  check(
    parts.length === 3 &&
      parts.every((part) => identifier(part) && part !== 'prototype' && part !== 'constructor'),
  )
  check(typeof settings_revision === 'string' && /^[a-f0-9]{64}$/.test(settings_revision))
  const schema = exact(raw.settings_schema, ['type', 'additionalProperties', 'properties'])
  check(schema.type === 'object' && schema.additionalProperties === false)
  const fields = object(schema.properties, 32)
  check(Object.keys(fields).length > 0)
  const properties: Record<string, SettingField> = {}
  const defaults: SettingsValues = {}
  for (const [name, rule] of Object.entries(fields)) {
    check(identifier(name) && !reserved.has(name))
    const spec = field(rule)
    properties[name] = spec
    defaults[name] = spec.default
  }
  const settings_schema = { type: 'object', additionalProperties: false, properties } as const
  check(bytes(settings_schema) <= 16384 && fitsSettings(defaults))
  return { id, settings_schema, settings: values(raw.settings, properties), settings_revision }
}

export function settingsChange(current: PersonalSettings, input: unknown): SettingsChange {
  const raw = exact(input, ['base_settings_revision', 'settings'])
  const base_settings_revision = current.settings_revision
  check(
    typeof base_settings_revision === 'string' &&
      /^[a-f0-9]{64}$/.test(base_settings_revision) &&
      raw.base_settings_revision === base_settings_revision,
  )
  const result = {
    base_settings_revision,
    settings: values(raw.settings, current.settings_schema.properties),
  }
  check(bytes(result) <= 16384)
  return result
}

// Only compare already parsed projections. Object order is not identity, but
// changing an enum's order or a title is a declaration change in Core.
export function sameSchema(left: PersonalSettings, right: PersonalSettings): boolean {
  const a = left.settings_schema.properties,
    b = right.settings_schema.properties
  return (
    left.id === right.id &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([name, spec]) => {
      const other = b[name]
      return (
        other !== undefined &&
        Object.keys(spec).length === Object.keys(other).length &&
        (Object.keys(spec) as (keyof SettingField)[]).every(
          (k) => Object.hasOwn(other, k) && JSON.stringify(spec[k]) === JSON.stringify(other[k]),
        )
      )
    })
  )
}

export function sameValues(left: SettingsValues, right: SettingsValues): boolean {
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([k, v]) => Object.hasOwn(right, k) && v === right[k])
  )
}
