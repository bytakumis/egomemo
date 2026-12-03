import { type Message, translate, translateKnown } from '../shared/localization'
import { create } from 'zustand'
import { api } from './api'
import type { Passage } from '../shared/note-links'
import type { ImportResult } from '../shared/ipc'
import { appendTab, closePane, duplicateTab, makePane, makeTab, relocatePane, removeTab, resizeSplit, splitPane, type PaneEdge } from '../shared/layout'
import { basename, fileType, isText, markdownEditMode, MAX_PANES, parent, replacePrefix, suggestMode, under,
  type Bootstrap, type DocumentState, type Mode, type Pane, type PaneContent,
  type PaneView, type Workspace, type WorkspaceTab } from '../shared/model'

export type Destination = 'current' | 'pane' | 'tab'
type Toast = { id: string; message: string; path?: string }
type AppState = {
  model: Bootstrap | null
  documents: Record<string, DocumentState>
  tree: number
  toasts: Toast[]
  palette: 'commands' | 'files' | 'search' | null
  settingsOpen: boolean
  trashOpen: boolean
  draftsOpen: boolean
  passage: { pane: string; path: string; target: Passage } | null
  find: { pane: string; line: number; ticket: number } | null
}
export const useApp = create<AppState>(() => ({
  model: null, documents: {}, tree: 0, toasts: [], palette: null,
  settingsOpen: false, trashOpen: false, draftsOpen: false, find: null, passage: null,
}))
export const live = useApp.getState
export const language = () => live().model?.settings.language ?? 'ja'
export const msg = (key: Message, ...values: (number | string)[]) => translate(language(), key, ...values)
export const model = () => live().model!
export const activeTab = (workspace = model().workspace) => workspace.tabs.find(tab => tab.id === workspace.active)!
export const activePane = (tab = activeTab()) => tab.panes.find(pane => pane.id === tab.active)!
const set = useApp.setState
export const ui = {
  palette: (palette: AppState['palette']) => set({ palette }),
  settings: (settingsOpen: boolean) => set({ settingsOpen }),
  trash: (trashOpen: boolean) => set({ trashOpen }),
  drafts: (draftsOpen: boolean) => set({ draftsOpen }),
}
export function toast(message: string, path?: string) {
  const id = crypto.randomUUID()
  set(state => ({ toasts: [...state.toasts.slice(-3), { id, message: translateKnown(language(), message), path }] }))
  setTimeout(() => dismiss(id), 6500)
}
export function dismiss(id: string) { set(state => ({ toasts: state.toasts.filter(toast => toast.id !== id) })) }
export function failure(error: unknown) {
  toast(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : msg('操作に失敗しました'))
}
export function attempt(job: Promise<unknown>) { void job.catch(failure) }

