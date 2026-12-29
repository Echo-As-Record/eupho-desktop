// Standalone test main: no changes to the desktop's pinned application list.
import { app, BrowserWindow, protocol } from 'electron'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { TEST_INSTANCE } from '../../dist/contracts/desktop.js'
import { EarApi } from '../../dist/infrastructure/http/index.js'
import { Identity } from '../../dist/modules/identity/index.js'
import { WebAppView } from '../../dist/shell/main/web-view.js'

app.enableSandbox()
protocol.registerSchemesAsPrivileged([
  { scheme: 'eupho-app', privileges: { standard: true, secure: true } },
])
const { Response, ReadableStream } = globalThis
// probe.js captures background, text, root colorScheme and light media before ready().
// Its paint(blob) appends and decodes an image, then releases the URL in finally.
const zip = Buffer.from(
  'UEsDBBQAAAAIAAAAIQAYobx7WAAAAGQAAAAKAAAAaW5kZXguaHRtbCXLMQ6AIBAF0asgvWKnxcIpvACua8CAEvgW3l4T23kZ6raL8RRRATk5ygKvOPjaBFbf2PtZO0JEEreMk/KA55DlBJm/UuMaC1SrbPVgSr1WGY72XeYX9wJQSwMEFAAAAAgAAAAhAFFWXmU2AQAANwIAAAgAAABwcm9iZS5qc42QTU7DMBCF9z2Fd3WkxgdAKhvEAgkEosDesaepqWNH4wkhQr07Y6cpsGMVZ9573/yYGBIJk5LYihboJnb9QGB3NHmQNpqhg0Bqedx6yJ9qNbpg46j2DhO9HLjI8a+VEI02xxbjEOxVhipGPmHsAWl6034Aua5rGPpDrE30Eesf/7pShK6T1YYxBJ/0P0B2/okmk8eZw8WyK4UsedceGNtpMocHsE7LtewR9oDpTFvCxVkxt3ghbVanZeVeu0C8rU5TMKLxsRHb67K7Kad0nW7zNQKM4i6/ZXXRBvSsvD7fK4OgCR6bdzDE/zJzsu9y8SbaSem+h2BlQWaVcCqdxNxFJTTMY2qp6VG7c39lwUQ7txYCgQYMs8KFk9i7oL1fWHkehI94/DUPM3P29LN3OTr7tJ0Y+w1QSwECFAMUAAAACAAAACEAGKG8e1gAAABkAAAACgAAAAAAAAAAAAAApIEAAAAAaW5kZXguaHRtbFBLAQIUAxQAAAAIAAAAIQBRVl5lNgEAADcCAAAIAAAAAAAAAAAAAACkgYAAAABwcm9iZS5qc1BLBQYAAAAAAgACAG4AAADcAQAAAAA=',
  'base64',
)
const digest = 'fde16f198b0fda9b044f5aef0530b5ea3b7afa3d50a836ac448daa3abc905bde'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQTPEGAAFiAMkwh4g2AAAAAElFTkSuQmCC',
  'base64',
)
const item = {
  id: 'test.binary.main',
  role: 'app',
  name: 'T07',
  version: '0.1.0',
  enabled: true,
  icon: false,
  policy_revision: '1'.repeat(64),
  app_revision: 'a'.repeat(64),
  requested_permissions: ['records.read'],
  granted_permissions: ['records.read'],
  egress_scopes: [],
  granted_scopes: [],
  exports: { thumbnail: { permissions: ['records.read'], scope_ids: [] }, write: {}, view: {} },
  frontend: { default: { runtime: '1.0', size: zip.length, sha256: digest } },
}
const servers = [
  { origin: 'https://binary.invalid', instanceId: TEST_INSTANCE, protocol: 'dev0-3' },
  {
    origin: 'https://other.invalid',
    instanceId: '01941f29-7c00-7a31-8d92-34a6d38c1e72',
    protocol: 'dev0-3',
  },
]
const other = { ...item, id: 'test.other.main' }
const modules = [item, other]
const state = { calls: [], reading: false, cancelled: false, switched: false, writes: 0 }
let finish
let failLookup = false
function problem(type) {
  return Response.json(
    {
      status: 422,
      type: `https://example.com/problems/${type}`,
      detail: 'not-for-page',
      source: 'platform',
      execution: 'not_started',
      app_error: { code: 'item.locked', message: '合成条目已锁定', details: { position: 1 } },
    },
    { status: 422, headers: { 'content-type': 'application/problem+json' } },
  )
}
const user = { id: 1, username: 'test_user', display_name: 'Test', is_admin: false }
const common = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }
async function request({ origin, instanceId }, identity, url, init) {
  if (url === origin + '/info')
    return Response.json({
      mode: 'normal',
      instance_id: instanceId,
      server_version: 'test',
      api_versions: ['dev0-3'],
    })
  const prefix = origin + '/api/dev0-3'
  if (url === prefix + '/auth/login')
    return Response.json({
      user,
      access_token: `synthetic-session-${user.id}`,
      expires_at: '2099-01-01T00:00:00.000000Z',
    })
  if (url === prefix + '/users/me') return Response.json(user)
  if (url === prefix + '/modules') {
    if (failLookup) {
      failLookup = false
      return problem('validation-error')
    }
    return Response.json({ modules })
  }
  if (modules.some((m) => url === `${prefix}/modules/${m.id}/frontends/${m.app_revision}/default`))
    return new Response(zip, {
      headers: {
        ...common,
        'content-length': String(zip.length),
        'content-type': 'application/zip',
      },
    })
  if (url !== prefix + '/app-calls' || init.method !== 'POST') throw Error('Unexpected request')
  const call = JSON.parse(init.body)
  const mode = call.arguments.mode
  state.calls.push(mode)
  if (call.app_id !== item.id || call.app_revision !== item.app_revision)
    throw Error('Unexpected application')
  if (mode === 'rejected') return problem('app-error')
  if (call.method === 'write' && !call.response_type) {
    if (mode === 'validation') return problem('validation-error')
    if (mode === 'ambiguous') return problem('something-else')
    if (mode === 'stale') {
      item.policy_revision = '3'.repeat(64)
      return problem('app-error')
    }
    state.writes++
    if (mode === 'interrupted')
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(Error('synthetic read interrupted'))
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    if (mode === 'late-validation') failLookup = true
    return Response.json({ stage: 'queued' }, { status: 202 })
  }
  if (call.method === 'view' && !call.response_type) {
    if (mode === 'slow')
      await new Promise((resolve) => {
        finish = resolve
      })
    return Response.json({ mode })
  }
  if (call.method !== 'thumbnail' || call.response_type !== 'binary')
    throw Error('Unexpected envelope')
  const data =
    mode === 'empty' ? Buffer.alloc(0) : mode === 'limit' ? Buffer.alloc(10_000_000, 0xa5) : png
  const headers = {
    ...common,
    'content-length': String(data.length),
    'content-type': mode === 'limit' ? 'application/octet-stream' : 'image/png',
    'eupho-content-sha256': createHash('sha256').update(data).digest('hex'),
  }
  if (mode === 'stalled')
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(data.subarray(0, 1))
        },
        pull() {
          state.reading = true
        },
        cancel() {
          state.cancelled = true
        },
      }),
      { headers },
    )
  if (mode === 'switch')
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(data.subarray(0, 1))
        },
        async pull(controller) {
          identity.lock()
          user.id = 2
          user.username = 'second_user'
          await identity.login(user.username, 'synthetic-only')
          state.switched = identity.user?.id === 2
          controller.enqueue(data.subarray(1))
          controller.close()
        },
      }),
      { headers },
    )
  if (mode === 'changed') item.policy_revision = '2'.repeat(64)
  if (mode === 'revoked') item.granted_permissions = []
  if (mode === 'bad') headers['eupho-content-sha256'] = '0'.repeat(64)
  return new Response(data, { headers })
}

