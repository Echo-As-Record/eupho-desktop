// Only validated summaries and dated-list views cross the desktop bridge. No service
// addresses, credentials or renderer-supplied routes are part of the public API.
export const appPermissions = [
  'records.read',
  'raw_data.read_metadata',
  'raw_data.read_content',
  'model.invoke',
  'data.egress',
  'background.run',
] as const
// Only the legacy protocol and the dictionary-free fallback use this closed list.
export type AppPermission = string
export const permissionRisks = {
  sensitive: '敏感读取',
  write: '写入或计算',
  destructive: '不可恢复',
  egress: '数据外发',
  background: '后台运行',
} as const
export type PermissionDefinition = {
  id: string
  name: string
  description: string
  category: string
  risk: keyof typeof permissionRisks
  requires_scopes: boolean
}
export type AppSlot = 'index' | 'load' | 'save' | 'delete' | 'generate'
export type AppAction = 'edit' | 'discard' | 'save' | 'delete' | 'generate'
export type AppScope = { id: string; target: string; purpose: string; categories: string[] }
// Scope IDs are not sufficient proof of consent. Categories are unique and unordered.
export function matchesScope(grant: AppScope, declared: AppScope[]) {
  return declared.some(
    (s) =>
      s.id === grant.id &&
      s.target === grant.target &&
      s.purpose === grant.purpose &&
      s.categories.length === grant.categories.length &&
      grant.categories.every((category) => s.categories.includes(category)),
  )
}
export type AppNeeds = { permissions: AppPermission[]; scope_ids: string[] }
export type AppExport = {
  service: string
  version: string
  methods: string[]
  slots: Record<string, AppSlot>
  needs: Record<string, AppNeeds>
}
export type AppGrant = {
  id: string
  role: 'app'
  policy_revision: string
  enabled: boolean
  granted_permissions: AppPermission[]
  granted_scopes: AppScope[]
}
export type AppSummary = AppGrant & {
  webStatus?: 'default' | 'desktop' | 'incompatible' | 'unverified'
  webManifest?: WebManifest
  permissionRequest?: AppNeeds
  app_revision: string
  has_settings?: boolean
  name: string
  version: string
  description: string | null
  egress_scopes: AppScope[]
}
export type WebManifest = {
  // Absent only on older Core. An empty array must never select the fallback.
  permissionDefinitions?: PermissionDefinition[]
  frontend: { runtime: string; size: number; sha256: string }
  requested_permissions: AppPermission[]
  needs: Record<string, AppNeeds>
}
export type WebApp = AppSummary & {
  permissionDefinitions?: PermissionDefinition[]
  requested_permissions: AppPermission[]
  entry: 'desktop' | 'default' | null
  frontend: WebManifest['frontend'] | null
  methods: string[]
  needs: Record<string, AppNeeds>
}
export type AppListing = AppModule | WebApp
export type AppModule = AppSummary & {
  requested_permissions: AppPermission[]
  ui: Record<string, { schema_version: number; requires: string[] }>
  exports: AppExport[]
}
export type AppMissing = {
  app_id: string
  app_revision: string
  policy_revision: string
  service: string
  method: string
  missing_permissions: AppPermission[]
  missing_scope_ids: string[]
}
export type WebPermissionRequest = Pick<
  AppMissing,
  'policy_revision' | 'method' | 'missing_permissions' | 'missing_scope_ids'
>
export type AppPolicy = {
  enabled: boolean
  base_policy_revision: string
  granted_permissions: AppPermission[]
  granted_scope_ids: string[]
}
export type AppCall = {
  app_id: string
  app_revision: string
  service: string
  version: string
  method: string
  arguments: Record<string, unknown>
}
export type AppField = {
  name: string
  label: string
  multiline: boolean
  required: boolean
  maxChars: number
  format: 'plain' | 'markdown'
  role: 'title' | 'body'
}
export type AppCondition =
  | { flag: string; is: boolean }
  | { path: string; op: 'empty' }
  | { path: string; op: 'eq'; value: string | number | boolean | null }
export type PageAction = {
  intent: AppAction
  label: string
  priority: 'primary' | 'secondary'
  destructive: boolean
  when: AppCondition[]
}
export type AppPage = {
  readonly: boolean
  id: string
  title: string
  section: string
  dateLabel: string
  key: string
  fields: AppField[]
  operations: ('add' | 'remove' | 'move')[]
  actions: PageAction[]
}
export type AppView = { ticket: string; app: AppSummary; page: AppPage }
export type AppRow = Record<string, string>
export type AppDocument = { id: string; revision: string; list: AppRow[] }
export type AppGeneration = { status: 'idle' | 'running' | 'failed'; reason?: string }
export type AppRequest = {
  userInitiated?: boolean
  slot: AppSlot
  date: string
  timezone?: string
  id?: string | null
  baseRevision?: string | null
  list?: AppRow[]
  requestId?: string
}
export type AppResult =
  | { slot: 'index'; dates: string[] }
  | {
      slot: 'load'
      doc: AppDocument | null
      readonlyRows?: AppRow[] | null
      generation: AppGeneration
      readOnly: boolean
      conditions: Record<string, boolean>
    }
  | { slot: 'save'; doc: AppDocument }
  | { slot: 'delete' | 'generate' }
export type AppDraft = {
  id: string
  baseRevision: string | null
  list: AppRow[]
  original: AppRow[]
}
export type AppSnapshot = {
  draft: AppDraft | null
  pending: { request: AppRequest; time: number } | null
}
export type AppChange = 'add' | 'revoke' | { allow: AppPermission; scopeId?: string }
