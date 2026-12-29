import { join } from 'node:path'
import { testTargets, type Snapshot } from '../../contracts/desktop'

type Endpoint = { origin: string; instanceId: string }
type Build = { channel: 'development' } | { channel: 'release'; production: Endpoint }

export const desktopName = 'Eupho Desktop'
// This identity predates the public rename and is part of the safeStorage contract.
export const storageName = 'EAR Desktop'

export function profileRoot(runtime: {
  commandLine: { hasSwitch(name: string): boolean }
  getPath(name: 'userData' | 'appData'): string
}) {
  // The launcher already resolved --user-data-dir, including platform-specific paths.
  if (runtime.commandLine.hasSwitch('user-data-dir')) return runtime.getPath('userData')
  return join(runtime.getPath('appData'), storageName)
}

// Set only by the build. Never read production trust from a server response,
// a renderer, or an environment variable. Server #115 is still pending.
export const build: Build = { channel: 'development' }

// Either half is reserved; both must match to identify a staging server.
export function reservedTestTarget(origin: string, instanceId: string) {
  return testTargets.find((target) => target.origin === origin || target.instanceId === instanceId)
}

export function profileFor(config: Build) {
  if (config.channel === 'development')
    return {
      directory: 'desktop-dev0-1',
      defaultTarget: testTargets[0],
    }
  const { origin, instanceId } = config.production
  if (
    !origin.startsWith('https://') ||
    new URL(origin).origin !== origin ||
    reservedTestTarget(origin, instanceId) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(instanceId)
  )
    throw new Error('正式版目标不能使用测试服务或空配置。')
  return { directory: 'desktop-release', defaultTarget: config.production }
}

// A manually bound data server is not automatically a software distributor.
export function allowsWebApps({ origin, instanceId }: Endpoint, config: Build = build) {
  const { defaultTarget } = profileFor(config)
  return origin === defaultTarget.origin && instanceId === defaultTarget.instanceId
}

export function environmentFor(
  origin: string,
  instanceId: string,
  config: Build = build,
): Snapshot['environment'] {
  const test = reservedTestTarget(origin, instanceId)
  if (test)
    return test.origin === origin && test.instanceId === instanceId ? 'staging' : 'unverified'
  if (
    config.channel === 'release' &&
    origin === config.production.origin &&
    instanceId === config.production.instanceId
  )
    return 'production'
  return 'unverified'
}
