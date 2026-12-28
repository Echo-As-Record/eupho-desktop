import { describe, expect, it, vi } from 'vitest'
import { TEST_INSTANCE, TEST_ORIGIN } from '../../src/contracts/desktop'
import type { PersonalSettings, SettingsChange } from '../../src/contracts/module-settings'
import { ApiError, EarApi } from '../../src/infrastructure/http'

const auth = 'synthetic-test-token'
const moduleId = 'example.samples.record_count'
const url = `${TEST_ORIGIN}/api/dev0-2/users/me/module-settings/${moduleId}`
const before: PersonalSettings = {
  id: moduleId,
  settings_schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      by_type: { type: 'boolean', title: '按类型显示', default: false },
      label: { type: 'string', title: '名称', default: '合成' },
    },
  },
  settings: { by_type: false, label: '合成' },
  settings_revision: 'a'.repeat(64),
}
const change: SettingsChange = {
  base_settings_revision: before.settings_revision,
  settings: { by_type: true, label: '合成数据 #1' },
}
const after: PersonalSettings = {
  ...before,
  settings: { label: '合成数据 #1', by_type: true },
  settings_revision: 'b'.repeat(64),
}
const wrongSchema = {
  ...before.settings_schema,
  properties: {
    ...before.settings_schema.properties,
    by_type: { ...before.settings_schema.properties.by_type!, title: '已变化' },
  },
}
const rawJSON = (data: string) =>
  new Response(data, { headers: { 'content-type': 'application/json' } })
