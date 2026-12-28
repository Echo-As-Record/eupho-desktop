import { createHash } from 'node:crypto'
import { crc32, deflateRawSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { unpackFrontend } from '../../src/infrastructure/web-bundle'

type Resource = {
  path: string
  text?: string
  method?: number
  flags?: number
  mode?: number
  size?: number
  stream?: Buffer
}

// Deterministic ZIP32 with the same defaults as the W1 Python ZipInfo fixture.
function archive(...items: Resource[]) {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const item of items) {
    const name = Buffer.from(item.path)
    const dir = item.path.endsWith('/')
    const bytes = Buffer.from(item.text ?? (dir ? '' : 'ok'))
    const method = item.method ?? 0
    const data = item.stream ?? (method === 8 ? deflateRawSync(bytes) : bytes)
    const flags = item.flags ?? (name.length === item.path.length ? 0 : 0x800)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(flags, 6)
    header.writeUInt16LE(method, 8)
    header.writeUInt16LE(33, 12)
    header.writeUInt32LE(crc32(bytes), 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(item.size ?? bytes.length, 22)
    header.writeUInt16LE(name.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(0x314, 4)
    header.copy(record, 6, 4)
    record.writeUInt32LE((item.mode ?? (dir ? 0o40755 : 0o100644)) * 65536, 38)
    record.writeUInt32LE(offset, 42)
    central.push(record, name)
    local.push(header, name, data)
    offset += header.length + name.length + data.length
    if (flags & 8) {
      local.push(Buffer.from('PK\x07\x08'), record.subarray(16, 28))
      header.fill(0, 14, 26)
      offset += 16
    }
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(items.length, 8)
  end.writeUInt16LE(items.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

const index = { path: 'index.html' }
const metadata = (bytes: Buffer) => ({
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
})
const unpack = (bytes: Buffer) => unpackFrontend(bytes, metadata(bytes))

it('空模板固定向量：核对整个 ZIP 与入口字节', async () => {
  const script = 'window.eupho.ready();\n'
  const html = '<!doctype html><meta charset="utf-8"><script src="./boot.js"></script>'
  const bytes = archive({ path: 'boot.js', text: script }, { ...index, text: html })
  const files = await unpackFrontend(bytes, {
    size: 300,
    sha256: 'f023263ce643a3669c8f9fb2c3c85a433715618ca2690be1cf566617d03701d0',
  })
  expect(files.get('index.html')).toEqual(Buffer.from(html))
  expect(files.get('boot.js')).toEqual(Buffer.from(script))
})

it('混合 Store、Deflate、数据描述符和 UTF-8，解压期间不重读可变输入', async () => {
  const zip = archive(
    { ...index, method: 8, flags: 8 },
    { path: 'assets/', method: 8 },
    { path: 'assets/图片.png', method: 8 },
    { path: 'empty.js', text: '' },
  )
  const result = unpack(zip)
  zip.fill(0)
  const files = await result
  expect([...files.keys()]).toEqual(['index.html', 'assets/图片.png', 'empty.js'])
  expect(files.get('assets/图片.png')).toEqual(Buffer.from('ok'))
  expect(files.get('empty.js')).toHaveLength(0)
})

it('拒绝归档长度、摘要不符、截断、附加内容和不匹配的本地头', async () => {
  const zip = archive(index)
  const expected = metadata(zip)
  await expect(unpackFrontend(zip, { ...expected, size: 1 })).rejects.toThrow()
  await expect(unpackFrontend(zip, { ...expected, sha256: 'a'.repeat(64) })).rejects.toThrow()
  await expect(unpack(zip.subarray(0, -1))).rejects.toThrow()
  await expect(unpack(Buffer.concat([zip, Buffer.from('!')]))).rejects.toThrow()
  for (const offset of [0, 6, 8, 14, 18, 22, 30, 40, zip.length - 12]) {
    const damaged = Buffer.from(zip)
    damaged[offset] = damaged[offset]! ^ 1
    await expect(unpack(damaged)).rejects.toThrow()
  }
})

it.each([
  '../x',
  '/x',
  'a/./b',
  'a//b',
  'C:/x',
  'a\\b',
  'nul.txt',
  'COM¹ .txt',
  'x.',
  'x ',
  'a\0b',
  'x'.repeat(513),
  '图'.repeat(171),
  'index.html',
  'INDEX.HTML',
  'Index.html/x',
])('拒绝歧义路径 %s', async (path) => {
  await expect(unpack(archive(index, { path }))).rejects.toThrow()
})

it('拒绝非普通文件、路径碰撞、未标记的多字节文件名和无效入口', async () => {
  for (const zip of [
    archive({ path: 'other.html' }),
    archive({ ...index, text: '' }),
    archive(index, { path: 'lib/x' }, { path: 'LIB' }),
    archive(index, { path: 'á' }, { path: 'a\u0301' }),
    archive(index, { path: 'a/', text: 'x' }),
    archive(index, { path: '图', flags: 0 }),
    archive({ ...index, mode: 0o120777 }),
    archive({ ...index, mode: 0o010600 }),
    archive({ ...index, method: 12 }),
    archive({ ...index, flags: 1 }),
  ])
    await expect(unpack(zip)).rejects.toThrow()
})

it('核对实际解压大小、流结尾与 CRC，不交付部分文件', async () => {
  const compressed = deflateRawSync('ok')
  for (const stream of [
    deflateRawSync('ox'),
    deflateRawSync('o'),
    deflateRawSync('ok'.repeat(65536)),
    compressed.subarray(0, -1),
    Buffer.concat([compressed, compressed]),
  ])
    await expect(unpack(archive(index, { path: 'app.js', method: 8, stream }))).rejects.toThrow()
})

it('开始解压前限制归档、资源数量、声明的单文件和解压总量', async () => {
  const tooLarge = new Uint8Array(32 * 1024 ** 2 + 1)
  await expect(unpackFrontend(tooLarge, { size: tooLarge.length, sha256: '' })).rejects.toThrow(
    '超出资源限制',
  )
  const large = { method: 8, size: 32 * 1024 ** 2 }
  const parts = Array.from({ length: 4 }, (_, i) => ({ path: `${i}`, ...large }))
  const many = Array.from({ length: 4096 }, (_, i) => ({ path: `${i}` }))
  for (const zip of [
    archive(index, ...many),
    archive(index, ...parts),
    archive({ ...index, ...large, size: large.size + 1 }),
  ]) {
    await expect(unpack(zip)).rejects.toThrow('超出资源限制')
  }
})
