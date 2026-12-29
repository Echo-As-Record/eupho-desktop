import { describe, expect, it, vi } from 'vitest'
import type { AppPolicy } from '../../src/contracts/apps'
import { TEST_INSTANCE, TEST_ORIGIN } from '../../src/contracts/desktop'
import { EarApi } from '../../src/infrastructure/http'
import { coversGrant, mayInvoke, webManifest } from '../../src/modules/apps'
import { accessBody } from '../../src/infrastructure/http/apps'
import { webAccessResult, webCall, webCatalog } from '../../src/infrastructure/http/web-apps'

const bundle = { runtime: '1.0', size: 300, sha256: 'a'.repeat(64) }
const blank = {
  id: 'example.blank.main',
  role: 'app',
  name: '空应用',
  version: '0.1.0',
  icon: false,
  enabled: true,
  app_revision: 'b'.repeat(64),
  policy_revision: 'c'.repeat(64),
  frontend: { default: bundle },
  exports: {},
  requested_permissions: [],
  egress_scopes: [],
  granted_permissions: [],
  granted_scopes: [],
}
const records = {
  ...blank,
  id: 'eupho.records.main',
  name: '记录',
  requested_permissions: ['records.read'],
  exports: { browse: { permissions: ['records.read'], scope_ids: [] } },
}
const parse = (item: unknown) => webCatalog({ modules: [item] })[0]!
const app = parse(records)

it('清单不按内置应用名称、导出方法或旧包摘要筛选，仍要求运行时兼容', () => {
  const fresh = parse({ ...blank, id: 'demo.board.main', exports: { paint: {} } })
  expect(webManifest(fresh)).toEqual({
    frontend: bundle,
    requested_permissions: [],
    needs: { paint: { permissions: [], scope_ids: [] } },
  })
  expect(webManifest({ ...fresh, entry: null })).toBeUndefined()
  expect(webManifest({ ...fresh, frontend: { ...bundle, runtime: '2.0' } })).toBeUndefined()
  expect(mayInvoke(fresh, 'paint')).toBe(true)
  expect(mayInvoke(fresh, 'browse')).toBe(false)
  expect(mayInvoke({ ...fresh, enabled: false }, 'paint')).toBe(false)
  expect(mayInvoke(app, 'browse')).toBe(false)
})

it('调用需要全部权限及指定外发范围；个人授权缩减或范围语义变化不能保留页面', () => {
  const a = { id: 'a', target: 'a.invalid', purpose: '合成测试', categories: ['audio', 'note'] }
  const b = { ...a, id: 'b', target: 'b.invalid' }
  const permissions = ['data.egress', 'model.invoke']
  const spec = {
    ...blank,
    requested_permissions: permissions,
    egress_scopes: [a, b],
    exports: { run: { permissions, scope_ids: ['a', 'b'] } },
  }
  const full = parse({ ...spec, granted_permissions: permissions, granted_scopes: [a, b] })
  expect(mayInvoke(full, 'run')).toBe(true)
  expect(mayInvoke({ ...full, granted_permissions: ['data.egress'] }, 'run')).toBe(false)
  expect(mayInvoke({ ...full, granted_scopes: [b] }, 'run')).toBe(false)
  expect(
    coversGrant({ ...full, granted_scopes: [b, { ...a, categories: ['note', 'audio'] }] }, full),
  ).toBe(true)
  for (const granted_scopes of [
    [a],
    [a, { ...b, target: 'c.invalid' }],
    [a, { ...b, purpose: '变化' }],
    [a, { ...b, categories: ['note'] }],
  ])
    expect(coversGrant({ ...full, granted_scopes }, full)).toBe(false)
})

