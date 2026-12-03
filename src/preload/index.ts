import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { events, input, nativeInput, type Bridge, type EventMap, type NativeMethod, type NativeParams } from '../shared/ipc'

const sendNative = <K extends NativeMethod>(method: K, args: NativeParams<K>) =>
  ipcRenderer.invoke(`egomemo:native:${method}`, nativeInput[method].parse(args)).catch(() => undefined)

function element(event: Event): Element | null {
  return event.target instanceof Element ? event.target : null
}
let gesture: { terminal: string; bytes: number } | null = null
function terminalGesture(event: Event) {
  if (!event.isTrusted) return
  const terminal = element(event)?.closest<HTMLElement>('[data-pty-input]')?.dataset.ptyInput
  if (!terminal) return
  const current = { terminal, bytes: 0 }
  gesture = current
  // xterm emits onData synchronously for browser events, and can also emit
  // protocol responses during rendering. Only the former may reach a shell.
  setTimeout(() => { if (gesture === current) gesture = null }, 0)
}
for (const name of ['keydown', 'keypress', 'beforeinput', 'input', 'compositionend', 'keyup', 'paste']) {
  window.addEventListener(name, terminalGesture, true)
}

let fileDropPane: HTMLElement | null = null
function setFileDropPane(pane: HTMLElement | null) {
  if (fileDropPane !== pane) {
    fileDropPane?.removeAttribute('data-file-drop')
    fileDropPane = pane
    fileDropPane?.setAttribute('data-file-drop', '')
  }
}
function endFileDrag() {
  setFileDropPane(null)
  document.documentElement.removeAttribute('data-file-drag')
}
function showFileDrop(event: DragEvent) {
  if (!event.isTrusted || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  document.documentElement.setAttribute('data-file-drag', '')
  setFileDropPane(element(event)?.closest<HTMLElement>('[data-pane-id]') ?? null)
}
window.addEventListener('dragenter', showFileDrop, true)
window.addEventListener('dragover', showFileDrop, true)
window.addEventListener('dragleave', event => {
  if (event.isTrusted && !event.relatedTarget) endFileDrag()
}, true)
window.addEventListener('blur', endFileDrag)
window.addEventListener('drop', event => {
  if (!event.isTrusted) return
  const pane = element(event)?.closest<HTMLElement>('[data-pane-id]') ?? fileDropPane
  endFileDrag()
  if (!event.dataTransfer?.files.length) return
  event.preventDefault()
  event.stopImmediatePropagation()
  const items = Array.from(event.dataTransfer.files)
  const paths = items.map(file => webUtils.getPathForFile(file)).filter(Boolean).slice(0, 100)
  if (!paths.length) return
  const attachment = element(event)?.closest<HTMLElement>('[data-attachment-for]')?.dataset.attachmentFor
  if (event.altKey && attachment && items.every(file => file.type.startsWith('image/'))) {
    void sendNative('dropImages', { path: attachment, paths: paths.slice(0, 20) })
  } else {
    void sendNative('dropFiles', { paths, paneId: pane?.dataset.paneId ?? null })
  }
}, true)
window.addEventListener('paste', event => {
  if (!event.isTrusted || !Array.from(event.clipboardData?.items ?? []).some(item => item.type.startsWith('image/'))) return
  const path = element(event)?.closest<HTMLElement>('[data-attachment-for]')?.dataset.attachmentFor
  if (!path) return
  event.preventDefault()
  event.stopImmediatePropagation()
  void sendNative('pasteImage', { path })
}, true)

const api: Bridge = {
  request(method, args) {
    if (!Object.hasOwn(input, method)) return Promise.reject(new Error('利用できない操作です'))
    return ipcRenderer.invoke(`egomemo:${method}`, args)
  },
  on(event, callback) {
    if (!events.includes(event)) throw new Error('利用できないイベントです')
    const channel = `egomemo:event:${event}`
    const listener = (_event: Electron.IpcRendererEvent, payload: EventMap[typeof event]) => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  terminalInput(id, data) {
    if (!gesture || gesture.terminal !== id || typeof data !== 'string' || !data.length
      || gesture.bytes + data.length > 65_536) return
    gesture.bytes += data.length
    void sendNative('terminalInput', { id, data })
  },
}
contextBridge.exposeInMainWorld('egomemo', api)
