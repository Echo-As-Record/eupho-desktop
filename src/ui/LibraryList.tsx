import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Icon } from './Icon'
import { LibraryBrowser, FileSummary } from './LibraryBrowser'
import type {
  Item,
  Library,
  Metadata,
  Receipt,
  RemoteItem,
  Snapshot,
  Transfers,
} from '../contracts/desktop'
import { fileStatus, libraryEntries } from './libraryEntries'
import { DownloadButton, DownloadProgress, RefreshFiles, type RemoteFiles } from './RemoteLibrary'
import { states } from './TransferCenter'
import type { Session } from './useSession'

const fields = {
  file_name: '原始文件名',
  type: '数据类型',
  source_type: '来源类别',
  source_id: '来源 ID',
  started_at: '开始时间',
  ended_at: '结束时间',
  timezone: '时区',
  file_size_bytes: '文件大小（字节）',
  media_type: '媒体类型',
  format: '格式',
  capture_note: '录音备注',
  id: '原始数据 ID',
  capture_device_id: '采集设备 ID',
  sha256: 'SHA-256',
} satisfies Record<keyof Metadata, string>

export function Details({ metadata }: { metadata: Metadata | RemoteItem }) {
  return (
    <dl className="fields">
      {(Object.keys(fields) as (keyof Metadata)[]).map((key) => (
        <div key={key}>
          <dt>{fields[key]}</dt>
          <dd>{metadata[key] ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

function Rename({
  name,
  busy,
  save,
  cancel,
}: {
  name: string
  busy: boolean
  save: (name: string) => void
  cancel: () => void
}) {
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = String(new FormData(event.currentTarget).get('name'))
    const value = input.trim()
    if (/\p{Cc}/u.test(input) || [...value].length > 128 || (input && !value))
      return setError('名称最多 128 个字，不能只填空格或包含控制字符。')
    setError('')
    save(value)
  }
  return (
    <form className="rename" onSubmit={submit}>
      <label>
        本机显示名称
        <input
          name="name"
          defaultValue={name}
          autoFocus
          disabled={busy}
          placeholder="清空以恢复原始文件名"
        />
      </label>
      <small>只在这台电脑上改名，原文件不变。</small>
      {error && <div role="alert">{error}</div>}
      <div className="actions">
        <button type="button" className="quiet" onClick={cancel} disabled={busy}>
          取消
        </button>
        <button disabled={busy}>保存名称</button>
      </div>
    </form>
  )
}

type LibraryProps = {
  remote: RemoteFiles
  emptyActions: ReactNode
  transfers: Transfers | null
  manageUploads: () => void
  session: Session
  library: Library
  onClaim: (id: string) => void
  focusItem?: { id: string } | null
}
const records = (s: Snapshot, library: Library) => (library === 'local' ? s.localItems : s.items)

function LocalSummary({
  session,
  library,
  item,
  onClaim,
  jobState,
  manageUploads,
  transfers,
  remote,
  status,
  serverActions,
}: LibraryProps & {
  item: Item
  jobState: string | undefined
  status: string
  serverActions: ReactNode
}) {
  const { run, busy, pending, snapshot, sync, feedback } = session
  const { metadata: m, receipt: r, displayName, pendingUpload } = item
  const local = library === 'local'
  const [details, setDetails] = useState(false)
  const [editing, setEditing] = useState(false)
  const active = pending === m.id
  const queued =
    !!jobState &&
    (transfers?.policy.paused ||
      !transfers?.jobs.some((job) => job.id === m.id && job.state === 'blocked'))
  function remove() {
    void run(
      'remove',
      () => window.ear.remove(library, m.id),
      (next) => {
        sync(next)
        if (
          !records(next, library).some((row) => row.metadata.id === m.id) &&
          (local || next.user)
        ) {
          feedback('', '已删除本地副本')
          if (!local && !remote.rows.some((row) => row.id === m.id)) void remote.list()
        }
      },
    )
  }
  function submit() {
    if (!local) {
      void run(
        m.id,
        () => window.ear.upload(m.id),
        (next) => {
          sync(next)
          if (next.user) feedback('', '上传成功')
        },
      )
      return
    }
    void run(
      m.id,
      async () => {
        const result = await window.ear.claim(m.id)
        if (!result.ok) {
          const current = await window.ear.state()
          if (
            current.ok &&
            current.value.user &&
            !current.value.localItems.some((row) => row.metadata.id === m.id) &&
            current.value.items.some((row) => row.metadata.id === m.id)
          ) {
            sync(current.value)
            onClaim(m.id)
            return {
              ...result,
              error: `已转入账号，上传未确认。${result.error} 可在资料库重试。`,
            }
          }
        }
        return result
      },
      (next) => {
        sync(next)
        if (!next.user || next.localItems.some((row) => row.metadata.id === m.id)) return
        const target = next.items.find((row) => row.metadata.id === m.id)
        if (!target) return
        onClaim(m.id)
        if (target.receipt && !target.pendingUpload) feedback('', '已转入账号并上传成功')
        else feedback('已转入账号，上传未确认。请在资料库重试。')
      },
    )
  }
  return (
    <>
      <FileSummary item={item} status={active ? '上传中…' : local ? '仅本机' : status} />
      {snapshot.user && !r && (
        <small className="lb-destination">
          上传至 <b>{snapshot.user.username}</b> ·{' '}
          <span title={snapshot.origin}>{snapshot.origin}</span>
        </small>
      )}
      <div className="lb-actions">
        {queued && !active ? (
          <button disabled={busy || editing} onClick={manageUploads}>
            <Icon name="transfers" size={15} />
            查看上传进度
          </button>
        ) : (
          snapshot.user &&
          !r && (
            <button disabled={busy || snapshot.offline || editing} onClick={submit}>
              <Icon name="upload" size={15} />
              {active ? '上传中…' : local ? '移入账号并上传' : pendingUpload ? '重试上传' : '上传'}
            </button>
          )
        )}
        {!editing && serverActions}
        <button
          className="plain"
          disabled={busy}
          aria-expanded={details}
          title={details ? '收起详情' : '本机文件详情'}
          aria-label={details ? '收起详情' : '详情'}
          onClick={() => setDetails(!details)}
        >
          <Icon name="info" />
        </button>
        <button
          className="plain"
          title="改名"
          aria-label="改名"
          disabled={busy || editing}
          onClick={() => setEditing(true)}
        >
          <Icon name="edit" />
        </button>
      </div>
      {editing && (
        <Rename
          name={displayName || m.file_name}
          busy={busy}
          cancel={() => setEditing(false)}
          save={(name) =>
            void run(
              'rename',
              () => window.ear.rename(library, m.id, name),
              (next) => {
                sync(next)
                setEditing(false)
                feedback('', '已改名')
              },
            )
          }
        />
      )}
      {r && !local && (
        <details className="lb-receipt">
          <summary>上传详情 · {new Date(r.uploaded_at).toLocaleDateString('zh-CN')}</summary>
          <code>
            原始数据 ID：{r.id}
            <br />
            大小：{r.file_size_bytes} 字节
            <br />
            SHA-256：{r.sha256}
            <br />
            上传时间：{r.uploaded_at}
          </code>
          {snapshot.user && (
            <small className="lb-destination">
              重传至 <b>{snapshot.user.username}</b> ·{' '}
              <span title={snapshot.origin}>{snapshot.origin}</span>
            </small>
          )}
          <button
            className="link"
            disabled={busy || snapshot.offline || editing || queued}
            onClick={submit}
          >
            <Icon name="refresh" size={14} />
            重新上传
          </button>
        </details>
      )}
      {details && (
        <>
          <Details metadata={m} />
          <button className="link danger" disabled={busy || editing} onClick={remove}>
            <Icon name="trash" size={15} />
            删除本地副本
          </button>
          {item.capture && (
            <div className="task-info">
              <small>
                {item.capture.collectorId === 'microphone' ? '麦克风录音' : '导入音频'} · 第{' '}
                {item.capture.segment} 段
              </small>
              <code>{item.capture.taskId}</code>
            </div>
          )}
        </>
      )}
    </>
  )
}

export function CheckFiles({ session, library }: { session: Session; library: Library }) {
  const { busy, pending, run, sync, feedback } = session
  function audit() {
    void run(
      'audit',
      () => window.ear.audit(library),
      ({ snapshot: next, incomplete, orphaned }) => {
        sync(next)
        feedback(
          '',
          incomplete || orphaned
            ? `检查完成：${incomplete} 个文件缺失或损坏，${orphaned} 个未收录。未删除任何文件。`
            : `已检查 ${records(next, library).length} 个文件，未发现问题`,
        )
      },
    )
  }
  return (
    <button
      className="plain"
      aria-label="检查文件"
      disabled={busy}
      onClick={audit}
      title="检查本机文件是否缺失或损坏"
    >
      <Icon name={pending === 'audit' ? 'clock' : 'check'} size={17} />
    </button>
  )
}

export function LibraryList(props: LibraryProps) {
  const { session, library, transfers, remote } = props
  const items = records(session.snapshot, library)
  const entries = useMemo(
    () => libraryEntries(items, library === 'account' ? remote.rows : []),
    [items, library, remote.rows],
  )
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [detailPage, setDetailPage] = useState<{ rows: RemoteItem[]; item: RemoteItem } | null>(
    null,
  )
  const details = detailPage?.rows === remote.rows ? detailPage.item : null
  const disabled = session.busy || session.snapshot.offline
  const jobs = library === 'account' ? (transfers?.jobs ?? []) : []
  const uploadStatus = new Map(
    jobs.map((job) => [
      job.id,
      job.state === 'blocked'
        ? states.blocked
        : job.state === 'paused' || transfers?.policy.paused
          ? states.paused
          : session.snapshot.offline
            ? '等待联网'
            : states[job.state],
    ]),
  )
  return (
    <>
      {remote.failed && library === 'account' && (
        <aside>
          <Icon name="offline" size={16} />
          云端文件加载失败
          <button className="link" disabled={remote.disabled} onClick={() => void remote.list()}>
            重试
          </button>
        </aside>
      )}
      {session.pending === 'download' && (
        <DownloadProgress session={session} transfers={transfers} />
      )}
      <LibraryBrowser
        scope={library}
        uploadStatus={uploadStatus}
        emptyActions={props.emptyActions}
        items={entries}
        focusItem={props.focusItem}
        tools={
          <div className="lb-tools">
            <CheckFiles session={session} library={library} />
            {library === 'account' && <RefreshFiles remote={remote} />}
          </div>
        }
        unavailable={
          library !== 'account'
            ? undefined
            : session.snapshot.offline || remote.failed
              ? '本机暂无账号文件'
              : remote.loading
                ? '正在加载…'
                : undefined
        }
        more={
          library === 'account' &&
          remote.cursor && (
            <button
              className="quiet wide"
              disabled={remote.disabled}
              onClick={() => void remote.list(remote.cursor!)}
            >
              加载更多
            </button>
          )
        }
      >
        {(entry) => {
          const { file, listed, conflict } = entry
          const local = 'metadata' in file ? file : null
          const id = 'metadata' in file ? file.metadata.id : file.id
          const job = local ? uploadStatus.get(id) : undefined
          const { label: status } = fileStatus(entry, job)
          const available = library === 'account' && (listed || (!conflict && !!local?.receipt))
          const expanded = details?.id === id && available && !remote.loading
          const actions = available && (
            <>
              <DownloadButton session={session} id={id} disabled={disabled} done={setReceipt} />
              <button
                className="plain"
                disabled={disabled || remote.loading}
                title="服务器详情"
                aria-label="服务器详情"
                aria-expanded={expanded}
                onClick={() => {
                  if (expanded) setDetailPage(null)
                  else
                    void session.run(
                      'detail',
                      () => window.ear.remoteDetail(id),
                      (item) => setDetailPage({ rows: remote.rows, item }),
                    )
                }}
              >
                <Icon name="remote" />
              </button>
            </>
          )
          return (
            <>
              {local ? (
                <LocalSummary
                  item={local}
                  {...props}
                  jobState={job}
                  status={status}
                  serverActions={actions}
                />
              ) : (
                <>
                  <FileSummary item={file} status={status} />
                  <div className="lb-actions">{actions}</div>
                </>
              )}
              {available && receipt?.id === id && (
                <details className="lb-receipt">
                  <summary>下载详情</summary>
                  <code>
                    原始数据 ID：{receipt.id}
                    <br />
                    {receipt.file_size_bytes} 字节
                    <br />
                    SHA-256：{receipt.sha256}
                  </code>
                </details>
              )}
              {expanded && (
                <>
                  <small>
                    账号 ID：{details.user_id} · 服务器保存时间：{details.uploaded_at}
                  </small>
                  <Details metadata={details} />
                </>
              )}
            </>
          )
        }}
      </LibraryBrowser>
    </>
  )
}