let timer: ReturnType<typeof setTimeout> | undefined
let persistQueue = Promise.resolve()
export function adopt(next: Bootstrap) {
  clearTimeout(timer)
  set({ model: next })
}
export function mutate(change: (workspace: Workspace) => Workspace) {
  set(state => state.model ? { model: { ...state.model, workspace: change(state.model.workspace) } } : {})
  clearTimeout(timer)
  timer = setTimeout(() => attempt(persist()), 200)
}
export function persist() {
  clearTimeout(timer)
  const workspace = live().model?.workspace
  if (!workspace) return Promise.resolve()
  persistQueue = persistQueue.catch(() => undefined).then(() => api.request('workspace', workspace))
  return persistQueue
}
function tabChange(id: string, change: (target: WorkspaceTab) => WorkspaceTab) {
  mutate(workspace => ({ ...workspace, tabs: workspace.tabs.map(tab => tab.id === id ? change(tab) : tab) }))
}
export function paneUpdate(id: string, change: (pane: Pane) => Pane) {
  mutate(workspace => ({ ...workspace, tabs: workspace.tabs.map(tab => tab.panes.some(pane => pane.id === id)
    ? { ...tab, panes: tab.panes.map(pane => pane.id === id ? change(pane) : pane) } : tab) }))
}
export function view(id: string, update: PaneView) {
  paneUpdate(id, pane => ({ ...pane, view: { ...pane.view, ...update } }))
}
type Edit = { content: string; base: number }
type Channel = { remote?: DocumentState; pending?: Edit; inFlight?: Edit; queue?: Promise<void> }
const channels = new Map<string, Channel>()
function channel(path: string) {
  if (!channels.has(path)) channels.set(path, {})
  return channels.get(path)!
}
function show(path: string) {
  const value = channel(path)
  if (!value.remote) return
  const edit = value.pending ?? value.inFlight
  const visible = edit ? { ...value.remote, content: edit.content, revision: edit.base, status: 'editing' as const, dirty: true } : value.remote
  set(state => ({ documents: { ...state.documents, [path]: visible } }))
}
export function accept(doc: DocumentState) {
  const value = channel(doc.path)
  if (!value.remote || value.remote.revision < doc.revision
    || (value.remote.revision === doc.revision && value.remote.updatedAt <= doc.updatedAt)) value.remote = doc
  show(doc.path)
}
export async function loadDoc(path: string) {
  const result = await api.request('openDoc', { path })
  accept(result)
  return result
}
export function edit(path: string, content: string, base: number) {
  const value = channel(path)
  if (!value.remote) return
  value.pending = { content, base: value.inFlight?.base ?? base }
  show(path)
  if (!value.queue) {
    value.queue = Promise.resolve().then(async () => {
      while (value.pending) {
        value.inFlight = value.pending
        value.pending = undefined
        const { content, base } = value.inFlight
        try {
          const result = await api.request('edit', { path, base, content })
          if (result.accepted) {
            const waiting = value.pending as Edit | undefined
            if (waiting) waiting.base = result.document.revision
          } else {
            set({ draftsOpen: true })
            toast(msg('別ウィンドウの編集が先に保存されました。編集中の内容を復旧に保持しました'))
          }
          accept(result.document)
        } catch (error) {
          failure(error)
          // Keep an unsuccessful edit visible for retry/copy before replacing it.
          value.pending ??= value.inFlight
          break
        } finally { value.inFlight = undefined; show(path) }
      }
    }).finally(() => { value.queue = undefined })
  }
}
export async function settleEdits() { await Promise.allSettled([...channels.values()].map(channel => channel.queue)) }
export async function save(paths?: string[]) {
  await settleEdits()
  const files = paths ?? Object.values(live().documents).filter(doc => doc.dirty).map(doc => doc.path)
  return api.request('save', { paths: files.filter(isText) })
}
const pathsIn = (tab: WorkspaceTab) => [...new Set(tab.panes.flatMap(pane =>
  pane.content.kind === 'file' && isText(pane.content.path) ? [pane.content.path] : []))]

