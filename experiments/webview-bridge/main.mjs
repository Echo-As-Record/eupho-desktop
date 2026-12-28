import { app, BrowserWindow, MessageChannelMain, nativeTheme, protocol, session } from 'electron'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'
import { setInterval, clearInterval, setTimeout, clearTimeout } from 'node:timers'
import { setTimeout as delay } from 'node:timers/promises'

// Server #161, comment 8145964479. Only the synthetic host knows the input.
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQTPEGAAFiAMkwh4g2AAAAAElFTkSuQmCC',
    'base64',
  ),
)
const { Response, AbortController } = globalThis
const expected = 'd69816b759d930c3649c23f4afb813a57049f05cdc0687f06263b937539ad4ff'
const limit = 10 * 1024 * 1024
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(png), expected)
assert.ok(app.commandLine.hasSwitch('user-data-dir'), 'Run with an isolated --user-data-dir')
app.enableSandbox()
protocol.registerSchemesAsPrivileged([
  { scheme: 'probe', privileges: { standard: true, secure: true } },
])
const page = 'probe://app/index.html'
const files = new Map([
  [
    page,
    [
      'text/html',
      `<!doctype html><html><head><link rel="stylesheet" href="theme.css"><script src="bridge.js"></script></head><body><script src="page.js"></script></body></html>`,
    ],
  ],
  [
    'probe://app/theme.css',
    ['text/css', readFileSync(new URL('theme.css', import.meta.url), 'utf8')],
  ],
  ...['bridge.js', 'page.js'].map((name) => [
    `probe://app/${name}`,
    ['text/javascript', readFileSync(new URL(name, import.meta.url), 'utf8')],
  ]),
])

async function open(key) {
  const isolated = session.fromPartition(`probe-${key}`, { cache: false })
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  isolated.on('will-download', (event) => event.preventDefault())
  isolated.webRequest.onBeforeRequest(({ url }, reply) =>
    reply({ cancel: !files.has(url) && !url.startsWith('blob:probe://app/') }),
  )
  isolated.protocol.handle('probe', ({ url }) => {
    if (!files.has(url)) return new Response(null, { status: 404 })
    const [type, body] = files.get(url)
    return new Response(body, {
      headers: {
        'Content-Type': type,
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; base-uri 'none'; form-action 'none'",
      },
    })
  })
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: resolve('.cache/bridge/preload.js'),
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (event) => event.preventDefault())
  wc.on('preload-error', (_event, _file, error) => console.error(error))
  await win.loadURL(page)
  return win
}

