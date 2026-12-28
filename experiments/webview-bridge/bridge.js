// Host bootstrap, loaded before the synthetic application. Blob must belong to the page realm.
{
  const { window, Blob, Event, EventTarget } = globalThis
  const pending = new Map()
  let sequence = 0
  const connected = new Promise((resolve) => {
    function attach(event) {
      if (
        event.source !== window ||
        event.origin !== 'probe://app' ||
        event.data !== 'probe:attach' ||
        !event.ports[0]
      )
        return
      window.removeEventListener('message', attach)
      const [port] = event.ports
      port.onmessage = ({ data }) => {
        const request = pending.get(data.id)
        if (!request) return
        pending.delete(data.id)
        if (data.error) request.reject(new Error(data.error))
        else if (data.bytes) request.resolve(new Blob([data.bytes], { type: data.type }))
        else request.resolve(data.result)
      }
      resolve(port)
    }
    window.addEventListener('message', attach)
  })

  const api = new EventTarget()
  api.runtime = Object.freeze({ platform: 'desktop', version: 'probe', storage: 'temporary' })
  api.call = async (method, args = {}, options = {}) => {
    if ('body' in options) throw new Error('unsupported_body')
    const port = await connected
    const id = ++sequence
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      try {
        port.postMessage({ id, method, args, responseType: options.responseType })
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    })
  }
  Object.defineProperty(window, 'eupho', { value: Object.freeze(api) })
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    api.dispatchEvent(new Event('themechange'))
  })
}