it('前端下载只接收同修订完整 ZIP，拒绝部分内容、头不匹配、短流和超量', async () => {
  const request = vi.fn<typeof fetch>()
  const api = new EarApi(request, {
    protocol: 'dev0-3',
    origin: TEST_ORIGIN,
    instanceId: TEST_INSTANCE,
  })
  const download = () => api.frontend('synthetic', app, new AbortController().signal)
  const headers = {
    'content-length': '300',
    'content-type': 'application/zip',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  }
  request.mockResolvedValueOnce(new Response(new Uint8Array(300), { headers }))
  expect(await download()).toHaveLength(300)
  expect(request.mock.calls[0]?.[0]).toBe(
    `${TEST_ORIGIN}/api/dev0-3/modules/${app.id}/frontends/${app.app_revision}/default`,
  )
  for (const change of [
    { 'content-range': 'bytes 0-299/300' },
    { 'content-type': 'text/plain' },
    { 'cache-control': 'public' },
    { 'x-content-type-options': '' },
    { 'content-length': '299' },
  ]) {
    request.mockResolvedValueOnce(
      new Response(new Uint8Array(300), { headers: { ...headers, ...change } }),
    )
    await expect(download()).rejects.toThrow()
  }
  for (const length of [299, 301]) {
    request.mockResolvedValueOnce(new Response(new Uint8Array(length), { headers }))
    await expect(download()).rejects.toThrow()
  }
  expect(request).toHaveBeenCalledTimes(8)
})

describe('dev0-3 应用目录', () => {
  it('只投影在线应用字段；保留未启用项、空导出与独立的设置能力', () => {
    const apps = webCatalog({
      modules: [
        { id: 'example.audio.main', role: 'processor' },
        {
          ...blank,
          enabled: false,
          has_settings: true,
          settings: { ignored: true },
          token: 'ignored',
        },
        records,
      ],
    })
    expect(apps.map((a) => a.id)).toEqual([blank.id, records.id])
    expect(apps[0]).toMatchObject({
      enabled: false,
      has_settings: true,
      methods: [],
      needs: {},
      entry: 'default',
      frontend: bundle,
    })
    expect(apps[0]).not.toHaveProperty('settings')
    expect(apps[0]).not.toHaveProperty('token')
    expect(apps[1]).toMatchObject({
      granted_permissions: [],
      methods: ['browse'],
      needs: records.exports,
    })
    expect(() => webCatalog({ modules: [blank, { id: blank.id, role: 'processor' }] })).toThrow()
  })
  it('优先 desktop；专用项不兼容时不可改选 default', () => {
    const desktop = { ...bundle, sha256: 'd'.repeat(64) }
    for (const frontend of [
      { desktop, default: bundle },
      { default: bundle, desktop },
      { desktop },
    ]) {
      expect(parse({ ...blank, frontend })).toMatchObject({ entry: 'desktop', frontend: desktop })
    }
    for (const frontend of [
      { phone: bundle },
      { default: bundle, desktop: { ...desktop, runtime: '1.1' } },
      { default: { ...bundle, runtime: '2.0' } },
    ]) {
      expect(parse({ ...blank, frontend })).toMatchObject({ entry: null, frontend: null })
    }
  })
  it('拒绝缺失、损坏、超额归档元信息和不明入口', () => {
    for (const frontend of [
      {},
      null,
      { web: bundle },
      { desktop: null, default: bundle },
      ...[
        { runtime: '01.0' },
        { runtime: '1.0.0' },
        { sha256: 'A'.repeat(64) },
        { size: 0 },
        { size: 1.5 },
        { size: 32 * 1024 * 1024 + 1 },
      ].map((bad) => ({ default: bundle, desktop: { ...bundle, ...bad } })),
    ]) {
      expect(() => parse({ ...blank, frontend })).toThrow(
        expect.objectContaining({ code: 'integrity' }),
      )
    }
  })
  it('拒绝虚构导出、未声明权限、重复范围和错误的权限类型', () => {
    for (const exports of [
      [],
      { constructor: {} },
      { 'a.b': {} },
      { run: { slots: [] } },
      { run: null },
      { run: { permissions: null } },
      { run: { permissions: ['records.read', 'records.read'] } },
      { run: { permissions: ['background.run'] } },
      { run: { scope_ids: ['missing'] } },
      Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['m' + i, {}])),
    ]) {
      expect(() => parse({ ...records, exports })).toThrow()
    }
    expect(() => parse({ ...blank, requested_permissions: ['data.egress'] })).toThrow()
    expect(() => parse({ ...records, granted_permissions: ['model.invoke'] })).toThrow()
    expect(parse({ ...blank, exports: { load: {} } }).needs).toEqual({
      load: { permissions: [], scope_ids: [] },
    })
  })
})

