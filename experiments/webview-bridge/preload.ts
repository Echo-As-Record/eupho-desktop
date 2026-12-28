import { ipcRenderer } from 'electron'

// Only forward this view's dedicated port. No general IPC, shell or credentials.
ipcRenderer.once('probe:attach', (event) => {
  window.postMessage('probe:attach', 'probe://app', event.ports)
})
