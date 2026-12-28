import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { AppSummary } from '../contracts/apps'
import type { OnlineProcessor } from '../contracts/processors'
import type { Reply } from '../contracts/desktop'
import type { Session } from './useSession'
import {
  fieldIssue,
  fitsSettings,
  sameSchema,
  sameValues,
  type PersonalSettings,
  type SettingField,
  type SettingValue,
  type SettingsValues,
} from '../contracts/module-settings'
import { Icon } from './Icon'
import './module-settings.css'

type Props = {
  target: AppSummary | OnlineProcessor
  session: Session
  close: () => void
}

type Reason = 'conflict' | 'unknown'
type Step =
  | { kind: 'reading' | 'saving' }
  | { kind: 'ready'; saved?: boolean; problem?: string }
  | { kind: 'failed'; reason?: Reason }
  | { kind: 'locked'; message: string }
  | { kind: 'compare'; reason: Reason; latest: PersonalSettings }

// Keep numeric text intact during editing. A blank or partially typed value
// must not turn into a number (not even zero) when another field is changed.
function parse(field: SettingField, input: SettingValue) {
  if (typeof input !== 'string' || (field.type !== 'number' && field.type !== 'integer'))
    return input
  if (!/^-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(input)) return NaN
  const n = Number(input)
  return n === 0 && /[1-9]/.test(input.split(/[eE]/)[0]!) ? NaN : n
}

function display(value: SettingValue): string {
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'string' && (!value || value.trim() !== value || /[\n\r\t]/.test(value)))
    return JSON.stringify(value)
  return String(value)
}

function range(field: SettingField) {
  if (field.enum || field.type === 'boolean') return ''
  const text = field.type === 'string'
  const min = text ? field.minLength : field.minimum
  const max = text ? field.maxLength : field.maximum
  const unit = text ? ' 个字符' : ''
  if (min != null && max != null) return `${min} – ${max}${unit}`
  if (min != null) return `至少 ${min}${unit}`
  if (max != null) return `最多 ${max}${unit}`
  return ''
}

