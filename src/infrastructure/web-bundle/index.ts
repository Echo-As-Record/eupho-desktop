import { createHash } from 'node:crypto'
import { crc32, createInflateRaw } from 'node:zlib'

const MiB = 1024 * 1024
const maxFile = 32 * MiB
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i

function check(valid: boolean) {
  if (!valid) throw new Error('应用前端包校验失败。')
}

function limit(valid: boolean) {
  if (!valid) throw new Error('应用前端包超出资源限制。')
}

function resourceKey(path: string, directory: boolean) {
  check(!/[\\:*?"<>|\p{Cc}]/u.test(path))
  const key = directory ? path.slice(0, -1) : path
  for (const part of key.split('/')) {
    check(!!part && !/[ .]$/.test(part) && !device.test(part.split('.', 1)[0]!.trimEnd()))
  }
  // Retain the original spelling for URLs; reject ambiguous names before loading any file.
  return key.normalize('NFC').toLowerCase().toUpperCase().normalize('NFC')
}

type Entry = {
  path: string
  directory: boolean
  offset: number
  data: Buffer
  method: number
  size: number
  crc: number
  end: number
}

// ZIP32 only. The central directory and the local records must describe the same bytes.
function entries(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06'))
  check(end >= 0 && end + 22 <= zip.length)
  const count = zip.readUInt16LE(end + 10)
  const length = zip.readUInt32LE(end + 12)
  const start = zip.readUInt32LE(end + 16)
  check(zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 8) === count)
  limit(count <= 4096 && length <= 4 * MiB)
  check(count > 0 && start + length === end)
  check(end + 22 + zip.readUInt16LE(end + 20) === zip.length)

  const result: Entry[] = []
  const directories = new Map<string, boolean>()
  let cursor = start
  let total = 0
  for (let i = 0; i < count; i++) {
    check(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50)
    const header = zip.subarray(cursor, cursor + 46)
    const flags = header.readUInt16LE(8)
    const method = header.readUInt16LE(10)
    const crc = header.readUInt32LE(16)
    const packed = header.readUInt32LE(20)
    const size = header.readUInt32LE(24)
    const nameLength = header.readUInt16LE(28)
    const attrs = header.readUInt32LE(38)
    const offset = header.readUInt32LE(42)
    total += size
    limit(size <= maxFile && total <= 128 * MiB && nameLength <= 512)
    check((flags & ~0x80e) === 0 && (method === 0 || method === 8) && header.readUInt16LE(34) === 0)
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength)
    cursor += 46 + nameLength + header.readUInt16LE(30) + header.readUInt16LE(32)
    check(cursor <= end && (!!(flags & 0x800) || name.every((c) => c < 128)))
    const path = utf8.decode(name)
    const directory = path.endsWith('/')
    const mode = attrs >>> 28
    check(mode === 0 || mode === (directory ? 4 : 8))
    check(!(attrs & 0x400) && (directory ? size === 0 : !(attrs & 0x10)))
    const key = resourceKey(path, directory) + '/'
    check(!directories.has(key))
    directories.set(key, directory)

    check(offset + 30 <= start && zip.readUInt32LE(offset) === 0x04034b50)
    check(zip.readUInt16LE(offset + 6) === flags && zip.readUInt16LE(offset + 8) === method)
    check(zip.readUInt16LE(offset + 26) === nameLength)
    check(zip.subarray(offset + 30, offset + 30 + nameLength).equals(name))
    const dataStart = offset + 30 + nameLength + zip.readUInt16LE(offset + 28)
    let next = dataStart + packed
    check(next <= start)
    const data = zip.subarray(dataStart, next)
    const sizes = header.subarray(16, 28)
    if (flags & 8) {
      // A streaming writer places CRC and sizes after the payload, optionally with a signature.
      if (zip.readUInt32LE(next) === 0x08074b50) next += 4
      check(zip.subarray(next, next + 12).equals(sizes))
      next += 12
    } else check(zip.subarray(offset + 14, offset + 26).equals(sizes))
    result.push({ path, directory, offset, data, method, size, crc, end: next })
  }
  check(cursor === end && result.some((entry) => entry.path === 'index.html' && entry.size > 0))
  // Slash-terminated keys sort immediately before any descendants, even for deep trees.
  let previousFile: string | undefined
  for (const key of [...directories.keys()].sort()) {
    check(!previousFile || !key.startsWith(previousFile))
    previousFile = directories.get(key) ? undefined : key
  }
  let expected = 0
  for (const entry of result.sort((a, b) => a.offset - b.offset)) {
    check(entry.offset === expected)
    expected = entry.end
  }
  check(expected === start)
  return result
}

async function inflate(data: Buffer, size: number) {
  const decoder = createInflateRaw()
  const output = Buffer.alloc(size)
  let written = 0
  decoder.end(data)
  for await (const chunk of decoder) {
    check(written + chunk.length <= size)
    output.set(chunk, written)
    written += chunk.length
  }
  check(written === size && decoder.bytesWritten === data.length)
  return output
}

export async function unpackFrontend(
  bytes: Uint8Array,
  expected: { size: number; sha256: string },
): Promise<ReadonlyMap<string, Uint8Array>> {
  limit(bytes.byteLength <= maxFile)
  check(bytes.byteLength === expected.size)
  // Snapshot once: the caller can mutate the source while zlib runs asynchronously.
  const zip = Buffer.from(bytes)
  check(createHash('sha256').update(zip).digest('hex') === expected.sha256)
  const files = new Map<string, Uint8Array>()
  for (const { path, directory, data, method, size, crc } of entries(zip)) {
    const output = method === 0 ? data : await inflate(data, size)
    check(output.length === size && crc32(output) === crc)
    if (!directory) files.set(path, output)
  }
  return files
}
