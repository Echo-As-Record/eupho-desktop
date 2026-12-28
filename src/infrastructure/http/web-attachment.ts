import { createHash } from 'node:crypto'
import { ApiError } from './errors'

const mediaType = /^[a-z0-9][a-z0-9.+_-]{0,63}\/[a-z0-9][a-z0-9.+_-]{0,127}$/

function invalid(): never {
  throw new ApiError('应用附件不完整或校验失败。', false, 'integrity')
}

// The ZIP digest is pinned in the directory and verified by unpackFrontend.
// A business attachment instead carries its own size and digest in HTTP headers.
export async function readWebAttachment(
  response: Response,
  signal: AbortSignal,
  zip?: { size: number },
) {
  const { headers, body } = response
  if (!body) invalid()
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const cache = headers
      .get('cache-control')
      ?.toLowerCase()
      .split(',')
      .map((v) => v.trim())
    const type = headers.get('content-type')?.toLowerCase()
    const length = headers.get('content-length')
    const size = Number(length)
    const digest = headers.get('eupho-content-sha256')
    if (
      response.status !== 200 ||
      !type ||
      !mediaType.test(type) ||
      type === 'application/problem+json' ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      length !== String(size) ||
      headers.has('content-range') ||
      (headers.has('content-encoding') &&
        headers.get('content-encoding')?.toLowerCase() !== 'identity') ||
      headers.get('x-content-type-options')?.toLowerCase() !== 'nosniff' ||
      !cache?.includes('private') ||
      !cache.includes('no-store')
    )
      invalid()
    if (zip) {
      if (type !== 'application/zip' || size !== zip.size || size > 32 * 1024 * 1024) invalid()
    } else if (size > 10_000_000 || !digest || !/^[0-9a-f]{64}$/.test(digest)) invalid()

    const bytes = new Uint8Array(size)
    let offset = 0
    for (;;) {
      const part = await reader.read()
      signal.throwIfAborted()
      if (part.done) break
      if (offset + part.value.length > size) invalid()
      bytes.set(part.value, offset)
      offset += part.value.length
    }
    if (offset !== size || (!zip && createHash('sha256').update(bytes).digest('hex') !== digest))
      invalid()
    return { type, size, buffer: bytes.buffer }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}
