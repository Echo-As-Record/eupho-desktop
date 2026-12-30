import {
  appPermissions,
  matchesScope,
  type AppGrant,
  type AppPolicy,
  type AppScope,
  type AppSummary,
  type WebApp,
  type WebManifest,
  type WebPermissionRequest,
} from '../../contracts/apps'

// The HTTP adapter has already selected the platform entry and validated the
// directory. A manifest is a snapshot for comparison, never authority from IPC.
export function webManifest(app: WebApp): WebManifest | undefined {
  const { frontend, requested_permissions, needs } = app
  if (!app.entry || frontend?.runtime !== '1.0') return
  return {
    frontend,
    requested_permissions,
    needs,
    ...(app.permissionDefinitions && { permissionDefinitions: app.permissionDefinitions }),
  }
}

// A policy can change while a call is in flight. Reconcile only against a fresh
// directory for the same delivery. A hint never supplies labels or a PUT body.
export function reviewMissing(previous: WebApp, fresh: AppSummary, hint: WebPermissionRequest) {
  const manifest = fresh.webManifest
  if (
    !fresh.enabled ||
    !manifest ||
    fresh.policy_revision !== hint.policy_revision ||
    !previous.methods.includes(hint.method) ||
    !sameWebDeclaration(previous, fresh)
  )
    return
  const needs = manifest.needs[hint.method]
  if (!needs) return
  const permissions = needs.permissions.filter((p) => !fresh.granted_permissions.includes(p))
  const scope_ids = needs.scope_ids.filter((id) => !fresh.granted_scopes.some((s) => s.id === id))
  if (
    (!permissions.length && !scope_ids.length) ||
    !sameIds(permissions, hint.missing_permissions) ||
    !sameIds(scope_ids, hint.missing_scope_ids)
  )
    return
  return { permissions, scope_ids }
}

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

// Compare validated, projected declarations, including the dictionary (which
// is not covered by app_revision). Only the policy may differ on a 403.
function sameWebDeclaration(previous: WebApp, fresh: WebApp | AppSummary) {
  const manifest = 'frontend' in fresh ? webManifest(fresh) : fresh.webManifest
  if (!manifest || !previous.frontend) return false
  return (
    previous.id === fresh.id &&
    previous.app_revision === fresh.app_revision &&
    previous.entry === ('frontend' in fresh ? fresh.entry : fresh.webStatus) &&
    previous.version === fresh.version &&
    previous.name === fresh.name &&
    previous.egress_scopes.length === fresh.egress_scopes.length &&
    previous.egress_scopes.every((s) => matchesScope(s, fresh.egress_scopes)) &&
    previous.frontend.sha256 === manifest.frontend.sha256 &&
    previous.frontend.size === manifest.frontend.size &&
    previous.frontend.runtime === manifest.frontend.runtime &&
    sameIds(previous.requested_permissions, manifest.requested_permissions) &&
    previous.methods.length === Object.keys(manifest.needs).length &&
    previous.methods.every((method) => {
      const a = previous.needs[method],
        b = manifest.needs[method]
      return a && b && sameIds(a.permissions, b.permissions) && sameIds(a.scope_ids, b.scope_ids)
    }) &&
    JSON.stringify(previous.permissionDefinitions) ===
      JSON.stringify(manifest.permissionDefinitions)
  )
}

export function sameAccess(item: AppSummary | WebApp, app: WebApp) {
  return (
    item.enabled &&
    item.policy_revision === app.policy_revision &&
    coversGrant(item, app) &&
    coversGrant(app, item) &&
    sameWebDeclaration(app, item)
  )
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
  const permission = input.allow
  if (typeof permission !== 'string' || !app.requested_permissions.includes(permission)) return
  const definition = app.permissionDefinitions?.find((d) => d.id === permission)
  if (app.permissionDefinitions === undefined) {
    if (!appPermissions.some((p) => p === permission)) return
  } else if (!definition || definition.requires_scopes !== (permission === 'data.egress')) return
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
  return { policy, permission, scope, definition }
}