describe('WebView 授权与业务信封', () => {
  it('完整策略写入后只接受同一应用、声明、授权和修订', () => {
    const policy: AppPolicy = {
      enabled: true,
      base_policy_revision: app.policy_revision,
      granted_permissions: ['records.read'],
      granted_scope_ids: [],
    }
    expect(accessBody(app, policy)).toEqual(policy)
    const updated = {
      ...records,
      granted_permissions: policy.granted_permissions,
      policy_revision: 'd'.repeat(64),
    }
    expect(webAccessResult(updated, app, policy)).toEqual(parse(updated))
    for (const patch of [
      { id: blank.id },
      { app_revision: 'e'.repeat(64) },
      { enabled: false },
      { granted_permissions: [] },
      { frontend: { default: { ...bundle, sha256: 'e'.repeat(64) } } },
      { exports: {} },
    ]) {
      expect(() => webAccessResult({ ...updated, ...patch }, app, policy)).toThrow()
    }
  })
  it('外发范围 ID 一致但目标不同也不能继承批准', () => {
    const scope = { id: 'out', target: 'a.invalid', purpose: '合成测试', categories: ['records'] }
    const declaration = {
      ...blank,
      requested_permissions: ['data.egress'],
      egress_scopes: [scope],
      exports: { send: { permissions: ['data.egress'], scope_ids: ['out'] } },
    }
    const policy: AppPolicy = {
      enabled: true,
      base_policy_revision: blank.policy_revision,
      granted_permissions: ['data.egress'],
      granted_scope_ids: ['out'],
    }
    const changed = [{ ...scope, target: 'b.invalid' }]
    expect(() =>
      webAccessResult(
        {
          ...declaration,
          egress_scopes: changed,
          granted_permissions: policy.granted_permissions,
          granted_scopes: changed,
        },
        parse(declaration),
        policy,
      ),
    ).toThrow()
  })
  it('只允许当前导出，身份和修订由宿主提供，不解释业务对象里的同名键', () => {
    const args = {
      app_id: blank.id,
      app_revision: 'other',
      subject: 7,
      user_context: { value: [true, null, '中文', 0.5] },
    }
    expect(JSON.parse(webCall(app, 'browse', args))).toStrictEqual({
      app_id: app.id,
      app_revision: app.app_revision,
      method: 'browse',
      arguments: args,
    })
    expect(JSON.parse(webCall(app, 'browse')).arguments).toEqual({})
    expect(() => webCall(parse(blank), 'hello')).toThrow()
    expect(() => webCall(app, 'other')).toThrow()
    expect(() => webCall({ ...app, enabled: false }, 'browse')).toThrow()
    expect(() => webCall({ ...app, entry: null, frontend: null }, 'browse')).toThrow()
  })
  it('拒绝原型键、不能无损传递的对象与循环；不执行 getter 或 toJSON', () => {
    const spy = vi.fn()
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    for (const args of [null, [], 'string', false, 42])
      expect(() => webCall(app, 'browse', args)).toThrow()
    for (const bad of [
      JSON.parse('{"__proto__":1}'),
      { constructor: true },
      { prototype: {} },
      cycle,
      [undefined],
      Array(2),
      Object.assign([1], { extra: true }),
      { [Symbol()]: 1 },
      new Date(),
      new Map(),
      new Uint8Array(1),
      { toJSON: spy },
      Object.defineProperty({}, 'x', { get: spy, enumerable: true }),
      Object.defineProperty({}, 'hidden', { value: 1 }),
      undefined,
      Infinity,
      NaN,
      Number.MAX_SAFE_INTEGER + 1,
      -0,
      1n,
      '\0',
      '\ud800',
      { '\udc00': 0 },
    ]) {
      expect(() => webCall(app, 'browse', { bad })).toThrow(
        expect.objectContaining({ code: 'invalid-input' }),
      )
    }
    expect(spy).not.toHaveBeenCalled()
  })
  it('限制业务嵌套深度与整个信封的 UTF-8 字节数', () => {
    let nested: unknown = 1
    for (let i = 0; i < 31; i++) nested = [nested]
    expect(() => webCall(app, 'browse', { nested })).not.toThrow()
    expect(() => webCall(app, 'browse', { nested: [nested] })).toThrow()
    const budget = 256 * 1024 - Buffer.byteLength(webCall(app, 'browse', { text: '' }))
    const text = '字' + 'x'.repeat(budget - 3)
    expect(Buffer.byteLength(webCall(app, 'browse', { text }))).toBe(256 * 1024)
    expect(() => webCall(app, 'browse', { text: text + 'x' })).toThrow()
  })
})
