import type { Failure } from './errors'
import type { ProcessorAccess, ProcessorAction } from './processors'
import type { PersonalSettings, SettingsChange } from './module-settings'
import type {
  AppSummary,
  AppGrant,
  AppView,
  AppChange,
  AppRequest,
  AppResult,
  AppSnapshot,
} from './apps'
export const TEST_ORIGIN = 'https://vps-hw.hangjuan.cn:20003'
export const TEST_INSTANCE = '01a2bb3b-4fa4-735d-83b4-02adec96074a'
// Changing the default must not make an older test instance eligible for cleanup.
export const testTargets = [
  { origin: TEST_ORIGIN, instanceId: TEST_INSTANCE },
  {
    origin: 'https://vps-hw.hangjuan.cn:20002',
    instanceId: '01a2876b-0107-700f-a334-300d288c7b2c',
  },
] as const
export function isTestInstance(instanceId: string) {
  return testTargets.some((target) => target.instanceId === instanceId)
}
// In preference order; the server's list order and software version are not authoritative.
export const apiProtocols = ['dev0-3', 'dev0-2', 'dev0-1'] as const
export type ApiProtocol = (typeof apiProtocols)[number]
export function isProtocol(value: unknown): value is ApiProtocol {
  return apiProtocols.some((protocol) => protocol === value)
}
export function isNewerProtocol(candidate: ApiProtocol, current: ApiProtocol) {
  return apiProtocols.indexOf(candidate) < apiProtocols.indexOf(current)
}
export type User = { id: number; username: string; display_name: string; is_admin: boolean }
export type Info = {
  instance_id: string
  server_version: string
  api_versions: string[]
  mode: 'normal'
}
export type Login = { user: User; access_token: string; expires_at: string }
export type Account = { instanceId: string; userId: number }
export type DataScope = Account | 'local'
export type Library = 'local' | 'account'
// A local capture is an explicit, immutable 14-field projection. New API fields
// must not silently change the on-disk format or an idempotent retransmission.
export type CaptureFields = {
  id: string
  type: string
  source_type: string | null
  source_id: string | null
  capture_device_id: string
  started_at: string
  ended_at: string | null
  timezone: string | null
  file_name: string | null
  media_type: string | null
  format: string | null
  file_size_bytes: number
  sha256: string
  capture_note: string | null
}
export type Metadata = CaptureFields & {
  type: 'audio'
  source_type: 'voice_recorder' | 'microphone' | null
  source_id: string | null
  ended_at: string
  file_name: string
  media_type: 'audio/mp4' | 'audio/wav'
  format: null
}
export type Receipt = { id: string; file_size_bytes: number; sha256: string; uploaded_at: string }
export type RemoteItem = CaptureFields & { user_id: number; uploaded_at: string }
export type RemotePage = { items: RemoteItem[]; next_cursor: string | null }
export type UploadJob = {
  id: string
  state: 'queued' | 'sending' | 'waiting' | 'paused' | 'blocked'
  attempts: number
  retryAt: number | null
  retryNotBefore?: number
  auto: CollectorId | null
  error: string | null
  sent: number
  total: number
}
export type Policy = {
  paused: boolean
  auto: Record<CollectorId, boolean>
  retention: null | 7 | 30 | 90
}
export type Transfers = {
  jobs: UploadJob[]
  policy: Policy
  cleanupAllowed: boolean
  downloading: { id: string; received: number; total: number } | null
  revision: number
}
export type Item = {
  metadata: Metadata
  receipt: Receipt | null
  displayName?: string
  pendingUpload?: true
  capture?: { taskId: string; collectorId: CollectorId; segment: number }
}
export type CollectorId = 'file-import' | 'microphone'
export type CollectorSettings = {
  'file-import': { enabled: boolean }
  microphone: { enabled: boolean; segmentMinutes: 5 | 15 | 30 }
}
export type CollectorManifest = {
  id: CollectorId
  name: string
  mode: 'once' | 'continuous'
  permission: 'file-picker' | 'microphone'
  output: 'audio'
}
export type CollectorState = {
  modules: CollectorManifest[]
  settings: CollectorSettings
  recording: boolean
}
export type Selection = { fileName: string; size: number; durationMs: number }
export type ImportForm = {
  startedAt: string
  timezone: string | null
  voiceRecorder: boolean
  note: string
}
export type Theme = 'system' | 'light' | 'dark'
export type Snapshot = {
  theme: Theme
  info: Info | null
  user: User | null
  items: Item[]
  localItems: Item[]
  origin: string
  offline: boolean
  remembered: boolean
  expiresAt: string | null
  warning: string | null
  environment: 'staging' | 'unverified' | 'production'
  pendingRecheck: boolean
  collectors: CollectorState
}
export type Registration = { username: string; password: string; displayName?: string }
export type Reply<T> = { ok: true; value: T } | Failure
export type AuditResult = { snapshot: Snapshot; incomplete: number; orphaned: number }
export type WebHandle = { webTicket: string; title: string; dirty: boolean }
export type WebBounds = { x: number; y: number; width: number; height: number }
export type WebEvent =
  | (WebHandle & { kind: 'status' })
  | {
      webTicket: string
      kind: 'search' | 'menu' | 'closed' | 'invalidated' | 'crash' | 'permission-review'
    }

