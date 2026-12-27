import type { Item, Metadata, RemoteItem } from '../contracts/desktop'

export type LibraryEntry = {
  key: string
  file: Item | RemoteItem
  listed: boolean
  conflict: boolean
}

// The server can append trailing zeroes to fractional seconds. Do not round away
// actual microseconds, or collapse records merely because the filenames match.
function sameFile(local: Metadata, server: RemoteItem) {
  const timestamp = (value: string | null) =>
    value?.replace(/(\.\d*?)0+(?=Z$)/, '$1').replace('.Z', 'Z')
  return (Object.keys(local) as (keyof Metadata)[]).every((field) =>
    field === 'started_at' || field === 'ended_at'
      ? timestamp(local[field]) === timestamp(server[field])
      : local[field] === server[field],
  )
}

// Presentation only: a directory response is never an upload receipt or a
// reason to change a local record, cancel a job, or remove a copy.
export function libraryEntries(items: Item[], rows: RemoteItem[]): LibraryEntry[] {
  const remote = new Map(rows.map((row) => [row.id, row]))
  const entries = new Map<string, LibraryEntry>()
  for (const file of items) {
    const key = file.metadata.id
    const row = remote.get(key)
    const listed = !!row && sameFile(file.metadata, row)
    entries.set(key, { key, file, listed, conflict: !!row && !listed })
    if (listed) remote.delete(key)
  }
  for (const file of remote.values()) {
    const conflict = entries.has(file.id)
    const key = conflict ? `remote:${file.id}` : file.id
    entries.set(key, { key, file, listed: true, conflict })
  }
  return [...entries.values()]
}

export function fileStatus(entry: LibraryEntry, job?: string) {
  const { file, listed, conflict } = entry
  if (conflict)
    return {
      label: 'metadata' in file ? '本机版本 · 不一致' : '云端版本 · 不一致',
      icon: 'info',
    } as const
  if (!('metadata' in file)) return { label: '仅云端', icon: 'remote' } as const
  if (job) return { label: job, icon: null }
  if (file.pendingUpload || (listed && !file.receipt))
    return { label: '等待上传确认', icon: 'clock' } as const
  return file.receipt
    ? ({ label: '已上传', icon: 'synced' } as const)
    : ({ label: '未上传', icon: 'local' } as const)
}
