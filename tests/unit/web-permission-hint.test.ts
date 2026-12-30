import { expect, it, vi } from 'vitest'
import { TEST_INSTANCE, TEST_ORIGIN } from '../../src/contracts/desktop'
import { ApiError, EarApi } from '../../src/infrastructure/http'
import { webCatalog } from '../../src/infrastructure/http/web-apps'

const scopes = ['a', 'b', 'other'].map((id) => ({
  id,
  target: `${id}.invalid`,
  purpose: '合成测试',
  categories: ['text'],
}))
const permissions = ['records.update', 'data.egress']
const app = webCatalog({
  modules: [
    {
      id: 'example.writer.main',
      role: 'app',
      enabled: true,
      name: '合成应用',
      version: '1.0.0',
      icon: false,
      app_revision: 'a'.repeat(64),
      policy_revision: 'b'.repeat(64),
      frontend: { default: { runtime: '1.0', size: 300, sha256: 'c'.repeat(64) } },
      requested_permissions: [...permissions, 'records.read'],
      granted_permissions: permissions,
      egress_scopes: scopes,
      granted_scopes: scopes,
      exports: {
        publish: { permissions, scope_ids: ['a', 'b'] },
        browse: { permissions: ['records.read'] },
      },
    },
  ],
})[0]!
const missing = {
  method: 'publish',
  policy_revision: 'd'.repeat(64),
  missing_permissions: ['records.update'],
  missing_scope_ids: ['b'],
}
const hint = { app_id: app.id, app_revision: app.app_revision, ...missing }
const denied = {
  status: 403,
  type: 'https://example.com/problems/permission-denied',
  title: '不转发错误文案',
  permission_request: hint,
}
const init = { status: 403, headers: { 'content-type': 'application/problem+json; charset=utf-8' } }

async function reject(response: Response, binary = false) {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response)
  const api = new EarApi(request, {
    protocol: 'dev0-3',
    origin: TEST_ORIGIN,
    instanceId: TEST_INSTANCE,
  })
  const result = await api
    .webInvoke('synthetic', app, 'publish', {}, new AbortController().signal, binary)
    .catch((error: unknown) => error)
  expect(request).toHaveBeenCalledOnce()
  expect(result).toBeInstanceOf(ApiError)
  const failure = result as ApiError
  expect(failure.status).toBe(response.status)
  expect(failure.message).not.toContain(denied.title)
  expect(failure.permission).toBeUndefined()
  return failure.webPermission
}

it.each([false, true])(
  '授权在途变化：仅投影原方法声明内的 403 提示供复核，不重放（binary=%s）',
  async (binary) => {
    expect(await reject(Response.json(denied, init), binary)).toStrictEqual(missing)
    const onlyScope = { ...hint, missing_permissions: [] }
    expect(
      await reject(Response.json({ ...denied, permission_request: onlyScope }, init), binary),
    ).toStrictEqual({ ...missing, missing_permissions: [] })
  },
)

it('其他应用、其他方法、越界或重复缺项及旧版扩展仍只是拒绝', async () => {
  for (const patch of [
    { app_id: 'example.other.main' },
    { app_revision: 'f'.repeat(64) },
    { method: 'browse' },
    { policy_revision: 'bad' },
    { service: 'example.writer' },
    { name: '不可信' },
    { missing_permissions: ['records.read'] },
    { missing_scope_ids: ['other'] },
    { missing_permissions: ['records.update', 'records.update'] },
    { missing_scope_ids: ['a', 'a'] },
    { missing_permissions: [], missing_scope_ids: [] },
    { missing_permissions: undefined },
    { missing_scope_ids: null },
    { missing_scope_ids: [1] },
  ]) {
    const response = Response.json({ ...denied, permission_request: { ...hint, ...patch } }, init)
    expect(await reject(response)).toBeUndefined()
  }
})

it('提示必须是 Core 的 403 问题文档，正文、类型、状态和 JSON 键均须一致', async () => {
  for (const response of [
    Response.json(denied, { status: 403 }),
    Response.json(denied, { ...init, status: 409 }),
    Response.json({ ...denied, status: 400 }, init),
    Response.json({ ...denied, type: 'https://other.invalid/problems/permission-denied' }, init),
    Response.json({ ...denied, permission_request: undefined }, init),
    new Response(JSON.stringify(denied).replace('"method":', '"method":"browse","method":'), init),
  ])
    expect(await reject(response)).toBeUndefined()
})