function problem(status: number, type: string, extra: Record<string, unknown> = {}) {
  return Response.json(
    {
      status,
      type: `https://example.com/problems/${type}`,
      title: 'private',
      detail: 'private',
      ...extra,
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  )
}

describe('模块个人设置 HTTP', () => {
  it('专用路径读取并发送完整替换，不附带应用或授权上下文，值不进入 URL', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(before))
      .mockResolvedValueOnce(Response.json(after))
    const api = new EarApi(request)
    const current = await api.appSettings(auth, moduleId)
    expect(current).toEqual(before)
    expect(await api.saveAppSettings(auth, current, change)).toEqual(after)
    expect(current).toEqual(before)
    expect(request.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      [url, 'GET'],
      [url, 'PUT'],
    ])
    for (const [, init] of request.mock.calls) {
      expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' })
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer ' + auth)
      if (init?.method === 'GET') {
        expect(headers.has('content-type')).toBe(false)
        expect(init.body).toBeUndefined()
      } else {
        expect(headers.get('content-type')).toBe('application/json')
        expect(JSON.parse(String(init?.body))).toStrictEqual(change)
      }
    }
  })

  it('拒绝旧协议、空凭据及越界模块 ID，不发包', async () => {
    const request = vi.fn<typeof fetch>(),
      api = new EarApi(request)
    const legacy = new EarApi(request, {
      origin: TEST_ORIGIN,
      instanceId: TEST_INSTANCE,
      protocol: 'dev0-1',
    })
    await expect(legacy.appSettings(auth, moduleId)).rejects.toMatchObject({
      code: 'app-unavailable',
    })
    await expect(legacy.saveAppSettings(auth, before, change)).rejects.toMatchObject({
      code: 'app-unavailable',
    })
    await expect(api.appSettings('', moduleId)).rejects.toMatchObject({ code: 'session' })
    await expect(api.saveAppSettings('', before, change)).rejects.toMatchObject({ code: 'session' })
    for (const id of [
      '../users/me',
      moduleId + '?settings=private',
      'example.other/main',
      'https://other.invalid',
    ]) {
      await expect(api.appSettings(auth, id)).rejects.toBeInstanceOf(ApiError)
      await expect(api.saveAppSettings(auth, { ...before, id }, change)).rejects.toBeInstanceOf(
        ApiError,
      )
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('修订不匹配、缺项、额外项、类型错误或夹带授权均不得发送', async () => {
    const request = vi.fn<typeof fetch>(),
      api = new EarApi(request)
    for (const input of [
      { ...change, base_settings_revision: 'c'.repeat(64) },
      { ...change, settings: { by_type: true } },
      { ...change, settings: { ...change.settings, token: 'private' } },
      { ...change, settings: { ...change.settings, by_type: 'true' } },
      { ...change, base_policy_revision: before.settings_revision },
    ])
      await expect(api.saveAppSettings(auth, before, input)).rejects.toMatchObject({
        code: 'invalid-input',
        message: expect.not.stringContaining('private'),
      })
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    { id: 'example.samples.daylist' },
    { settings_revision: 'invalid' },
    { settings_schema: {} },
    { settings: { by_type: 'true', label: 'private' } },
  ])('读取时不接受身份、声明或设置无效的响应 #%#', async (delta) => {
    const api = new EarApi(async () => Response.json({ ...before, ...delta }))
    await expect(api.appSettings(auth, moduleId)).rejects.toMatchObject({
      code: 'integrity',
      message: expect.not.stringContaining('private'),
    })
  })

  it.each([
    { id: 'example.samples.daylist' },
    { settings_revision: before.settings_revision },
    { settings_revision: 'invalid' },
    { settings_schema: wrongSchema },
    { settings: before.settings },
    { settings: { ...change.settings, by_type: 'private' } },
  ])('保存响应必须匹配原模块、声明、提交值及新修订 #%#', async (delta) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...after, ...delta }))
    await expect(new EarApi(request).saveAppSettings(auth, before, change)).rejects.toMatchObject({
      code: 'app-unknown',
      retryableUpload: false,
      message: expect.not.stringContaining('private'),
    })
    expect(request).toHaveBeenCalledOnce()
  })

  it('重键、断流、错误 MIME 和非 200 成功码不能确认写入，不重试 PUT', async () => {
    const duplicate = JSON.stringify(after).replace(
      '"by_type":true',
      '"by_type":false,"by_\\u0074ype":true',
    )
    expect(JSON.parse(duplicate)).toEqual(after)
    const read = new EarApi(async () => rawJSON(duplicate))
    await expect(read.appSettings(auth, moduleId)).rejects.toBeInstanceOf(ApiError)
    for (const response of [
      rawJSON(duplicate),
      rawJSON('{'),
      Response.json(after, { status: 201 }),
      Response.json(after, { status: 202 }),
      new Response(null, { status: 204 }),
      new Response(JSON.stringify(after), { headers: { 'content-type': 'text/html' } }),
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(Error('private'))
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    ]) {
      const request = vi.fn<typeof fetch>().mockResolvedValue(response)
      await expect(new EarApi(request).saveAppSettings(auth, before, change)).rejects.toMatchObject(
        {
          code: 'app-unknown',
          retryableUpload: false,
          message: expect.not.stringContaining('private'),
        },
      )
      expect(request).toHaveBeenCalledOnce()
    }
  })

  it.each([
    [401, 'unauthorized', 'session'],
    [403, 'permission-denied', 'denied'],
    [409, 'settings-conflict', 'conflict'],
    [404, 'not-found', 'app-changed'],
    [503, 'service-unavailable', 'app-unavailable'],
    [422, 'validation-error', 'invalid-input'],
    [400, 'invalid-json', 'invalid-input'],
  ] as const)('独立处理 HTTP %s %s，不弹应用授权或尝试自动覆盖', async (status, type, code) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(problem(status, type, { permission_request: { app_id: moduleId } }))
    const error = await new EarApi(request)
      .saveAppSettings(auth, before, change)
      .catch((e: ApiError) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status,
      problem: type,
      code,
      retryableUpload: false,
      unauthorized: status === 401,
      message: expect.not.stringContaining('private'),
    })
    expect((error as ApiError).permission).toBeUndefined()
    expect(request).toHaveBeenCalledOnce()
  })

  it('伪造问题 URI 或状态不作为真实设置修订冲突，拒绝重定向及超时重试', async () => {
    for (const response of [
      problem(409, 'settings-conflict', { status: 404 }),
      problem(409, 'settings-conflict', {
        type: 'https://other.invalid/problems/settings-conflict',
      }),
      Response.redirect('https://else.invalid'),
    ]) {
      const request = vi.fn<typeof fetch>().mockResolvedValue(response)
      const error = await new EarApi(request)
        .saveAppSettings(auth, before, change)
        .catch((e: ApiError) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).problem).toBeUndefined()
      expect(request).toHaveBeenCalledOnce()
    }
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError('private', { cause: { code: 'ETIMEDOUT' } }))
    await expect(new EarApi(request).saveAppSettings(auth, before, change)).rejects.toMatchObject({
      code: 'timeout',
      retryableUpload: false,
      message: expect.not.stringContaining('private'),
    })
    expect(request).toHaveBeenCalledOnce()
  })
})
