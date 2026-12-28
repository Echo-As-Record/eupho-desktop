// Plain text projections only. Authorization always uses the original server revision.
export type OnlineProcessor = {
  id: string
  name: string
  version: string
  description: string
  hasSettings: boolean
  revision: string
  inputs: string[]
  outputs: string[]
  active: string[]
  needsConfirmation: boolean
}

export type ProcessorEntry = OnlineProcessor | { id: string; invalid: true }
export type ProcessorGrant = { id: string; revision: string; inputs: string[] | null }
export type ProcessorAccess = {
  id: string
  invalid?: true
  online: OnlineProcessor | null
  grant: ProcessorGrant | null
}
export type ProcessorAction = 'approve' | 'revoke'

// The HTTP adapter sorts both alternatives and rules before projecting them.
export function sameRules(a: string[], b: string[]) {
  return a.length === b.length && a.every((rule, index) => rule === b[index])
}
