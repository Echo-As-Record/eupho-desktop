import { expect, it, vi } from 'vitest'
import { TEST_INSTANCE, type Info } from '../../src/contracts/desktop'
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

it('过期的在线修订不能弹窗；确认时退出登录不能写入', async () => {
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
