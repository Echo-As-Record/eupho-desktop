// Synthetic application. No sample bytes or host API in this file.
{
  const { eupho, crypto, document, localStorage, indexedDB, URL, Blob, Image } = globalThis
  const theme = () => globalThis.getComputedStyle(document.documentElement).backgroundColor
  const themes = [theme()]
  eupho.addEventListener('themechange', () => themes.push(theme()))

  async function receive(large = false) {
    const blob = await eupho.call(
      'thumbnail',
      { id: large ? 'large' : 'receipt-7' },
      { responseType: 'blob' },
    )
    if (!(blob instanceof Blob)) throw new Error('wrong realm')
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    const sha = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
    const result = { size: blob.size, type: blob.type, sha }
    if (large) return result
    const url = URL.createObjectURL(blob)
    const img = new Image()
    document.body.append(img)
    try {
      img.src = url
      await img.decode()
      await new Promise((resolve) =>
        globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
      )
      result.dimensions = [img.naturalWidth, img.naturalHeight]
    } finally {
      URL.revokeObjectURL(url)
    }
    const again = new Image()
    again.src = url
    result.revoked = await again.decode().then(
      () => false,
      () => true,
    )
    return result
  }

  async function storage() {
    const previous = localStorage.getItem('sample')
    localStorage.setItem('sample', 'present')
    const fresh = await new Promise((resolve, reject) => {
      const req = indexedDB.open('sample', 1)
      let created = false
      req.onupgradeneeded = () => {
        created = true
      }
      req.onsuccess = () => {
        req.result.close()
        resolve(created)
      }
      req.onerror = () => reject(req.error)
    })
    return [previous, fresh]
  }

  globalThis.probe = {
    themes,
    themeReady:
      globalThis
        .getComputedStyle(document.documentElement)
        .getPropertyValue('--eupho-color-background')
        .trim() === '#fff',
    receive,
    storage,
    hidden: ['require', 'process', 'ear', 'ipcRenderer'].every((key) => !(key in globalThis)),
    ping: () => eupho.call('ping'),
    upload: () => eupho.call('thumbnail', {}, { body: new Blob(['synthetic']) }),
  }
}
