import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { TEST_INSTANCE } from '../../src/contracts/desktop'
import { EarApi } from '../../src/infrastructure/http'
import { webCall, webCatalog } from '../../src/infrastructure/http/web-apps'

const app = webCatalog({
  modules: [
    {
      id: 'test.binary.main',
      role: 'app',
      name: 'T07',
      version: '0.1.0',
      enabled: true,
      icon: false,
      policy_revision: '1'.repeat(64),
      app_revision: 'a'.repeat(64),
      requested_permissions: [],
      granted_permissions: [],
      egress_scopes: [],
      granted_scopes: [],
      exports: { thumbnail: {} },
      frontend: { default: { runtime: '1.0', size: 332, sha256: 'b'.repeat(64) } },
    },
  ],
})[0]!
const origin = 'https://binary.invalid'
function fixture() {
  const request = vi.fn<typeof fetch>()
  const api = new EarApi(request, { origin, instanceId: TEST_INSTANCE, protocol: 'dev0-3' })
  const controller = new AbortController()
  const invoke = (args: unknown = {}, binary = true) =>
    api.webInvoke('synthetic', app, 'thumbnail', args, controller.signal, binary)
  return { api, request, invoke, controller }
}
const bytes = Uint8Array.of(0, 255, 7)
function headers(data: Uint8Array = bytes) {
  return {
    'content-type': 'application/octet-stream',
    'content-length': String(data.length),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    'eupho-content-sha256': createHash('sha256').update(data).digest('hex'),
  }
}

it.each([0, 3, 10_000_000])('二进制完整交付 %i 字节，保留空结果及精确上限', async (size) => {
  const { request, invoke } = fixture()
  const data = new Uint8Array(size)
  if (size) data[size - 1] = 255
  request.mockResolvedValueOnce(new Response(data, { headers: headers(data) }))
  const { attachment } = await invoke({ response_type: 'nested' })
  expect(attachment?.size).toBe(size)
  expect(attachment?.type).toBe('application/octet-stream')
  expect(Buffer.from(attachment!.buffer).equals(data)).toBe(true)
  const [url, init] = request.mock.calls[0]!
  expect(url).toBe(origin + '/api/dev0-3/app-calls')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({
    app_id: app.id,
    app_revision: app.app_revision,
    method: 'thumbnail',
    arguments: { response_type: 'nested' },
    response_type: 'binary',
  })
})

it('JSON 结果不变，响应类型占用完整信封预算，超量零调用', async () => {
  const { request, invoke } = fixture()
  const args = {
    text: 'x'.repeat(256 * 1024 - Buffer.byteLength(webCall(app, 'thumbnail', { text: '' }))),
  }
  await expect(invoke(args)).rejects.toMatchObject({ code: 'invalid-input' })
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(Response.json({ size: 0 }))
  await expect(invoke(args, false)).resolves.toEqual({ value: { size: 0 } })
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).not.toHaveProperty('response_type')
})

const rejection = { code: 'item.not-found', message: '合成条目不存在', details: { index: 1 } }
function problem(app_error: unknown, extra: Record<string, unknown> = {}) {
  return Response.json(
    { status: 422, type: 'https://example.com/problems/app-error', app_error, ...extra },
    { status: 422, headers: { 'content-type': 'application/problem+json; charset=utf-8' } },
  )
}

it.each([true, false])('业务拒绝只交付公开字段，与预期的二进制模式 %s 无关', async (binary) => {
  const { request, invoke } = fixture()
  request.mockResolvedValueOnce(
    problem(rejection, {
      source: 'platform',
      execution: 'not_started',
      detail: 'omit',
      permission_request: {},
    }),
  )
  await expect(invoke({}, binary)).resolves.toStrictEqual({ appError: rejection })
  expect(request).toHaveBeenCalledOnce()
})

it('dev0-3 受理回执仍是业务对象，不推断已完成或套用旧任务格式', async () => {
  const { request, invoke } = fixture()
  const receipt = { stage: 'queued', code: 'business', source: 'app', app_error: rejection }
  request.mockResolvedValueOnce(Response.json(receipt, { status: 202 }))
  await expect(invoke({}, false)).resolves.toEqual({ value: receipt })
})

it('受控拒绝接受边界长度与 JSON 标量，不截断或转换 details', async () => {
  const { request, invoke } = fixture()
  for (const details of [false, null, 0, '', ['a'], { execution: 'unknown' }]) {
    const error = { code: 'z'.repeat(128), message: '🌙'.repeat(1024), details }
    request.mockResolvedValueOnce(problem(error))
    await expect(invoke({}, false)).resolves.toEqual({ appError: error })
  }
})

