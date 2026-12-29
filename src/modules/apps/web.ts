import type { AppListing, WebApp } from '../../contracts/apps'

// First intake: only the pinned Template #14 and Records #2 bundles. Matching a
// server-provided hash alone does not authorize downloading executable code.
export function trustedFrontend(app: AppListing): app is WebApp {
  if (!('frontend' in app) || !app.frontend || !app.entry) return false
  const { sha256, size } = app.frontend
  if (app.id === 'example.blank.main')
    return (
      size === 300 &&
      sha256 === 'f023263ce643a3669c8f9fb2c3c85a433715618ca2690be1cf566617d03701d0' &&
      !app.methods.length &&
      !app.requested_permissions.length &&
      !app.egress_scopes.length
    )
  const browse = app.needs.browse
  return (
    app.id === 'eupho.records.main' &&
    size === 22568 &&
    sha256 === 'e7a53d78e33235a4c8807f04e36e8ce150126bdbf7938b17cd363e193a4b8550' &&
    app.methods.length === 1 &&
    app.methods[0] === 'browse' &&
    app.requested_permissions.length === 1 &&
    app.requested_permissions[0] === 'records.read' &&
    !app.egress_scopes.length &&
    !!browse &&
    !browse.scope_ids.length &&
    browse.permissions.length === 1 &&
    browse.permissions[0] === 'records.read'
  )
}

export function canGrantRecords(app: AppListing) {
  return (
    trustedFrontend(app) &&
    app.enabled &&
    app.id === 'eupho.records.main' &&
    !app.granted_permissions.length
  )
}
