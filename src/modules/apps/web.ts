import {
  appPermissions,
  matchesScope,
  type AppGrant,
  type AppPolicy,
  type AppScope,
  type WebApp,
  type WebManifest,
} from '../../contracts/apps'

// The HTTP adapter has already selected the platform entry and validated the
// directory. A manifest is a snapshot for comparison, never authority from IPC.
export function webManifest(app: WebApp): WebManifest | undefined {
  const { frontend, requested_permissions, needs } = app
  if (!app.entry || frontend?.runtime !== '1.0') return
  return { frontend, requested_permissions, needs }
}

export function coversGrant(current: AppGrant, required: AppGrant) {
  return (
    required.granted_permissions.every((p) => current.granted_permissions.includes(p)) &&
    required.granted_scopes.every((scope) => matchesScope(scope, current.granted_scopes))
  )
}

export function mayInvoke(app: WebApp, method: string) {
  const needs = app.needs[method]
  return (
    app.enabled &&
    app.methods.includes(method) &&
    !!needs &&
    needs.permissions.every((p) => app.granted_permissions.includes(p)) &&
    needs.scope_ids.every((id) => app.granted_scopes.some((s) => s.id === id))
  )
}

// One explicit user choice at a time. Never accept a replacement policy, an
// external destination or a human-readable permission description from the UI.
export function webGrant(app: WebApp, action: unknown) {
  if (
    !app.enabled ||
    !action ||
    typeof action !== 'object' ||
    Array.isArray(action) ||
    !Object.hasOwn(action, 'allow')
  )
    return
  const input = action as Record<string, unknown>
  const permission = appPermissions.find((p) => p === input.allow)
  if (!permission || !app.requested_permissions.includes(permission)) return
  const permissions = [...app.granted_permissions]
  const ids = app.granted_scopes.map((s) => s.id)
  let scope: AppScope | undefined
  if (permission === 'data.egress') {
    if (Object.keys(input).length !== 2 || !Object.hasOwn(input, 'scopeId')) return
    scope = app.egress_scopes.find((s) => s.id === input.scopeId)
    if (!scope || ids.includes(scope.id)) return
    ids.push(scope.id)
  } else if (Object.keys(input).length !== 1 || permissions.includes(permission)) return
  if (!permissions.includes(permission)) permissions.push(permission)
  const policy: AppPolicy = {
    enabled: true,
    base_policy_revision: app.policy_revision,
    granted_permissions: permissions,
    granted_scope_ids: ids,
  }
  return { policy, permission, scope }
}