it('错误 HTTP 状态、伪类型或歧义 JSON 不能成为应用来源', async () => {
  const { request, invoke } = fixture()
  const body = { status: 422, type: 'https://example.com/problems/app-error', app_error: rejection }
  for (const response of [
    problem(rejection, { status: 400 }),
    problem(rejection, { type: 'https://other.invalid/problems/app-error' }),
    problem(rejection, { type: 'https://example.com/problems/validation-error' }),
    Response.json(body, { status: 422 }),
    Response.json(
      { ...body, status: 503 },
      { status: 503, headers: { 'content-type': 'application/problem+json' } },
    ),
    new Response(JSON.stringify(body).replace('"code":', '"code":"duplicate","code":'), {
      status: 422,
      headers: { 'content-type': 'application/problem+json' },
    }),
    ...[
      null,
      [],
      {},
      { ...rejection, code: '' },
      { ...rejection, code: 'bad code' },
      { ...rejection, code: 'x'.repeat(129) },
      { ...rejection, message: '' },
      { ...rejection, message: '字'.repeat(1025) },
      { ...rejection, permission_request: {} },
      { ...rejection, execution: 'not_started' },
    ].map((value) => problem(value)),
  ]) {
    request.mockResolvedValueOnce(response)
    await expect(invoke({}, false)).rejects.toMatchObject({ status: response.status })
  }
})

it.each([
  ['content-length', '3, 3'],
  ['content-length', '-1'],
  ['content-length', '10000001'],
  ['content-length', '3e0'],
  ['content-range', 'bytes 0-2/3'],
  ['content-encoding', 'gzip'],
  ['content-type', 'image/png; charset=utf-8'],
  ['content-type', 'application/problem+json'],
  ['content-type', 'image/' + 'a'.repeat(129)],
  ['eupho-content-sha256', '0'.repeat(63)],
  ['eupho-content-sha256', headers()['eupho-content-sha256'].toUpperCase()],
  ['cache-control', 'private'],
  ['cache-control', 'no-store'],
  ['x-content-type-options', 'off'],
])('不可信响应头 %s = %s 拒收并取消流', async (key, value) => {
  const { request, invoke } = fixture()
  const cancel = vi.fn()
  request.mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel }), { headers: { ...headers(), [key]: value } }),
  )
  await expect(invoke()).rejects.toMatchObject({ code: 'integrity' })
  expect(cancel).toHaveBeenCalledOnce()
})

it.each(Object.keys(headers()))('缺少 %s 拒绝交付', async (key) => {
  const { request, invoke } = fixture()
  const fields = new Headers(headers())
  fields.delete(key)
  request.mockResolvedValueOnce(new Response(bytes, { headers: fields }))
  await expect(invoke()).rejects.toMatchObject({ code: 'integrity' })
})

it('拒绝空响应、截断、超额、局部内容、非 200 和错误 JSON，不重放', async () => {
  const { request, invoke } = fixture()
  const responses = [
    new Response(null, { headers: headers(new Uint8Array()) }),
    new Response(bytes, { headers: { ...headers(), 'eupho-content-sha256': '0'.repeat(64) } }),
    new Response(bytes.slice(1), { headers: headers() }),
    new Response(new Uint8Array(4), { headers: headers() }),
    ...[202, 206].map((status) => new Response(bytes, { headers: headers(), status })),
    Response.json(
      { status: 422 },
      { status: 422, headers: { 'content-type': 'application/problem+json' } },
    ),
    Response.json({}),
  ]
  for (const response of responses) {
    request.mockResolvedValueOnce(response)
    await expect(invoke()).rejects.toThrow()
  }
  expect(request).toHaveBeenCalledTimes(responses.length)
})

it.each([
  ['timeout', false],
  ['paused', false],
  ['timeout', true],
  ['paused', true],
] as const)('等待 EOF 时 %s：不交付未结束的响应（前端包 %s）', async (code, zip) => {
  const { api, request, invoke, controller } = fixture()
  const deadline = new AbortController()
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  try {
    const cancel = vi.fn()
    let started!: () => void
    const reading = new Promise<void>((resolve) => {
      started = resolve
    })
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(bytes)
      },
      pull() {
        started()
      },
      cancel,
    })
    const fields = new Headers(headers())
    if (zip) fields.set('content-type', 'application/zip')
    request.mockResolvedValueOnce(new Response(stream, { headers: fields }))
    const result = zip
      ? api.frontend(
          'synthetic',
          { ...app, frontend: { ...app.frontend!, size: bytes.length } },
          controller.signal,
        )
      : invoke()
    await reading
    expect(timer).toHaveBeenCalledWith(zip ? 60_000 : 30_000)
    if (code === 'timeout') deadline.abort()
    else controller.abort()
    await expect(result).rejects.toMatchObject({ code })
    expect(request).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledOnce()
  } finally {
    timer.mockRestore()
  }
})