function Field({
  field,
  value,
  latest,
  issue,
  update,
}: {
  field: SettingField
  value: SettingValue
  latest: SettingValue | undefined
  issue: string | null
  update: (next: SettingValue) => void
}) {
  const id = useId()
  const choices = field.enum
  const toggle = field.type === 'boolean' && !choices
  const hint = [field.description, range(field)].filter(Boolean).join(' · ')
  const attributes = { id, 'aria-describedby': `${id}-hint`, 'aria-invalid': !!issue }
  return (
    <div className={toggle ? 'setting-row personal-toggle' : 'personal-field'}>
      <div>
        <label htmlFor={id}>{field.title}</label>
        <div id={`${id}-hint`}>
          {hint && <small>{hint}</small>}
          {latest !== undefined && (
            <small className="personal-latest">
              服务器：<bdi>{display(latest)}</bdi>
            </small>
          )}
          {issue && (
            <small className="personal-issue" aria-live="polite">
              {issue}
            </small>
          )}
        </div>
      </div>
      {choices ? (
        <select
          {...attributes}
          value={choices.indexOf(value)}
          onChange={(e) => update(choices[e.target.selectedIndex]!)}
        >
          {choices.map((choice, index) => (
            <option key={index} value={index}>
              {display(choice)}
            </option>
          ))}
        </select>
      ) : toggle ? (
        <input
          {...attributes}
          type="checkbox"
          checked={value === true}
          onChange={(e) => update(e.target.checked)}
        />
      ) : field.type === 'string' ? (
        <textarea
          {...attributes}
          rows={2}
          value={String(value)}
          onChange={(e) => update(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <input
          {...attributes}
          type="text"
          inputMode="decimal"
          value={String(value)}
          onChange={(e) => update(e.target.value)}
        />
      )}
    </div>
  )
}

function code(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? error.code : null
}

const changed = '设置项已变化，请关闭后重新打开。'
function lockMessage(error: unknown) {
  switch (code(error)) {
    case 'app-changed':
    case 'app-incompatible':
      return changed
    case 'app-unavailable':
      return '设置暂时不可用，请稍后重新打开。'
    case 'session':
    case 'instance-mismatch':
    case 'closed':
    case 'denied':
      return '当前无法访问这些设置，请重新打开。'
  }
}

export function ModuleSettings({ target, session, close }: Props) {
  const title = 'app_revision' in target ? '应用设置' : '处理器设置'
  const { user, origin } = session.snapshot
  const dialog = useRef<HTMLDialogElement>(null)
  const live = useRef(false)
  const pendingRecovery = useRef(false)
  const current = useRef(session)
  current.current = session
  const [base, setBase] = useState<PersonalSettings | null>(null)
  const [input, setInput] = useState<SettingsValues>({})
  const [step, setStep] = useState<Step>({ kind: 'reading' })
  const [discard, setDiscard] = useState(false)
  const fields = Object.entries(base?.settings_schema.properties ?? {})
  const defaults = Object.fromEntries(fields.map(([key, field]) => [key, field.default]))
  const values = Object.fromEntries(fields.map(([key, field]) => [key, parse(field, input[key]!)]))
  const errors = fields.map(([key, field]) =>
    Number.isNaN(values[key]) ? '请输入数值' : fieldIssue(field, values[key]),
  )
  const invalid = errors.some(Boolean)
  const oversized = !!base && !invalid && !fitsSettings(values)
  const dirty = !!base && (invalid || !sameValues(base.settings, values))
  const busy = step.kind === 'reading' || step.kind === 'saving'
  const canEdit = step.kind === 'ready' && !discard

  function accept(data: PersonalSettings, saved = false) {
    setBase(data)
    setInput(data.settings)
    setStep({ kind: 'ready', saved })
  }

  // A timeout can set the session offline before the read-back recovers it.
  // Keep this dialog alive for the original user only, including during recovery.
  async function invoke(operation: () => Promise<Reply<PersonalSettings>>) {
    const reply = await operation()
    if (!live.current) throw { code: 'closed' }
    if (!reply.ok || pendingRecovery.current || current.current.snapshot.offline) {
      const state = await window.ear.state()
      if (!live.current) throw { code: 'closed' }
      if (!state.ok || state.value.origin !== origin || state.value.user?.id !== user?.id) {
        current.current.lock('无法核对当前账号，请重新登录。')
        throw { code: 'session' }
      }
      pendingRecovery.current = state.value.offline
      current.current.sync(state.value)
    }
    if (!reply.ok) {
      if (reply.code === 'session' || reply.code === 'instance-mismatch')
        current.current.lock(reply.error)
      throw reply
    }
    return reply.value
  }

  async function read(reason?: Reason) {
    setStep({ kind: 'reading' })
    try {
      const data = await invoke(() =>
        'app_revision' in target
          ? window.ear.appSettings(target.id, target.app_revision)
          : window.ear.processorSettings(target.id, target.version),
      )
      if (!live.current) return
      if (data.id !== target.id || (base && !sameSchema(base, data))) {
        setStep({ kind: 'locked', message: changed })
      } else if (reason) {
        setStep({ kind: 'compare', reason, latest: data })
      } else accept(data)
    } catch (e) {
      if (!live.current) return
      const message = lockMessage(e)
      setStep(message ? { kind: 'locked', message } : { kind: 'failed', ...(reason && { reason }) })
    }
  }

  // One mount per account, module and version. Skip the Strict Mode test mount.
  useLayoutEffect(() => {
    const node = dialog.current!
    live.current = true
    node.showModal()
    let canceled = false
    void Promise.resolve().then(() => {
      if (!canceled) void read()
    })
    return () => {
      canceled = true
      live.current = false
      node.close()
    }
  }, [])

  async function save() {
    if (!live.current || !canEdit || !base || !dirty || invalid || oversized) return
    setStep({ kind: 'saving' })
    try {
      const change = { base_settings_revision: base.settings_revision, settings: values }
      const result = await invoke(() =>
        'app_revision' in target
          ? window.ear.saveAppSettings(target.id, target.app_revision, change)
          : window.ear.saveProcessorSettings(target.id, target.version, change),
      )
      if (!live.current) return
      if (result.id !== target.id || !sameSchema(base, result)) {
        setStep({ kind: 'locked', message: changed })
      } else if (
        !sameValues(result.settings, values) ||
        result.settings_revision === base.settings_revision
      ) {
        await read('unknown')
      } else accept(result, true)
    } catch (e) {
      if (!live.current) return
      const message = lockMessage(e)
      if (message) setStep({ kind: 'locked', message })
      else if (code(e) === 'invalid-input')
        setStep({ kind: 'ready', problem: '设置不符合要求，请检查后再保存。' })
      else if (code(e) === 'busy' || code(e) === 'rate-limit')
        setStep({ kind: 'ready', problem: '暂时无法保存，请稍后再试。' })
      else await read(code(e) === 'conflict' ? 'conflict' : 'unknown')
    }
  }

  function leave() {
    if (busy && base) return
    if (dirty) setDiscard(true)
    else close()
  }
  const latest = step.kind === 'compare' ? step.latest : null
  // An explicit rebase must not overwrite other fields the user never edited.
  // Keep the original input until that choice and require a separate Save.
  function keepChanges() {
    if (!base || !latest) return
    const merged = { ...latest.settings }
    for (const [key] of fields) {
      if (values[key] !== base.settings[key]) merged[key] = input[key]!
    }
    setBase(latest)
    setInput(merged)
    setStep({ kind: 'ready' })
  }
  useLayoutEffect(() => {
    if (step.kind === 'failed' || step.kind === 'locked' || step.kind === 'compare')
      dialog.current?.querySelector('.personal-scroll')?.scrollTo(0, 0)
  }, [step.kind])
  return (
    <dialog
      className="personal-settings"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (discard) setDiscard(false)
        else leave()
      }}
    >
      <div className="personal-heading">
        <div>
          <h2>
            {target.name} · {title}
          </h2>
          <small>
            {user?.username} · {origin}
          </small>
        </div>
        <button
          type="button"
          className="plain"
          disabled={discard || (busy && !!base)}
          aria-label={`关闭${title}`}
          title={`关闭${title}`}
          onClick={leave}
        >
          <Icon name="close" />
        </button>
      </div>
      {discard ? (
        <div className="personal-discard">
          <b>放弃还没保存的更改？</b>
          <div className="actions">
            <button className="quiet" onClick={close}>
              放弃更改
            </button>
            <button autoFocus onClick={() => setDiscard(false)}>
              继续编辑
            </button>
          </div>
        </div>
      ) : (
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="personal-scroll">
            {step.kind === 'reading' && (
              <p aria-live="polite">{base ? '正在核对最新设置…' : '正在读取设置…'}</p>
            )}
            {step.kind === 'failed' && (
              <div role="alert">
                {base ? '未能核对最新设置，请先重新读取。' : '暂时无法读取设置。'}
                <button className="quiet" type="button" onClick={() => void read(step.reason)}>
                  重新读取
                </button>
              </div>
            )}
            {step.kind === 'locked' && <div role="alert">{step.message}</div>}
            {step.kind === 'compare' && (
              <div className="personal-compare" role="alert">
                <b>{step.reason === 'conflict' ? '设置有更新' : '保存结果待确认'}</b>
                {sameValues(step.latest.settings, values) ? (
                  <p>服务器与当前输入一致。</p>
                ) : (
                  <p>请对照下方的服务器设置，选择要保留的版本。</p>
                )}
              </div>
            )}
            {base && (
              <fieldset disabled={!canEdit}>
                {fields.map(([key, field], i) => (
                  <Field
                    key={key}
                    field={field}
                    value={input[key]!}
                    latest={latest?.settings[key]}
                    issue={errors[i] ?? null}
                    update={(next) => {
                      if (!canEdit) return
                      setInput((previous) => ({ ...previous, [key]: next }))
                      setStep({ kind: 'ready' })
                    }}
                  />
                ))}
              </fieldset>
            )}
          </div>
          {oversized && <div role="alert">设置内容超过 8 KiB，请缩短文字。</div>}
          {step.kind === 'ready' && step.problem && <div role="alert">{step.problem}</div>}
          {step.kind === 'ready' && step.saved && <div role="status">设置已保存</div>}
          {base && (
            <div className="personal-actions">
              {latest ? (
                <>
                  <button type="button" className="quiet" onClick={() => accept(latest)}>
                    采用服务器设置
                  </button>
                  {!sameValues(latest.settings, values) && (
                    <button type="button" onClick={keepChanges}>
                      保留我的修改
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    className="link"
                    type="button"
                    disabled={!canEdit || (!invalid && sameValues(defaults, values))}
                    onClick={() => {
                      setInput(defaults)
                      setStep({ kind: 'ready' })
                    }}
                  >
                    恢复默认
                  </button>
                  <button className="quiet" type="button" disabled={busy} onClick={leave}>
                    {dirty ? '取消' : '关闭'}
                  </button>
                  <button type="submit" disabled={!canEdit || !dirty || invalid || oversized}>
                    {step.kind === 'saving' ? '正在保存…' : '保存设置'}
                  </button>
                </>
              )}
            </div>
          )}
        </form>
      )}
    </dialog>
  )
}