export interface DesktopBridge {
  state(): Promise<Reply<Snapshot>>
  setTheme(theme: Theme): Promise<Reply<Theme>>
  connect(): Promise<Reply<Info>>
  discover(origin: string): Promise<Reply<Info>>
  configure(origin: string, instanceId: string): Promise<Reply<Snapshot>>
  register(input: Registration): Promise<Reply<User>>
  login(username: string, password: string, remember: boolean): Promise<Reply<Snapshot>>
  refresh(): Promise<Reply<Snapshot>>
  logout(localOnly: boolean): Promise<Reply<Snapshot>>
  select(library?: Library): Promise<Reply<Selection | null>>
  save(form: ImportForm, library?: Library): Promise<Reply<Snapshot>>
  upload(id: string): Promise<Reply<Snapshot>>
  audit(library?: Library): Promise<Reply<AuditResult>>
  rename(library: Library, id: string, name: string): Promise<Reply<Snapshot>>
  remove(library: Library, id: string): Promise<Reply<Snapshot>>
  claim(id: string): Promise<Reply<Snapshot>>
  configureCollectors(settings: CollectorSettings, library: Library): Promise<Reply<Snapshot>>
  micBegin(library: Library): Promise<Reply<string>>
  micWrite(taskId: string, samples: Int16Array, capturedAt?: number): Promise<Reply<void>>
  onMicShutdown(callback: () => void): () => void
  micStop(taskId: string, incomplete?: boolean): Promise<Reply<Snapshot>>
  transfers(): Promise<Reply<Transfers>>
  setPolicy(policy: Policy): Promise<Reply<Transfers>>
  control(id: string, command: 'pause' | 'resume' | 'cancel'): Promise<Reply<Transfers>>
  remoteList(cursor?: string): Promise<Reply<RemotePage>>
  remoteDetail(id: string): Promise<Reply<RemoteItem>>
  download(id: string): Promise<Reply<Receipt | null>>
  cancelDownload(): Promise<Reply<void>>
  processors(): Promise<Reply<ProcessorAccess[]>>
  changeProcessor(id: string, revision: string, action: ProcessorAction): Promise<Reply<boolean>>
  processorSettings(id: string, version: string): Promise<Reply<PersonalSettings>>
  saveProcessorSettings(
    id: string,
    version: string,
    change: SettingsChange,
  ): Promise<Reply<PersonalSettings>>
  appsList(review?: boolean): Promise<Reply<AppSummary[]>>
  appGrants(): Promise<Reply<AppGrant[]>>
  appSettings(moduleId: string, appRevision: string): Promise<Reply<PersonalSettings>>
  saveAppSettings(
    moduleId: string,
    appRevision: string,
    change: SettingsChange,
  ): Promise<Reply<PersonalSettings>>
  appRemove(moduleId: string, grantRevision: string): Promise<Reply<void>>
  appOpen(moduleId: string, revision: string): Promise<Reply<AppView | WebHandle>>
  webLayout(ticket: string, bounds: WebBounds | null): Promise<Reply<boolean>>
  webLeave(ticket: string): Promise<Reply<boolean>>
  onWebEvent(callback: (event: WebEvent) => void): () => void
  appChange(
    moduleId: string,
    delivery: string,
    policy: string,
    action: AppChange,
  ): Promise<Reply<AppSummary>>
  appCall(ticket: string, request: AppRequest): Promise<Reply<AppResult>>
  appDraft(
    ticket: string,
    date: string,
    value?: AppSnapshot | null,
  ): Promise<Reply<AppSnapshot | null>>
  appClose(ticket: string): Promise<Reply<void>>
}
