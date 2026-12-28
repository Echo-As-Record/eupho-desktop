import { expect, it, vi } from 'vitest'
import { TEST_INSTANCE, TEST_ORIGIN, type Info } from '../../src/contracts/desktop'
import { EarApi } from '../../src/infrastructure/http'
import { Identity } from '../../src/modules/identity'
import { ProcessorHost } from '../../src/modules/processors'

const token = 'synthetic-session'
const processor = {
  role: 'processor',
  id: 'demo.notes.main',
  name: '合成样例',
  version: '1.0.0',
  inputs: [{ type: 'text_note', formats: ['plain', 'markdown'] }, { type: 'audio' }],
  granted_inputs: [],
  input_confirmation_required: true,
  outputs: [{ type: 'count', evidence: 'computed' }],
  policy_revision: 'a'.repeat(64),
}

it('无法核对的声明不能授权，不影响其他模块或按本人修订撤销；回执不能更换范围', async () => {
  const bad = {
    ...processor,
    id: 'demo.bad.main',
    inputs: [{ type: 'audio', formats: ['foo'], unformatted: true }],
  }
  const grant = {
    role: 'processor',
    id: bad.id,
    granted_inputs: [{ type: 'audio', future: true }],
    policy_revision: 'b'.repeat(64),
  }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ modules: [bad, processor, { role: 'app', id: 'demo.other.main' }] }),
    )
    .mockResolvedValueOnce(Response.json({ grants: [grant] }))
    .mockResolvedValueOnce(Response.json({ modules: [processor, processor] }))
  const api = new EarApi(request)
  const [unsupported, item] = await api.processors(token)
  expect(unsupported).toEqual({ id: bad.id, invalid: true })
  if (!item || 'invalid' in item) throw new Error('有效声明被拒绝')
  expect(item.inputs).toEqual([
    'text_note · 格式：markdown、plain · 不限媒体类型（含未知）',
    '音频（audio） · 不限格式 · 不限媒体类型（含未知）',
  ])
  expect(await api.processorGrants(token)).toEqual([
    { id: bad.id, revision: grant.policy_revision, inputs: null },
  ])
  await expect(api.processors(token)).rejects.toMatchObject({ code: 'integrity' })
  const saved = {
    ...processor,
    granted_inputs: processor.inputs,
    input_confirmation_required: false,
  }
  request
    .mockResolvedValueOnce(Response.json({ ...saved, inputs: [...processor.inputs].reverse() }))
    .mockResolvedValueOnce(Response.json({ ...saved, inputs: [{ type: 'text_note' }] }))
  await api.approveProcessor(token, item)
  await expect(api.approveProcessor(token, item)).rejects.toMatchObject({ code: 'integrity' })
})

async function login() {
  const user = { id: 2, username: 'test_user', display_name: 'Test', is_admin: false }
  const identity = new Identity(
    {
      info: async (): Promise<Info> => ({
        instance_id: TEST_INSTANCE,
        mode: 'normal',
        server_version: 'test',
        api_versions: ['dev0-2'],
      }),
      login: async () => ({ user, access_token: token, expires_at: '2099-01-01T00:00:00Z' }),
      me: async () => user,
      logout: async () => {},
    },
    '01941f29-7c00-7a31-8d92-34a6d38c1e72',
  )
  await identity.login(user.username, 'test-only')
  return identity
}

it('过期的在线修订不能弹窗；确认时退出登录不能写入', async () => {
  const identity = await login()
  const api = new EarApi(async () => Response.json({ modules: [processor] }))
  const approve = vi.spyOn(api, 'approveProcessor')
  const confirm = vi.fn(async () => {
    identity.lock()
    return true
  })
  const host = new ProcessorHost(identity, api, confirm)
  await expect(host.change(processor.id, 'b'.repeat(64), 'approve')).rejects.toThrow('已变化')
  expect(confirm).not.toHaveBeenCalled()
  await expect(host.change(processor.id, processor.policy_revision, 'approve')).rejects.toThrow(
    '会话已变化',
  )
  expect(confirm).toHaveBeenCalledOnce()
  expect(approve).not.toHaveBeenCalled()
})