async function run() {
  nativeTheme.themeSource = 'light'
  const win = await open('instance-a-user-a-app-a')
  const wc = win.webContents
  const largeHash = createHash('sha256')
  const chunk = Buffer.alloc(64 * 1024, 0x61)
  for (let i = 0; i < limit; i += chunk.length) largeHash.update(chunk)
  const expectedLarge = largeHash.digest('hex')
  const { port1: host, port2 } = new MessageChannelMain()
  let active = true,
    mode = 'normal',
    calls = 0,
    delivered = 0
  host.on('message', async ({ data }) => {
    const { id, method, args, responseType } = data
    const fail = (error) => host.postMessage({ id, error })
    if (!active) return fail('closed')
    if (method === 'ping' && !responseType && Object.keys(args).length === 0)
      return host.postMessage({ id, result: { ok: true } })
    if (
      method !== 'thumbnail' ||
      responseType !== 'blob' ||
      !['receipt-7', 'large'].includes(args?.id)
    )
      return fail('not_started')
    calls++
    const large = args.id === 'large'
    if (mode === 'absent') return fail('missing_blob')
    const empty = mode === 'empty'
    const size = mode === 'oversize' ? limit + 1 : empty ? 0 : large ? limit : png.length
    if (size > limit) return fail('too_large')
    const bytes = empty
      ? new Uint8Array()
      : large
        ? Buffer.alloc(limit, 0x61)
        : mode === 'truncated'
          ? png.subarray(1)
          : png.slice()
    const digest = empty ? sha(bytes) : large ? expectedLarge : expected
    if (mode === 'corrupt') bytes[0] ^= 1
    // The synthetic backend completes after the deadline or after host cancellation.
    if (mode === 'timeout' || mode === 'cancel' || mode === 'switch') {
      const controller = new AbortController()
      const response = delay(mode === 'timeout' ? 60 : 15, bytes, { signal: controller.signal })
      if (mode === 'cancel') controller.abort()
      if (mode === 'switch') active = false
      const result = await Promise.race([response.catch(() => null), delay(35, null)])
      if (!result) return fail(controller.signal.aborted ? 'cancelled' : 'unknown')
    }
    if (!active) return fail('closed')
    if (bytes.length !== size) return fail('truncated')
    if (sha(bytes) !== digest) return fail('bad_digest')
    delivered++
    host.postMessage({ id, bytes, type: large || empty ? 'application/octet-stream' : 'image/png' })
  })
  host.start()
  wc.postMessage('probe:attach', null, [port2])
  const js = (script) => wc.executeJavaScript(script)
  assert.equal(await js('probe.hidden'), true)
  assert.deepEqual(await js('probe.ping()'), { ok: true })
  assert.equal(await js('eupho.runtime.storage'), 'temporary')
  assert.equal(await js('probe.themeReady'), true)
  const image = await js('probe.receive()')
  assert.deepEqual(image, {
    size: 69,
    type: 'image/png',
    sha: expected,
    dimensions: [1, 1],
    revoked: true,
  })
  console.log(
    process.platform,
    process.arch,
    process.versions.electron,
    process.versions.chrome,
    image,
  )
  nativeTheme.themeSource = 'dark'
  await js(
    'probe.themes.length>1 || new Promise(done=>eupho.addEventListener("themechange",()=>done(true),{once:true}))',
  )
  assert.deepEqual(await js('probe.themes'), ['rgb(255, 255, 255)', 'rgb(27, 28, 32)'])
  assert.deepEqual(await js('probe.storage()'), [null, true])
  assert.deepEqual(await js('probe.storage()'), ['present', false])
  const memory = () =>
    app.getAppMetrics().reduce((total, item) => total + item.memory.workingSetSize, 0)
  const baseline = memory()
  let peak = baseline
  const sample = () => {
    peak = Math.max(peak, memory())
  }
  const monitor = setInterval(sample, 5)
  const large = await js('probe.receive(true)')
  sample()
  clearInterval(monitor)
  assert.deepEqual(large, {
    size: limit,
    type: 'application/octet-stream',
    sha: expectedLarge,
  })
  console.log('10 MiB: aggregate working set KiB', { baseline, peak, delta: peak - baseline })
  assert.equal(await js('probe.upload().catch(e=>e.message)'), 'unsupported_body')
  assert.equal(calls, 2)
  mode = 'empty'
  assert.deepEqual(await js('probe.receive(true)'), {
    size: 0,
    type: 'application/octet-stream',
    sha: sha(new Uint8Array()),
  })
  for (const [fault, reason] of [
    ['absent', 'missing_blob'],
    ['truncated', 'truncated'],
    ['oversize', 'too_large'],
    ['corrupt', 'bad_digest'],
    ['cancel', 'cancelled'],
    ['timeout', 'unknown'],
    ['switch', 'closed'],
    ['normal', 'closed'],
  ]) {
    mode = fault
    assert.equal(await js('probe.receive().catch(e=>e.message)'), reason)
  }
  await delay(80)
  assert.equal(delivered, 3)
  assert.equal(calls, 10)
  host.close()
  win.destroy()
  for (const key of [
    'instance-b-user-a-app-a',
    'instance-a-user-b-app-a',
    'instance-a-user-a-app-b',
  ]) {
    const other = await open(key)
    assert.deepEqual(await other.webContents.executeJavaScript('probe.storage()'), [null, true])
    other.destroy()
  }
  console.log(
    'PASS: theme, ephemeral partition isolation, body rejection, truncation, size cap, timeout and revocation',
  )
}
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => {
  console.error('probe timed out')
  app.exit(1)
}, 20000)
app
  .whenReady()
  .then(run)
  .then(() => {
    clearTimeout(deadline)
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