export async function switchTab(id: string) {
  const previous = activeTab()
  if (id === previous.id || !model().workspace.tabs.some(tab => tab.id === id)) return
  attempt(save(pathsIn(previous)))
  mutate(workspace => ({ ...workspace, active: id }))
}
export const select = (path: string | null) => mutate(workspace => ({ ...workspace, explorer: { ...workspace.explorer, selected: path } }))
export const toggleExplorer = () => mutate(workspace => ({ ...workspace, explorer: { ...workspace.explorer, visible: !workspace.explorer.visible } }))
export const selectPane = (id: string) => {
  if (activeTab().active !== id) tabChange(activeTab().id, tab => ({ ...tab, active: id }))
}
export function chooseFolder(directory: string, reveal = true) {
  const root = model().root
  if (!under(root, directory)) return
  selectionDirectories.add(directory)
  const expand = new Set(model().workspace.explorer.expanded)
  for (let path = directory; path !== root; path = parent(path)) expand.add(path)
  mutate(workspace => ({ ...workspace, explorer: { ...workspace.explorer, visible: reveal || workspace.explorer.visible, expanded: [...expand], selected: directory } }))
}
export function newTab() { mutate(workspace => appendTab(workspace, makeTab())) }
export function renameTab(id: string, title: string) { tabChange(id, tab => ({ ...tab, title: title.slice(0, 192) })) }
export function pinTab(id: string) { tabChange(id, tab => ({ ...tab, pinned: !tab.pinned })) }
export function copyTab(id: string) {
  const tab = model().workspace.tabs.find(tab => tab.id === id)
  if (tab) mutate(workspace => appendTab(workspace, duplicateTab(tab)))
}
export function reorderTab(id: string, before: string) {
  if (id !== before) mutate(workspace => {
    const tab = workspace.tabs.find(tab => tab.id === id)
    if (!tab) return workspace
    const rest = workspace.tabs.filter(tab => tab.id !== id)
    rest.splice(rest.findIndex(tab => tab.id === before), 0, tab)
    return { ...workspace, tabs: rest }
  })
}
export function restoreTab() {
  const [last, ...closed] = model().workspace.closed
  if (last && model().workspace.tabs.length < 100) mutate(workspace => ({ ...appendTab(workspace, last), closed }))
}
async function mayLeave(pane: Pane) {
  if (pane.content.kind === 'terminal') return api.request('terminalClose', { id: pane.id })
  if (pane.content.kind === 'file' && isText(pane.content.path)) await save([pane.content.path])
  return true
}
export async function endTab(id: string) {
  const tab = model().workspace.tabs.find(tab => tab.id === id)
  if (!tab) return
  // Disable closing the layout if any terminal confirmation is declined.
  for (const pane of tab.panes.filter(pane => pane.content.kind === 'terminal')) if (!await mayLeave(pane)) return
  await save(pathsIn(tab))
  mutate(workspace => removeTab(workspace, id))
}
export async function endPane(id: string) {
  const tab = activeTab()
  const pane = tab.panes.find(pane => pane.id === id)
  if (pane && await mayLeave(pane)) tabChange(tab.id, current => closePane(current, id))
}
export function split(id: string, direction: PaneEdge = 'right', content?: PaneContent) {
  const tab = activeTab()
  if (tab.panes.length >= MAX_PANES) return false
  tabChange(tab.id, current => splitPane(current, id, direction, makePane(content)))
  return true
}
export function zoomPane(id: string) { tabChange(activeTab().id, tab => ({ ...tab, maximized: tab.maximized === id ? null : id })) }
export function divider(branch: string, ratio: number) {
  tabChange(activeTab().id, tab => ({ ...tab, layout: resizeSplit(tab.layout, branch, ratio) }))
}
export function dockPane(from: string, to: string, edge: PaneEdge | 'center') {
  tabChange(activeTab().id, tab => relocatePane(tab, from, to, edge))
}
export function movePaneToTab(id: string) {
  const tab = activeTab()
  const pane = tab.panes.find(pane => pane.id === id)
  if (!pane || model().workspace.tabs.length >= 100) return
  mutate(workspace => appendTab({ ...workspace, tabs: workspace.tabs.map(item => item.id === tab.id ? closePane(item, id) : item) },
    makeTab(pane)))
}
export async function moveWindow(id: string, target: string | null, pane = false) {
  await settleEdits()
  await persist()
  if (pane) await api.request('movePane', { id })
  else await api.request('moveTab', { id, target })
}
async function replaceInPane(id: string, content: PaneContent) {
  const tab = model().workspace.tabs.find(tab => tab.panes.some(pane => pane.id === id))
  const previous = tab?.panes.find(pane => pane.id === id)
  if (!tab || !previous) return false
  const before = previous.content
  if (before.kind === 'file' && content.kind === 'file' && before.path === content.path && before.mode === content.mode) {
    tabChange(tab.id, old => ({ ...old, active: id }))
    return true
  }
  if (!await mayLeave(previous)) return false
  const latest = model().workspace.tabs.find(old => old.id === tab.id)?.panes.find(pane => pane.id === id)
  if (!latest || latest.content !== before) return false
  tabChange(tab.id, old => ({
    ...old, active: id,
    title: content.kind === 'file' && (!old.title
      || (old.panes.length === 1 && before.kind === 'file' && old.title === basename(before.path)))
      ? basename(content.path) : old.title,
    panes: old.panes.map(pane => pane.id === id ? { ...pane, content, view: {} } : pane),
  }))
  return true
}
export async function insert(content: PaneContent, destination: Destination = 'current') {
  const tab = activeTab()
  if (destination === 'current') return replaceInPane(tab.active, content)
  if (destination === 'tab') {
    if (model().workspace.tabs.length >= 100) return false
    const next = makeTab(makePane(content))
    if (content.kind === 'file') next.title = basename(content.path)
    mutate(workspace => appendTab(workspace, next))
  } else if (!split(tab.active, 'right', content)) return false
  return true
}
function fileContent(path: string, mode?: Mode): Extract<PaneContent, { kind: 'file' }> {
  return { kind: 'file', path, mode: mode ?? suggestMode(path, model().settings) }
}
export async function openPath(path: string, destination: Destination = 'current', mode?: Mode, line?: number) {
  const found = await insert(fileContent(path, mode), destination)
  if (found && line) set({ find: { pane: activePane().id, line, ticket: performance.now() } })
  return found
}
export async function openPassage(path: string, target: Passage) {
  if (await openPath(path, 'tab', 'preview')) set({ passage: { pane: activePane().id, path, target } })
  else toast(msg('新しいタブを開けません'))
}
export function clearPassage(request: NonNullable<AppState['passage']>) {
  if (live().passage === request) set({ passage: null })
}
export async function openImported({ files, errors }: ImportResult, paneId: string | null = null) {
  if (errors.length) toast(errors[0] + (errors.length > 1 ? ' (+' + (errors.length - 1) + ')' : ''))
  if (!files.length) return
  const target = paneId ?? activePane().id
  let first = true
  for (const item of files) {
    if (item.directory) { chooseFolder(item.path, false); continue }
    if (first) {
      first = false
      if (!await replaceInPane(target, fileContent(item.path))) toast('Imported to Notes.')
    } else if (model().workspace.tabs.length < 100) {
      const tab = makeTab(makePane(fileContent(item.path)))
      tab.title = basename(item.path)
      mutate(workspace => ({ ...workspace, tabs: [...workspace.tabs, tab] }))
    }
  }
}
export function directoryForSelection() {
  const { workspace, root } = model()
  const selection = workspace.explorer.selected
  return selection && under(root, selection)
    ? (selection === root || selectionDirectories.has(selection) ? selection : parent(selection)) : root
}
export const selectionDirectories = new Set<string>()
export async function newNote(directory = directoryForSelection(), content?: string) {
  const path = await api.request('createNote', { directory, content })
  await openPath(path, 'current', markdownEditMode(model().settings))
}
export async function importItems(kind: 'files' | 'folder', directory = directoryForSelection()) {
  const target = activePane().id
  await openImported(await api.request('importItems', { directory, kind }), target)
}
export async function modeFor(id: string, mode: Mode) {
  const pane = activeTab().panes.find(pane => pane.id === id)
  if (!pane || pane.content.kind !== 'file' || pane.content.mode === mode) return
  const { path } = pane.content
  await settleEdits()
  if (isText(path)) attempt(save([path]))
  paneUpdate(id, current => {
    const content = current.content
    if (content.kind !== 'file' || content.path !== path) return current
    const oldEdit = content.mode === 'source' || content.mode === 'rich' ? content.mode : content.editMode
    const editMode = mode === 'source' || mode === 'rich' ? mode : oldEdit
    return { ...current, content: { ...content, mode, editMode }, view: { ...current.view, scroll: 0 } }
  })
}
export function togglePreview(id: string) {
  const content = activeTab().panes.find(pane => pane.id === id)?.content
  if (content?.kind !== 'file') return Promise.resolve()
  const editMode = content.editMode ?? (fileType(content.path) === 'markdown' ? markdownEditMode(model().settings) : 'source')
  return modeFor(id, content.mode === 'preview' ? editMode : 'preview')
}
export async function terminal(directory?: 'home' | 'root' | 'selected' | 'choose', shell?: 'default' | 'zsh' | 'bash') {
  const { settings, root } = model()
  const option = directory ?? settings.terminalDir
  const cwd = option === 'choose' ? await api.request('chooseTerminal', null)
    : option === 'selected' ? directoryForSelection() : option === 'root' ? root : null
  if (option === 'choose' && !cwd) return
  const content = { kind: 'terminal' as const, cwd, shell: shell ?? settings.shell, title: 'Terminal' }
  if (activePane().content.kind === 'empty') await insert(content)
  else if (!await insert(content, 'pane')) await insert(content, 'tab')
}
export async function exportFiles(paths: string[], folder: string | null = null, saveAs = false) {
  await settleEdits()
  const result = await api.request('exportNotes', { paths, folder, saveAs })
  if (result) toast('Exported ' + result.written + (result.written === 1 ? ' note' : ' notes') + (result.skipped ? ' · ' + result.skipped + ' skipped' : ''), result.path)
}
export async function exportCopy(path: string) {
  await settleEdits()
  const written = await api.request('exportCopy', { path })
  if (written) toast('Exported a copy.', written)
}
export function jumpTo(line: number) { set({ find: { pane: activePane().id, line, ticket: performance.now() } }) }
export function routeChanged(from: string, to: string | null) {
  const change = (path: string) => to ? replacePrefix(path, from, to) : path
  const editTab = (tab: WorkspaceTab) => ({ ...tab, panes: tab.panes.map(pane => pane.content.kind === 'file' && under(from, pane.content.path)
    ? { ...pane, content: to ? { ...pane.content, path: change(pane.content.path) } : { kind: 'empty' as const }, view: {} } : pane) })
  for (const path of [...channels.keys()]) {
    if (!under(from, path)) continue
    channels.delete(path)
    set(state => { const documents = { ...state.documents }; delete documents[path]; return { documents } })
  }
  const before = model()
  const explorer = before.workspace.explorer
  adopt({ ...before, workspace: { ...before.workspace, tabs: before.workspace.tabs.map(editTab),
    closed: before.workspace.closed.map(editTab), explorer: { ...explorer,
      expanded: explorer.expanded.filter(path => to || !under(from, path)).map(change),
      selected: explorer.selected && (to || !under(from, explorer.selected)) ? change(explorer.selected) : null } } })
}
export const paneTitle = (pane: Pane) => pane.content.kind === 'file' ? basename(pane.content.path)
  : pane.content.kind === 'terminal' ? pane.content.title : 'Empty Pane'
export const markdownPath = (pane: Pane) => pane.content.kind === 'file' && fileType(pane.content.path) === 'markdown' ? pane.content.path : null
