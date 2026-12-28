import { useCallback, useEffect, useRef, useState } from 'react'
import type { Receipt, RemoteItem, Transfers } from '../contracts/desktop'
import { Icon } from './Icon'
import { Progress } from './TransferCenter'
import type { Session } from './useSession'

const empty = { rows: [] as RemoteItem[], cursor: null as string | null }

export function useRemoteFiles(session: Session, enabled: boolean) {
  const { user, origin, offline } = session.snapshot
  const owner = enabled && user && !offline ? `${origin}/${user.id}` : null
  const [page, setPage] = useState({ ...empty, owner: null as string | null })
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const current = useRef(session)
  current.current = session
  const generation = useRef(0)
  const list = useCallback(
    async (cursor?: string) => {
      if (!owner) return
      const request = ++generation.current
      setLoading(true)
      setFailed(false)
      try {
        const reply = await window.ear.remoteList(cursor)
        if (generation.current !== request) return
        if (!reply.ok) {
          setFailed(true)
          if (reply.code === 'session' || reply.code === 'instance-mismatch') {
            current.current.lock(reply.error)
          } else {
            const state = await window.ear.state()
            if (
              generation.current === request &&
              state.ok &&
              (!state.value.user || state.value.offline)
            )
              current.current.sync(state.value)
          }
          return
        }
        setPage((previous) => {
          const rows = new Map(
            (cursor && previous.owner === owner ? previous.rows : []).map((row) => [row.id, row]),
          )
          for (const row of reply.value.items) rows.set(row.id, row)
          return { owner, rows: [...rows.values()], cursor: reply.value.next_cursor }
        })
      } catch {
        if (request === generation.current) setFailed(true)
      } finally {
        if (request === generation.current) setLoading(false)
      }
    },
    [owner],
  )

  useEffect(() => {
    const start = generation.current
    setPage({ ...empty, owner: null })
    setFailed(false)
    setLoading(false)
    void Promise.resolve().then(() => {
      if (owner && generation.current === start) void list()
    })
    return () => {
      generation.current++
    }
  }, [list, owner])
  return {
    ...(owner && page.owner === owner ? page : empty),
    loading,
    failed: !!owner && failed,
    list,
    disabled: !owner || loading || session.busy,
  }
}

export type RemoteFiles = ReturnType<typeof useRemoteFiles>

export function RefreshFiles({ remote }: { remote: RemoteFiles }) {
  return (
    <button
      className="plain"
      aria-label="刷新"
      title={remote.loading ? '正在刷新…' : '刷新账号文件'}
      disabled={remote.disabled}
      onClick={() => void remote.list()}
    >
      <Icon name={remote.loading ? 'clock' : 'refresh'} size={16} />
    </button>
  )
}

export function DownloadProgress({
  session,
  transfers,
}: {
  session: Session
  transfers: Transfers | null
}) {
  const [canceling, setCanceling] = useState(false)
  const downloading = transfers?.downloading
  async function cancel() {
    setCanceling(true)
    try {
      const response = await window.ear.cancelDownload()
      if (!response.ok) session.feedback(response.error)
    } catch {
      session.feedback('未确认取消，请检查下载进度。')
    } finally {
      setCanceling(false)
    }
  }
  return (
    <div className="lb-progress">
      <div className="row">
        <b>{downloading ? '正在下载并检查文件' : '准备下载…'}</b>
        <button className="quiet" disabled={canceling} onClick={() => void cancel()}>
          取消下载
        </button>
      </div>
      {downloading && <Progress done={downloading.received} total={downloading.total} />}
    </div>
  )
}

export function DownloadButton({
  session,
  id,
  disabled,
  done,
}: {
  session: Session
  id: string
  disabled: boolean
  done: (receipt: Receipt | null) => void
}) {
  function download() {
    done(null)
    void session.run(
      'download',
      () => window.ear.download(id),
      (result) => {
        done(result)
        session.feedback('', result ? '下载完成，文件已核对' : '已取消下载')
      },
    )
  }
  return (
    <button
      disabled={disabled}
      onClick={download}
      title="将服务器原件另存到电脑"
      aria-label="下载到电脑"
    >
      <Icon name="download" size={16} /> 下载
    </button>
  )
}