function bind(server) {
  const api = new EarApi((url, init) => request(server, identity, url, init), server)
  const identity = new Identity(api, '01941f29-7c00-7a31-8d92-34a6d38c1e71', server.instanceId)
  const host = new WebAppView(
    identity,
    api,
    (entry) => modules.some((m) => entry.id === m.id) && entry.frontend?.sha256 === digest,
  )
  return { server, identity, host }
}
void app.whenReady().then(async () => {
  let bound = bind(servers[0])
  const parent = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  globalThis.binaryProbe = {
    state,
    async open(secondApp = false, userId = 1, instance = 0) {
      if (bound.server !== servers[instance]) {
        bound.host.close()
        bound.identity.lock()
        bound = bind(servers[instance])
      }
      const { host, identity } = bound
      if (identity.user && identity.user.id !== userId) {
        host.close()
        identity.lock()
      }
      if (!identity.user) {
        user.id = userId
        user.username = userId === 1 ? 'test_user' : 'second_user'
        await identity.login(user.username, 'synthetic-only')
      }
      const entry = secondApp ? other : item
      const { webTicket } = await host.open(parent, entry.id, entry.app_revision)
      host.layout(webTicket, { x: 100, y: 60, width: 600, height: 480 })
      return { ...identity.account(), id: entry.id }
    },
    release: () => finish(),
    close: () => bound.host.close(),
  }
  await parent.loadURL('about:blank')
})