it('未授权也能读写处理器设置；只用设置修订，核对在线版本且不触发授权', async () => {
  const { id, version } = processor
  const online = { ...processor, has_settings: true }
  const current = {
    id,
    settings_revision: 'b'.repeat(64),
    settings_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        threshold: { type: 'number', title: '阈值', minimum: 0, maximum: 1, default: 0.5 },
      },
    },
    settings: { threshold: 0.5 },
  }
  const change = { base_settings_revision: current.settings_revision, settings: { threshold: 0.4 } }
  const saved = { ...current, settings_revision: 'c'.repeat(64), settings: change.settings }
  const catalog = `${TEST_ORIGIN}/api/dev0-2/modules`
  const url = `${TEST_ORIGIN}/api/dev0-2/users/me/module-settings/${id}`
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ modules: [online] }))
    .mockResolvedValueOnce(Response.json(current))
    .mockResolvedValueOnce(
      Response.json({ modules: [{ ...online, policy_revision: 'd'.repeat(64) }] }),
    )
    .mockResolvedValueOnce(Response.json(current))
    .mockResolvedValueOnce(Response.json(saved))
  const confirm = vi.fn()
  const host = new ProcessorHost(await login(), new EarApi(request), confirm)
  expect(await host.settings(id, version)).toEqual(current)
  expect(await host.saveSettings(id, version, change)).toEqual(saved)
  expect(request.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
    [catalog, 'GET'],
    [url, 'GET'],
    [catalog, 'GET'],
    [url, 'GET'],
    [url, 'PUT'],
  ])
  expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toStrictEqual(change)
  expect(confirm).not.toHaveBeenCalled()
})

it('拒绝越界、角色不符、离线、设置声明撤下、版本变化和过期表单，不重放超时写入', async () => {
  const { id, version } = processor
  const online = { ...processor, has_settings: true }
  const change = { base_settings_revision: 'b'.repeat(64), settings: { split: true } }
  const request = vi.fn<typeof fetch>()
  const host = new ProcessorHost(await login(), new EarApi(request), vi.fn())
  await expect(host.settings('../other', version)).rejects.toMatchObject({ code: 'invalid-input' })
  expect(request).not.toHaveBeenCalled()
  for (const modules of [
    [],
    [{ ...online, role: 'app' }],
    [processor],
    [{ ...online, version: '2.0.0' }],
    [{ ...online, has_settings: 'true' }],
  ]) {
    request.mockResolvedValueOnce(Response.json({ modules }))
    await expect(host.saveSettings(id, version, change)).rejects.toMatchObject({
      code: 'app-changed',
    })
    expect(request).toHaveBeenCalledOnce()
    request.mockClear()
  }
  const fresh = {
    id,
    settings_revision: change.base_settings_revision,
    settings_schema: {
      type: 'object',
      additionalProperties: false,
      properties: { split: { type: 'boolean', title: '分段', default: false } },
    },
    settings: { split: false },
  }
  for (const [input, code] of [
    [{ ...change, base_settings_revision: processor.policy_revision }, 'conflict'],
    [{ ...change, confirm_inputs: true }, 'invalid-input'],
    [undefined, 'invalid-input'],
    [change, 'timeout'],
  ] as const) {
    request
      .mockResolvedValueOnce(Response.json({ modules: [online] }))
      .mockResolvedValueOnce(Response.json(fresh))
    if (code === 'timeout')
      request.mockRejectedValueOnce(new TypeError('synthetic', { cause: { code: 'ETIMEDOUT' } }))
    await expect(host.saveSettings(id, version, input)).rejects.toMatchObject({ code })
    expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(
      code === 'timeout' ? ['GET', 'GET', 'PUT'] : ['GET', 'GET'],
    )
    request.mockClear()
  }
})
