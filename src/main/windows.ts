import { translate } from '../shared/localization'
import { app, BrowserWindow, Menu, dialog, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { appendTab, closePane, makePane, makeTab, makeWorkspace, removeTab } from '../shared/layout'
import { basename, markdownEditMode, pathString, replacePrefix, suggestMode, under, workspaceSchema,
  type Bootstrap, type Pane, type Settings, type Workspace, type WorkspaceTab } from '../shared/model'
import type { EventMap, ImportResult } from '../shared/ipc'
import { shortcutId } from '../shared/shortcuts'
import { Scope } from './guard'
import type { StateFiles } from './state'
import type { Documents } from './documents'
import type { Terminals } from './terminals'

export const APP_URL = 'egomemo://app/index.html'
const boundsSchema = z.object({
  x: z.number().int(), y: z.number().int(), width: z.number().int().min(500).max(10000),
  height: z.number().int().min(350).max(10000),
})
const recordSchema = z.object({
  id: z.uuid(), root: pathString.nullable(), dirs: z.array(pathString).max(4000),
  workspace: workspaceSchema,
  bounds: boundsSchema.optional(), maximized: z.boolean(), fullscreen: z.boolean(),
})
type WindowRecord = z.infer<typeof recordSchema>
export type WindowContext = {
  id: string; contentsId: number; win: BrowserWindow; scope: Scope; workspace: Workspace; pendingImport: ImportResult
  allowClose: boolean; closing: boolean; loaded: boolean; closeAck?: { id: string; finish: () => void }
  index?: { expires: number; items: Promise<import('../shared/model').Entry[]> }
}
export type WindowServices = {
  settings: () => Settings; managedRoot: string; startNote: () => Promise<string>; markers: () => Bootstrap['markers']; recent: () => string[]
  documents: Documents; terminals: Terminals; files: StateFiles
  watchRoot(window: WindowContext): void
  onClosed(window: WindowContext): void
}

export class Windows {
  private readonly windows = new Map<string, WindowContext>()
  private readonly byContents = new Map<number, WindowContext>()
  private timer?: ReturnType<typeof setTimeout>
  private lastWindow: WindowRecord | null = null
  quitting = false

  constructor(private readonly services: WindowServices) {}
  all() { return [...this.windows.values()] }
  senderOwner(id: string) { return this.windows.get(id) }
  sender(id: number) { return this.byContents.get(id) }
  current() { return this.all().find(context => context.win.isFocused()) ?? this.all().at(-1) }
  choices(except: string) {
    return this.all().filter(context => context.id !== except && !context.closing)
      .map(context => {
        const tab = context.workspace.tabs.find(tab => tab.id === context.workspace.active)
        return { id: context.id, label: tab?.title || 'egomemo' }
      })
  }
  info(context: WindowContext): Bootstrap {
    return { id: context.id, root: context.scope.root, workspace: context.workspace,
      settings: this.services.settings(), markers: this.services.markers().filter(item => this.allowed(context, item.path)),
      recent: this.services.recent().filter(path => this.allowed(context, path, false)) }
  }
  allowed(context: WindowContext, path: string, directory = true) {
    try { return context.scope.isAllowed(path, 'file') || (directory && context.scope.isAllowed(path, 'directory')) }
    catch { return false }
  }
  post<K extends keyof EventMap>(context: WindowContext, event: K, value: EventMap[K]) {
    if (!context.win.isDestroyed() && !context.win.webContents.isDestroyed()) {
      context.win.webContents.send('egomemo:event:' + event, value)
    }
  }
  broadcast<K extends keyof EventMap>(event: K, value: EventMap[K], predicate?: (context: WindowContext) => boolean) {
    for (const context of this.windows.values()) if (!predicate || predicate(context)) this.post(context, event, value)
  }

  private record(context: WindowContext): WindowRecord {
    const bounds = context.win.getNormalBounds()
    return { id: context.id, root: context.scope.root,
      dirs: [...context.scope.terminalDirectories].slice(-4000), workspace: context.workspace,
      bounds, maximized: context.win.isMaximized(), fullscreen: context.win.isFullScreen() }
  }
  queue() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.persist().catch(() => this.broadcast('message', 'セッションを保存できませんでした')) }, 180)
  }
  async persist() {
    clearTimeout(this.timer)
    const records = this.all().filter(context => !context.win.isDestroyed()).map(context => this.record(context))
    await this.services.files.write('session.json', records.length ? records : this.lastWindow ? [this.lastWindow] : [])
  }
  async restore() {
    const raw = await this.services.files.load('session.json', [])
    const rows = z.array(recordSchema).max(20).safeParse(raw)
    if (rows.success && rows.data.some(row => row.root !== this.services.managedRoot)) {
      if (!await this.services.files.load('session.before-managed-notes.json', null)) {
        await this.services.files.write('session.before-managed-notes.json', raw)
      }
    }
    if (this.services.settings().restoreSession && rows.success && rows.data.length) {
      for (const [index, record] of rows.data.entries()) {
        const migrated = this.restoreWorkspace(record)
        const tab = migrated.workspace.tabs.find(tab => tab.id === migrated.workspace.active)!
        const pane = tab.panes.find(pane => pane.id === tab.active)!
        if (index === 0 && record.root !== this.services.managedRoot && pane.content.kind === 'empty') {
          const path = await this.services.startNote()
          pane.content = { kind: 'file', path, mode: markdownEditMode(this.services.settings()) }
          if (!tab.title) tab.title = basename(path)
        }
        this.create({ record: migrated })
      }
    } else {
      const path = await this.services.startNote()
      this.create({ tab: makeTab(makePane({ kind: 'file', path, mode: markdownEditMode(this.services.settings()) })) })
    }
  }
  private restoreWorkspace(record: WindowRecord): WindowRecord {
    const scope = new Scope(this.services.managedRoot)
    // Old folder grants belonged to the previous editing model. A restored
    // shell outside Notes needs a directory picked under the new model.
    const dirs = record.root === scope.root ? record.dirs : []
    for (const path of dirs) scope.terminalDirectories.add(path)
    const allowed = (path: string, kind: 'file' | 'directory') => {
      try { return scope.isAllowed(path, kind) } catch { return false }
    }
    const sanitizeTab = (tab: WorkspaceTab): WorkspaceTab => {
      let title = tab.title
      const panes = tab.panes.map(pane => {
        const content = pane.content
        if (content.kind === 'file' && !allowed(content.path, 'file')) {
          if (title === basename(content.path)) title = ''
          return { ...pane, content: { kind: 'empty' as const }, view: {} }
        }
        if (content.kind === 'terminal' && content.cwd) {
          try { scope.terminal(content.cwd) }
          catch { return { ...pane, content: { ...content, cwd: scope.root } } }
        }
        return pane
      })
      return { ...tab, title, panes }
    }
    const { explorer, tabs, closed } = record.workspace
    const workspace: Workspace = { ...record.workspace, tabs: tabs.map(sanitizeTab), closed: closed.map(sanitizeTab),
      explorer: { ...explorer, expanded: explorer.expanded.filter(path => allowed(path, 'directory')),
        selected: explorer.selected && allowed(explorer.selected, 'directory') ? explorer.selected : null } }
    return { ...record, workspace, dirs }
  }
  activate() {
    const context = this.current()
    if (context) context.win.focus()
    else this.create(this.lastWindow ? { record: this.lastWindow } : {})
  }

  create({ record, picked, tab }: { record?: WindowRecord; picked?: string; tab?: WorkspaceTab } = {}) {
    const id = record?.id ?? randomUUID()
    if (this.windows.has(id) || this.windows.size >= 20) throw new Error('ウィンドウを追加できません')
    const scope = new Scope(this.services.managedRoot)
    for (const path of record?.dirs ?? []) scope.terminalDirectories.add(path)
    const workspace = record?.workspace ?? makeWorkspace(this.services.settings().explorerVisible)
    if (picked || tab) {
      const initial = tab ?? makeTab(makePane({ kind: 'file', path: scope.file(picked!), mode: suggestMode(picked!, this.services.settings()) }))
      workspace.tabs = [{ ...initial, title: initial.title || (initial.panes[0].content.kind === 'file' ? basename(initial.panes[0].content.path) : '') }]
      workspace.active = initial.id
    }
    const restored = record?.bounds
    const boundsArea = restored && screen.getDisplayMatching(restored).workArea
    const inView = restored && boundsArea && restored.x < boundsArea.x + boundsArea.width - 80
      && restored.y < boundsArea.y + boundsArea.height - 60
      && restored.x + restored.width > boundsArea.x + 80 && restored.y + restored.height > boundsArea.y + 60
    const bounds: Partial<Rectangle> = inView ? { ...restored, width: Math.min(restored.width, boundsArea.width),
      height: Math.min(restored.height, boundsArea.height) } : { width: 1260, height: 820 }
    const win = new BrowserWindow({
      ...bounds, minWidth: 720, minHeight: 480, show: false, title: 'egomemo',
      backgroundColor: '#16181D', titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 15, y: 14 },
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false,
        webSecurity: true, allowRunningInsecureContent: false, spellcheck: false, devTools: !app.isPackaged,
      },
    })
    const context: WindowContext = { id, contentsId: win.webContents.id, win, scope, workspace, pendingImport: { files: [], errors: [] },
      allowClose: false, closing: false, loaded: false }
    this.windows.set(id, context)
    const contentsId = win.webContents.id
    this.byContents.set(contentsId, context)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('will-frame-navigate', event => {
      if (event.isMainFrame || !/^egomemo-report:\/\/preview\/[a-f0-9-]{36}(?:#.*)?$/i.test(event.url)) event.preventDefault()
    })
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isComposing || input.isAutoRepeat
          || !win.webContents.focusedFrame?.url.startsWith('egomemo-report://preview/')) return
      const id = shortcutId({
        key: input.key, code: input.code, control: input.control, command: process.platform === 'darwin' ? input.meta : input.control,
        shift: input.shift, alt: input.alt, mac: process.platform === 'darwin',
      })
      if (id) { event.preventDefault(); this.post(context, 'shortcut', id) }
    })
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.on('context-menu', (_event, info) => {
      if (!info.isEditable || /^xterm/.test(info.frame?.name ?? '')) return
      const local = (key: Parameters<typeof translate>[1]) => translate(this.services.settings().language, key)
      Menu.buildFromTemplate([{ role: 'cut', label: local('切り取り') }, { role: 'copy', label: local('コピー') },
        { role: 'paste', label: local('貼り付け') }, { role: 'selectAll', label: local('すべて選択') }]).popup({ window: win })
    })
    win.on('ready-to-show', () => {
      if (record?.maximized) win.maximize()
      win.show()
      if (record?.fullscreen) win.setFullScreen(true)
    })
    win.on('resize', () => this.queue())
    win.on('move', () => this.queue())
    win.on('enter-full-screen', () => this.queue())
    win.on('leave-full-screen', () => this.queue())
    win.on('close', event => {
      if (context.allowClose || this.quitting) return
      event.preventDefault()
      if (!context.closing) void this.close(context).catch(() => { context.closing = false; this.post(context, 'message', 'ウィンドウを閉じられませんでした') })
    })
    win.on('closed', () => {
      this.windows.delete(id)
      this.byContents.delete(contentsId)
      this.services.terminals.closeWindow(id)
      this.services.onClosed(context)
      if (!this.quitting) this.queue()
    })
    void win.loadURL(APP_URL).catch(() => undefined)
    this.services.watchRoot(context)
    this.queue()
    return context
  }

  update(context: WindowContext, workspace: Workspace) {
    for (const tab of [...workspace.tabs, ...workspace.closed]) {
      for (const pane of tab.panes) {
        if (pane.content.kind === 'file') context.scope.file(pane.content.path)
        if (pane.content.kind === 'terminal' && pane.content.cwd) context.scope.terminal(pane.content.cwd)
      }
    }
    if (workspace.explorer.selected) {
      if (!this.allowed(context, workspace.explorer.selected)) throw new Error('無効な選択範囲です')
    }
    workspace.explorer.expanded = workspace.explorer.expanded.filter(path => this.allowed(context, path))
    context.workspace = workspace
    this.queue()
  }

  route(from: string, to: string | null) {
    for (const context of this.windows.values()) {
      if (!this.allowed(context, from)) continue
      this.post(context, 'routeChanged', { from, to })
      const map = (path: string) => to ? replacePrefix(path, from, to) : path
      const editTab = (tab: WorkspaceTab) => ({ ...tab, panes: tab.panes.map(pane => pane.content.kind === 'file' && under(from, pane.content.path)
        ? { ...pane, content: to ? { ...pane.content, path: map(pane.content.path) } : { kind: 'empty' as const }, view: {} }
        : pane) })
      const explorer = context.workspace.explorer
      context.workspace = { ...context.workspace, tabs: context.workspace.tabs.map(editTab), closed: context.workspace.closed.map(editTab),
        explorer: { ...explorer, expanded: explorer.expanded.filter(path => to || !under(from, path)).map(map),
          selected: explorer.selected && (to || !under(from, explorer.selected)) ? map(explorer.selected) : null } }
    }
    this.queue()
  }

  private grantTerminal(from: WindowContext, to: WindowContext, pane: Pane) {
    if (pane.content.kind === 'terminal' && pane.content.cwd && from.scope.terminalDirectories.has(pane.content.cwd)) {
      to.scope.terminalDirectories.add(pane.content.cwd)
    }
  }
  moveTab(source: WindowContext, id: string, target: string | null) {
    const tab = source.workspace.tabs.find(item => item.id === id)
    if (!tab || target === source.id) return false
    const destination = target ? this.windows.get(target) : this.create({ tab })
    if (!destination || destination.closing || (target && destination.workspace.tabs.length >= 100)) return false
    for (const pane of tab.panes) this.grantTerminal(source, destination, pane)
    this.services.terminals.transfer(source.id, destination.id, tab.panes.map(pane => pane.id))
    source.workspace = removeTab(source.workspace, id, false)
    if (target) destination.workspace = appendTab(destination.workspace, tab)
    this.post(source, 'workspace', this.info(source))
    if (target) this.post(destination, 'workspace', this.info(destination))
    destination.win.focus()
    this.queue()
    return true
  }
  movePane(source: WindowContext, id: string) {
    const tab = source.workspace.tabs.find(tab => tab.panes.some(pane => pane.id === id))
    if (!tab) return false
    const pane = tab.panes.find(pane => pane.id === id)!
    const destination = this.create({ tab: makeTab(pane) })
    this.grantTerminal(source, destination, pane)
    this.services.terminals.transfer(source.id, destination.id, [pane.id])
    source.workspace = { ...source.workspace, tabs: source.workspace.tabs.map(item => item.id === tab.id ? closePane(item, pane.id) : item) }
    this.post(source, 'workspace', this.info(source))
    this.queue()
    return true
  }
  documentPaths(context: WindowContext) {
    return this.services.documents.all().filter(path => this.allowed(context, path, false))
  }

  private async prepare(context: WindowContext) {
    if (!context.loaded) return
    await new Promise<void>(resolve => {
      const id = randomUUID()
      const timer = setTimeout(() => finish(), 1500)
      const finish = () => { clearTimeout(timer); context.closeAck = undefined; resolve() }
      context.closeAck = { id, finish }
      this.post(context, 'prepareClose', id)
    })
  }
  ack(context: WindowContext, id: string) { if (context.closeAck?.id === id) context.closeAck.finish() }
  private async confirm(context: WindowContext, clean: boolean, terminals: boolean) {
    if (clean && !terminals) return true
    const local = (key: Parameters<typeof translate>[1]) => translate(this.services.settings().language, key)
    const detail = [!clean && local('保存できない編集は復旧データに保持します。'), terminals && local('開いているターミナルを終了します。')]
      .filter(Boolean).join('\\n')
    const result = await dialog.showMessageBox(context.win, { type: 'warning', message: local('ウィンドウを閉じますか？'),
      detail, buttons: [local('キャンセル'), local('閉じる')], defaultId: 0, cancelId: 0 })
    return result.response === 1
  }
  private async close(context: WindowContext) {
    context.closing = true
    await this.prepare(context)
    const clean = await this.services.documents.saveAll(this.documentPaths(context))
    if (!await this.confirm(context, clean, this.services.terminals.any(context.id))) {
      context.closing = false
      return
    }
    await this.services.documents.persistDrafts()
    if (this.windows.size === 1) this.lastWindow = this.record(context)
    context.allowClose = true
    context.win.close()
  }
  async prepareQuit() {
    await Promise.all(this.all().map(context => this.prepare(context)))
    const clean = await this.services.documents.saveAll()
    const current = this.current()
    if (current && !await this.confirm(current, clean, this.all().some(context => this.services.terminals.any(context.id)))) return false
    await this.services.documents.persistDrafts()
    await this.persist()
    await this.services.files.idle()
    this.quitting = true
    return true
  }
}
