import { describe, expect, it, vi } from 'vitest'
import {
  fieldIssue,
  fitsSettings,
  parseSettings,
  settingsChange,
  sameSchema,
  sameValues,
  type PersonalSettings,
  type SettingField,
  type SettingsValues,
} from '../../src/contracts/module-settings'

const id = 'example.samples.record_count'
const rev = 'a1'.repeat(32)
const flag: SettingField = { type: 'boolean', title: '按类型统计', default: false }
const text: SettingField = { type: 'string', title: '标签', default: '' }
const demo: PersonalSettings = {
  id,
  settings_revision: rev,
  settings_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      by_type: flag,
      threshold: { type: 'number', title: '阈值', minimum: 0, maximum: 1, default: 0.5 },
      minimum_duration_ms: {
        type: 'integer',
        title: '最短持续时间',
        description: '毫秒',
        minimum: 0,
        default: 200,
      },
      category_filter: {
        type: 'string',
        title: '分类',
        default: 'all',
        enum: ['all', 'exclude_speech'],
      },
    },
  },
  settings: { by_type: true, threshold: 0.7, minimum_duration_ms: 200, category_filter: 'all' },
}
function report(properties: Record<string, unknown>, settings: Record<string, unknown>) {
  return { ...demo, settings_schema: { ...demo.settings_schema, properties }, settings }
}
const change = (settings: unknown) => ({ base_settings_revision: rev, settings })
const single = (field: unknown, value: unknown) =>
  parseSettings(report({ style: field }, { style: value }), id)

describe('模块个人设置 · 身份和响应投影', () => {
  it('接受严格四字段响应，读取和写入都不与输入共享可变对象', () => {
    const source = structuredClone(demo)
    const value = parseSettings(source, id)
    expect(value).toEqual(demo)
    const request = change(source.settings)
    const output = settingsChange(value, request)
    expect(output).toEqual(request)
    source.settings_schema.properties.category_filter!.enum!.pop()
    source.settings.by_type = false
    expect(value).toEqual(demo)
    expect(output.settings.by_type).toBe(true)
  })
  it('只接受匹配的三段模块名，不允许来自另一个同名页', () => {
    expect(() => parseSettings(demo, 'example.samples.other')).toThrow()
    for (const name of [
      'abc',
      'demo.test',
      'a.b.c.d',
      'a.b.test-z',
      'a.b.c_',
      'a.b.__proto__',
      'a.b.prototype',
      'constructor.a.b',
      'a.b.C',
      'a.' + 'b'.repeat(65) + '.c',
    ])
      expect(() => parseSettings({ ...demo, id: name }, name)).toThrow()
  })
  it('拒绝额外字段、旧版身份和非设置修订', () => {
    for (const extra of [
      { installation_id: 'other' },
      { settings_revision: undefined },
      { policy_revision: rev },
      { settings_revision: rev.toUpperCase() },
      { settings_revision: 'a'.repeat(63) },
      { settings_revision: 4 },
    ])
      expect(() => parseSettings({ ...demo, ...extra }, id)).toThrow()
    for (const input of [null, [], {}, false, [], Object.create(demo), new Map()])
      expect(() => parseSettings(input, id)).toThrow()
  })
  it('拒绝隐藏键、访问器与自定义原型，不调用 getter 或 toJSON', () => {
    const get = vi.fn(() => 'synthetic-private')
    const exotic = Object.defineProperty({ ...flag }, 'title', { get })
    for (const rule of [
      exotic,
      Object.create(flag),
      { ...flag, toJSON: get },
      { ...flag, [Symbol()]: 0 },
      Object.defineProperty({ ...flag }, 'x', { value: 0 }),
    ])
      expect(() => single(rule, false)).toThrow()
    const options = Object.defineProperty(['a'], '0', { get })
    expect(() => single({ ...text, default: 'a', enum: options }, 'a')).toThrow()
    expect(get).not.toHaveBeenCalled()
    const plain = Object.assign(Object.create(null), demo.settings)
    expect(parseSettings({ ...demo, settings: plain }, id).settings).toEqual(demo.settings)
  })
})

