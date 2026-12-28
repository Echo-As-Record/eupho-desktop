import type { OnlineProcessor, ProcessorEntry, ProcessorGrant } from '../../contracts/processors'
import { moduleId, revision } from './apps'
import { ApiError } from './errors'

function check(condition: unknown): asserts condition {
  if (!condition) throw new ApiError('处理器声明或授权范围无效，请刷新后核对。', false, 'integrity')
}

function label(value: unknown, max = 128) {
  check(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= max &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value),
  )
  return value
}

function identifier(value: unknown) {
  const text = label(value, 256)
  check(/^[a-zA-Z0-9._+*:@/-]+$/.test(text))
  return text
}

function choices(value: unknown) {
  check(Array.isArray(value) && value.length > 0)
  return value.map(identifier).sort().join('、')
}

function rule(value: unknown, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  // Never silently omit an unfamiliar input restriction in a consent dialog.
  check(Object.keys(value).every((key) => keys.includes(key)))
  return value as Record<string, unknown>
}

function inputs(value: unknown, allowEmpty = false) {
  check(Array.isArray(value) && (allowEmpty || value.length > 0))
  return value
    .map((item) => {
      const r = rule(item, ['type', 'formats', 'unformatted', 'media_types'])
      check(r.unformatted === undefined || typeof r.unformatted === 'boolean')
      check(!r.unformatted || r.formats == null)
      const format = r.unformatted
        ? '仅未标注格式'
        : r.formats == null
          ? '不限格式'
          : `格式：${choices(r.formats)}`
      const media =
        r.media_types == null ? '不限媒体类型（含未知）' : `媒体：${choices(r.media_types)}`
      const type = identifier(r.type)
      return `${type === 'audio' ? '音频（audio）' : type} · ${format} · ${media}`
    })
    .sort()
}

// An unsupported scope cannot be approved, but must not block revocation by ID.
function project<T>(parse: () => T): T | null {
  try {
    return parse()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'integrity') return null
    throw error
  }
}

export function processorEntry(m: Record<string, unknown>): ProcessorEntry {
  const id = moduleId(m.id)
  return project(() => onlineProcessor(m)) ?? { id, invalid: true }
}

export function processorGrant(m: Record<string, unknown>): ProcessorGrant {
  check(m.role === 'processor')
  return {
    id: moduleId(m.id),
    revision: revision(m.policy_revision),
    inputs: project(() => inputs(m.granted_inputs)),
  }
}

export function onlineProcessor(m: Record<string, unknown>): OnlineProcessor {
  check(m.role === 'processor' && typeof m.input_confirmation_required === 'boolean')
  check(m.has_settings == null || typeof m.has_settings === 'boolean')
  const active = inputs(m.granted_inputs, true)
  check(m.input_confirmation_required || active.length > 0)
  check(Array.isArray(m.outputs))
  const outputs = m.outputs.map((item) => {
    const r = rule(item, ['type', 'format', 'evidence'])
    check(r.evidence === 'observed' || r.evidence === 'computed' || r.evidence === 'inferred')
    const evidence = { observed: '观测', computed: '计算', inferred: '推断' }[r.evidence]
    return `${identifier(r.type)} · ${r.format == null ? '纯文本' : identifier(r.format)} · ${evidence}`
  })
  return {
    id: moduleId(m.id),
    name: label(m.name),
    version: identifier(m.version),
    hasSettings: m.has_settings === true,
    description: m.description ? (project(() => label(m.description, 1024)) ?? '') : '',
    revision: revision(m.policy_revision),
    inputs: inputs(m.inputs),
    outputs,
    active,
    needsConfirmation: m.input_confirmation_required,
  }
}
