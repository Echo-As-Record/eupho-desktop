import { useEffect, useRef, useState } from 'react'
import {
  sameRules,
  type OnlineProcessor,
  type ProcessorAccess,
  type ProcessorAction,
} from '../contracts/processors'
import { Icon } from './Icon'
import type { Session } from './useSession'

function Scope({ title, rules }: { title: string; rules: string[] }) {
  return (
    <div>
      <b>{title}</b>
      {rules.map((rule, index) => (
        <div key={index}>{rule}</div>
      ))}
    </div>
  )
}

function status({ online, grant, invalid }: ProcessorAccess) {
  if (invalid) return grant ? '声明无法核对 · 已授权' : '声明无法核对'
  if (!online) return '暂不在线 · 已授权'
  if (online.active.length && !grant) return '授权有变化，请刷新'
  if (!online.needsConfirmation) return '已授权'
  if (online.active.length) return '部分已授权'
  return grant ? '范围已变化' : '未授权'
}

export function ProcessorSettings({
  session,
  configure,
}: {
  session: Session
  configure: (processor: OnlineProcessor) => void
}) {
  const { run, busy, feedback, snapshot } = session
  const [rows, setRows] = useState<ProcessorAccess[] | null>(null)
  const started = useRef(false)

  function refresh() {
    setRows(null)
    void run('processors', () => window.ear.processors(), setRows)
  }
  useEffect(() => {
    if (!started.current && !busy) {
      started.current = true
      refresh()
    }
  })

  function change(row: ProcessorAccess, action: ProcessorAction) {
    const revision = action === 'approve' ? row.online?.revision : row.grant?.revision
    if (!revision || busy) return
    void run<ProcessorAccess[] | null>(
      'changeProcessor',
      async () => {
        const result = await window.ear.changeProcessor(row.id, revision, action)
        if (result.ok && !result.value) return { ok: true as const, value: null }
        setRows(null)
        if (!result.ok && (result.code === 'session' || result.code === 'instance-mismatch'))
          return result
        // A timeout can follow a committed change. Only read back, never repeat the write.
        const latest = await window.ear.processors()
        if (!latest.ok) return latest
        if (!result.ok) {
          setRows(latest.value)
          return {
            ...result,
            error:
              result.code === 'app-policy'
                ? result.error
                : '未能确认操作结果，已重新读取授权，请核对。',
          }
        }
        return latest
      },
      (latest) => {
        if (!latest) return
        setRows(latest)
        const current = latest.find((item) => item.id === row.id)
        const confirmed =
          action === 'approve'
            ? current?.grant && current.online?.needsConfirmation === false
            : !current?.grant && !current?.online?.active.length
        if (confirmed) feedback('', action === 'approve' ? '已允许自动处理' : '已撤销授权')
        else feedback('授权状态已变化，请核对最新范围。')
      },
    )
  }

  return (
    <div className="processor-list">
      <div className="row">
        <span>
          {snapshot.user?.username} · 所有设备<code>{snapshot.origin}</code>
        </span>
        <button
          className="plain"
          aria-label="刷新处理器"
          title="刷新处理器"
          disabled={busy}
          onClick={refresh}
        >
          <Icon name="refresh" />
        </button>
      </div>
      {!rows && busy && <p>正在核对处理器授权…</p>}
      {rows?.length === 0 && <p>当前服务器没有可用或已授权的处理器。</p>}
      {rows?.map((row) => {
        const { id, online, grant } = row
        const name = online?.name ?? id
        const showGrant =
          grant && (!online || !grant.inputs || !sameRules(grant.inputs, online.active))
        return (
          <section key={id} aria-label={name} className="processor-item">
            <div className="row">
              <div>
                <b>{name}</b>
                <small id={`status-${id}`}>
                  {status(row)}
                  {grant && online?.needsConfirmation && (
                    <button className="link" disabled={busy} onClick={() => change(row, 'approve')}>
                      查看新范围
                    </button>
                  )}
                </small>
              </div>
              <div className="processor-actions">
                {online?.hasSettings && (
                  <button
                    className="plain"
                    aria-label="处理器设置"
                    title="处理器设置"
                    disabled={busy}
                    onClick={() => configure(online)}
                  >
                    <Icon name="gear" />
                  </button>
                )}
                {(online || grant) && (
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={name}
                    aria-describedby={`status-${id}`}
                    title={grant ? '撤销授权' : '允许自动处理'}
                    checked={!!grant || !!online?.active.length}
                    disabled={busy || (!grant && !!online?.active.length)}
                    onChange={() => change(row, grant ? 'revoke' : 'approve')}
                  />
                )}
              </div>
            </div>
            {online?.description && <p>{online.description}</p>}
            {(online || grant) && (
              <details>
                <summary>处理范围</summary>
                {online && (
                  <code>
                    {id} · {online.version}
                  </code>
                )}
                {showGrant && (
                  <Scope
                    title="已批准范围"
                    rules={grant.inputs ?? ['无法核对，请检查服务器声明。']}
                  />
                )}
                {online && (
                  <>
                    {(grant || online.active.length > 0) && (
                      <Scope
                        title="当前可处理"
                        rules={online.active.length ? online.active : ['无']}
                      />
                    )}
                    {online.needsConfirmation && (
                      <Scope title="请求范围（满足任一项）" rules={online.inputs} />
                    )}
                    <Scope title="可生成的记录" rules={online.outputs} />
                  </>
                )}
              </details>
            )}
          </section>
        )
      })}
    </div>
  )
}