describe('受限平面设置声明', () => {
  it('要求封闭对象和 1 至 32 个字段；拒绝 JSON Schema 扩展或含混类型', () => {
    for (const patch of [
      { type: 'array' },
      { required: [] },
      { additionalProperties: 0 },
      { additionalProperties: true },
      { additionalProperties: undefined },
      { properties: {} },
      { properties: [] },
      { properties: null },
    ])
      expect(() =>
        parseSettings({ ...demo, settings_schema: { ...demo.settings_schema, ...patch } }, id),
      ).toThrow()
    const keys = Array.from({ length: 32 }, (_, i) => 'option_' + i)
    const fields = Object.fromEntries(keys.map((key) => [key, flag]))
    const values = Object.fromEntries(keys.map((key) => [key, false]))
    expect(parseSettings(report(fields, values), id).settings).toEqual(values)
    expect(() =>
      parseSettings(report({ ...fields, extra: flag }, { ...values, extra: true }), id),
    ).toThrow()
  })
  it('保留单词不能作为个人设置名；不按片段任意拒绝合法业务字段', () => {
    for (const name of [
      'x'.repeat(65),
      'x__y',
      'a.1',
      'x_',
      '_x',
      '0x',
      'Foo',
      'a-b',
      '__proto__',
      'prototype',
      'constructor',
      'id',
      'token',
      'user_id',
      'password',
      'proof',
      'ticket',
      'api_key',
      'subject',
      'user_context',
      'module_id',
      'settings_schema',
      'base_settings_revision',
      'base_policy_revision',
      'granted_scope_ids',
      'granted_scopes',
      'egress_scopes',
      'permissions',
      'enabled',
      'processor',
      'method',
      'request_id',
      'service',
    ])
      expect(() => parseSettings(report({ [name]: flag }, { [name]: false }), id)).toThrow()
    const key = 'a'.repeat(64)
    expect(
      parseSettings(report({ [key]: flag, by_type: flag }, { [key]: false, by_type: true }), id)
        .settings.by_type,
    ).toBe(true)
  })
  it('不接收无效元数据，说明以普通 Unicode 文本保留而不执行', () => {
    const title = '📌'.repeat(128),
      description = '界'.repeat(512)
    expect(single({ ...flag, title, description }, false).settings_schema.properties.style).toEqual(
      { ...flag, title, description },
    )
    for (const patch of [
      { type: 'array' },
      { title: '  ' },
      { title: title + 'a' },
      { title: 'a\0b' },
      { description: null },
      { description: undefined },
      { description: '\n' },
      { description: description + 'a' },
      { format: 'url' },
      { minimum: null },
      { enum: null },
      { default: undefined },
    ])
      expect(() => single({ ...flag, ...patch }, false)).toThrow()
    expect(() => single({ type: 'boolean', title: 'a' }, false)).toThrow()
    expect(
      single({ ...flag, title: '<script>demo</script>' }, false).settings_schema.properties.style
        ?.title,
    ).toBe('<script>demo</script>')
  })
  it('拒绝重复、越界、类型不一和默认值不在其中的枚举项', () => {
    const rule = { type: 'number', title: '阈值', minimum: 0, maximum: 1, default: 0.5 }
    for (const entries of [
      [0.5, 0.5],
      [0.5, 1.1],
      [0.5, false],
      [0.5, '1'],
      [0.5, null],
      [0.5, Infinity],
      [0.5, {}],
      [0.5, []],
      [0, 1],
      Object.assign(Array(3), { 0: 0.5, 2: 1 }),
      [],
      new Set([0.5]),
      Array.from({ length: 33 }, (_, i) => i / 32),
    ])
      expect(() => single({ ...rule, enum: entries }, 0.5)).toThrow()
    expect(single({ ...flag, enum: [true, false] }, true).settings.style).toBe(true)
    expect(() => single({ ...rule, enum: [0.5, 1] }, 0)).toThrow()
  })
  it('边界只能用于对应类型，声明、默认值和读取值均检查', () => {
    const integer = { title: '计数', type: 'integer', default: 1, minimum: 1, maximum: 3 }
    for (const bad of [
      { ...integer, minimum: 1.1 },
      { ...integer, maximum: 0 },
      { ...integer, default: 4 },
      { ...integer, default: '1' },
      { ...integer, maxLength: 4 },
      { ...integer, maximum: 2 ** 53 },
      { ...flag, minimum: 0 },
      { ...flag, minLength: 0 },
      { ...text, minimum: 1 },
      { ...text, minLength: true },
      { ...text, minLength: -1 },
      { ...text, maxLength: 1025 },
      { ...text, minLength: 0.5 },
    ])
      expect(() => single(bad, bad.default)).toThrow()
    expect(single(integer, 3).settings.style).toBe(3)
    expect(() => single(integer, 4)).toThrow()
  })
})

