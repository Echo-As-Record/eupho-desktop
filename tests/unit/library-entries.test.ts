import { describe, expect, it } from 'vitest'
import type { Item, RemoteItem } from '../../src/contracts/desktop'
import { fileStatus, libraryEntries } from '../../src/ui/libraryEntries'

const local: Item = {
  displayName: '本机名称',
  metadata: {
    id: 'a',
    type: 'audio',
    source_type: 'microphone',
    source_id: null,
    capture_device_id: 'test',
    started_at: '2026-12-25T12:00:00.100Z',
    ended_at: '2026-12-25T12:00:02.000Z',
    timezone: null,
    file_name: 'sample.wav',
    media_type: 'audio/wav',
    format: null,
    file_size_bytes: 501,
    sha256: '1'.repeat(64),
    capture_note: 'sample',
  },
  receipt: null,
}
const server: RemoteItem = {
  ...local.metadata,
  started_at: '2026-12-25T12:00:00.100000Z',
  ended_at: '2026-12-25T12:00:02.000000Z',
  user_id: 1,
  uploaded_at: '2026-12-26T00:00:00.000000Z',
}

describe('账号文件合并展示', () => {
  it('保留本机改名与待确认状态，目录不替代回执', () => {
    const rows = libraryEntries([local], [server, server])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.file).toBe(local)
    expect(rows[0]?.listed).toBe(true)
    expect(fileStatus(rows[0]!)).toEqual({ label: '等待上传确认', icon: 'clock' })
    expect(fileStatus(rows[0]!, '已暂停').label).toBe('已暂停')
    expect(local.receipt).toBeNull()
  })
  it('同名同摘要但不同 ID 仍是两个文件', () => {
    const rows = libraryEntries([local], [{ ...server, id: 'b' }])
    expect(rows.map((row) => fileStatus(row).label)).toEqual(['未上传', '仅云端'])
  })
  it.each([
    { sha256: '2'.repeat(64) },
    { capture_note: 'changed' },
    { started_at: '2026-12-25T12:00:00.100001Z' },
  ])('同 ID 属性冲突分开显示 %o', (diff) => {
    const rows = libraryEntries([local], [{ ...server, ...diff }])
    expect(rows.map((row) => row.key)).toEqual(['a', 'remote:a'])
    expect(rows.map((row) => fileStatus(row).label)).toEqual([
      '本机版本 · 不一致',
      '云端版本 · 不一致',
    ])
  })
})