describe('完整替换与数据完整性', () => {
  it('按照码点而非 UTF-16 单元统计文字；拒绝 NUL 和孤立代理项', () => {
    const valid = '📌'.repeat(1024)
    expect(fieldIssue(text, valid)).toBeNull()
    expect(fieldIssue({ ...text, minLength: 2, maxLength: 2 }, '📌A')).toBeNull()
    for (const value of [valid + 'x', '\ud800', '\udfff', 'a\0b', [], null, 1])
      expect(fieldIssue(text, value)).toBeTruthy()
    expect(fieldIssue({ ...text, minLength: 2 }, '📌')).toBeTruthy()
    expect(fieldIssue({ ...text, maxLength: 0 }, '📌')).toBeTruthy()
  })
  it('不隐式转换布尔和数字，拒绝非有限数和无法可靠表示的整数', () => {
    for (const n of [NaN, Infinity, -Infinity, 2 ** 53, -(2 ** 53), '5', true, [], null, undefined])
      expect(fieldIssue({ title: '值', default: 0, type: 'number' }, n)).toBeTruthy()
    for (const bad of [0, 'true', 1, {}, null]) expect(fieldIssue(flag, bad)).toBeTruthy()
    const n = demo.settings_schema.properties.minimum_duration_ms!
    expect(fieldIssue(n, Number.MAX_SAFE_INTEGER)).toBeNull()
    expect(fieldIssue(n, 0)).toBeNull()
    expect(fieldIssue(n, 1.5)).toBeTruthy()
    expect(fieldIssue(n, -1)).toBeTruthy()
  })
  it('写入严格匹配独立设置修订，不能缺项或附加声明和权限', () => {
    for (const input of [
      undefined,
      [],
      { settings: demo.settings },
      { ...change(demo.settings), base_settings_revision: 'e'.repeat(64) },
      { ...change(demo.settings), user_id: 2 },
      change({}),
      change(null),
      change({ ...demo.settings, permissions: [] }),
      change({ ...demo.settings, by_type: 'true' }),
      change({ ...demo.settings, threshold: 2 }),
      change({ ...demo.settings, minimum_duration_ms: 1.01 }),
    ])
      expect(() => settingsChange(demo, input)).toThrow()
    expect(settingsChange(demo, change(demo.settings))).toEqual(change(demo.settings))
  })
  it('错误不回显个人字段或内容', () => {
    const value = 'synthetic-private-user-text'
    const problem = fieldIssue(flag, value)
    expect(problem).toBeTruthy()
    expect(problem).not.toContain(value)
    expect(() => settingsChange(demo, change({ ...demo.settings, by_type: value }))).toThrow(
      /^设置格式不正确，请重新加载。$/,
    )
  })
  it('UTF-8 紧凑 JSON 的 8192 字节边界适用于默认对象、当前值与提交值', () => {
    // 22 bytes of JSON syntax, 8170 bytes of text including one JSON escape.
    const exact = { a: '📌'.repeat(1024), b: '📌'.repeat(1018), c: '\n' }
    const large = { ...exact, c: '\na' }
    expect(new TextEncoder().encode(JSON.stringify(exact)).length).toBe(8192)
    expect(fitsSettings(exact)).toBe(true)
    expect(fitsSettings(large)).toBe(false)
    const current = parseSettings(report({ a: text, b: text, c: text }, exact), id)
    expect(settingsChange(current, change(exact))).toEqual(change(exact))
    expect(() => settingsChange(current, change(large))).toThrow()
    expect(() => parseSettings({ ...current, settings: large }, id)).toThrow()
    const defaults = Object.fromEntries(
      Object.entries(large).map(([k, v]) => [k, { ...text, default: v }]),
    )
    expect(() => parseSettings(report(defaults, exact), id)).toThrow()
  })
  it('声明的 16 KiB 限制单独核验，不能通过较小的实际设置绕过', () => {
    const fields: Record<string, SettingField> = {},
      settings: SettingsValues = {}
    for (let i = 0; i < 8; i++) {
      fields['key_' + i] = { ...flag, description: '📌'.repeat(512) }
      settings['key_' + i] = true
    }
    expect(() => parseSettings(report(fields, settings), id)).toThrow()
    delete fields.key_7
    delete settings.key_7
    expect(parseSettings(report(fields, settings), id).settings).toEqual(settings)
  })
  it('比较忽略对象键序和修订，不忽略声明、枚举顺序或模块身份', () => {
    const reverse = (value: object) => Object.fromEntries(Object.entries(value).reverse())
    const fields = Object.fromEntries(
      Object.entries(demo.settings_schema.properties)
        .reverse()
        .map(([k, v]) => [k, reverse(v)]),
    )
    const updated = parseSettings(
      { ...report(fields, reverse(demo.settings)), settings_revision: '0'.repeat(64) },
      id,
    )
    expect(sameSchema(demo, updated)).toBe(true)
    expect(sameValues(demo.settings, updated.settings)).toBe(true)
    expect(sameSchema(demo, { ...updated, id: 'demo.sample.other' })).toBe(false)
    updated.settings.threshold = 0.2
    expect(sameValues(demo.settings, updated.settings)).toBe(false)
    expect(sameSchema(demo, updated)).toBe(true)
    const category = updated.settings_schema.properties.category_filter!
    category.enum!.reverse()
    expect(sameSchema(demo, updated)).toBe(false)
    category.enum!.reverse()
    category.title = '新标题'
    expect(sameSchema(demo, updated)).toBe(false)
    expect(sameValues({ flag: true }, { flag: 'true' })).toBe(false)
    expect(sameValues({ flag: true }, { flag: true, a: 1 })).toBe(false)
  })
})
