import { Component, type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CircleAlert, CircleCheck, Command as CommandIcon, Ellipsis, PanelLeft, Pin, Plus, Search, Settings2, Terminal as TerminalIcon, X } from 'lucide-react'
import { basename, defaultSettings, fileType, MAX_PANES, type SaveStatus, type WorkspaceTab } from '../shared/model'
import { api } from './api'
import type { DropResult } from '../shared/ipc'
import { checkKey, createCommands, execute, type PromptAction } from './commands'
import { Explorer, ExplorerDivider } from './explorer'
import { Palette, SearchPalette } from './palettes'
import { WorkspacePanes } from './panes'
import { RecoveryDialog, SettingsDialog, TrashDialog } from './settings'
import { appearance } from './theme'
import { keyIsComposing } from './scroll'
import { shortcutId } from '../shared/shortcuts'
import { TerminalShow, showShortcut } from './terminal-show'
import { msg, accept, activePane, activeTab, adopt, attempt, copyTab, dismiss, endTab, failure, live, moveWindow, newTab,
  openImported, persist, pinTab, renameTab, reorderTab, routeChanged, settleEdits, switchTab, toast, toggleExplorer, ui, useApp } from './store'
import { Button, FileIcon, IconButton, Prompt, Unavailable, useDisclosureDismissal } from './ui'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/600.css'
import '@xterm/xterm/css/xterm.css'
import 'katex/dist/katex.min.css'
import './styles.css'

const appTab = 'application/x-egomemo-tab'
const tabLabel = (tab: WorkspaceTab) => tab.title || 'New Tab'
const statuses: Record<SaveStatus, string> = {
  saved: 'Saved', editing: 'Editing', saving: 'Saving', error: 'Save failed', conflict: 'Conflict', external: 'Changed on disk',
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <Unavailable title="Unable to show egomemo">
      <Button onClick={() => location.reload()}>Reload</Button></Unavailable> : this.props.children
  }
}
function Status() {
  const data = useApp(state => state.model!)
  const tab = activeTab(data.workspace)
  const pane = activePane(tab)
  const content = pane.content.kind === 'file' ? pane.content : null
  const doc = useApp(state => content ? state.documents[content.path] : null)
  const format = content && fileType(content.path)
  const lines = doc ? doc.content.split(/\r\n|\r|\n/) : []
  const anchor = pane.view.head ?? pane.view.anchor ?? 0
  const before = doc && content?.mode === 'source' ? doc.content.replace(/\r\n|\r/g, '\n').slice(0, anchor).split('\n') : null
  const mode = content && { source: 'Source', rich: 'Rich Text', preview: 'Preview', structure: 'Structure' }[content.mode]
  const label = format && { markdown: 'Markdown', text: 'Text', json: 'JSON', yaml: 'YAML', csv: 'CSV',
    pdf: 'PDF', image: 'Image', svg: 'SVG', html: 'HTML', mermaid: 'Mermaid', unsupported: 'File' }[format]
  return <footer className="status-bar" aria-label="Workspace status">
    {doc && <span className={'save-state state-' + doc.status} role="status">
      {doc.status === 'saved' ? <CircleCheck size={13} /> : doc.external || doc.status === 'error' ? <CircleAlert size={13} /> : <span className="dirty-dot" />}
      {statuses[doc.status]}</span>}
    {content && <span className="status-name" title={content.path}>{basename(content.path)}</span>}
    <span className="flex-1" />
    {before && <span>Ln {before.length}, Col {(before.at(-1)?.length ?? 0) + 1}</span>}
    {doc && <><span>{doc.content.length} chars · {lines.length} {lines.length === 1 ? "line" : "lines"}</span><span>UTF-8</span></>}
    {label && <span>{label}</span>}{mode && <span>{mode}</span>}
    <span className="pane-count" data-testid="pane-count">{tab.panes.length}/{MAX_PANES} panes</span>
  </footer>
}
function Tabs({ prompt, show, setShow }: { prompt: (action: PromptAction) => void;
  show: 'closed' | 'active' | 'inactive'; setShow: (show: 'closed' | 'active' | 'inactive') => void }) {
  const resumeWorkspace = () => { if (show === 'active') setShow('inactive') }
  const workspace = useApp(state => state.model!.workspace)
  const documents = useApp(state => state.documents)
  const [windows, setWindows] = useState<Array<{ id: string; label: string }>>([])
  const dragging = useRef<{ id: string; dropped: boolean; canceled: boolean } | null>(null)
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape' && dragging.current) dragging.current.canceled = true }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [])
  const chooseName = (tab: WorkspaceTab) => prompt({ label: msg('タブ名'), value: tab.title, submit: title => renameTab(tab.id, title) })
  const display = (tab: WorkspaceTab) => {
    const current = show !== 'active' && workspace.active === tab.id
    const dirty = tab.panes.some(pane => pane.content.kind === 'file' && documents[pane.content.path]?.dirty)
    const first = tab.panes.find(pane => pane.content.kind === 'file')?.content
    return <div className={'workspace-tab ' + (current ? 'tab-active' : '')} key={tab.id}
      onDragOver={event => { if (event.dataTransfer.types.includes(appTab)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' } }}
      onDrop={event => {
        const id = event.dataTransfer.getData(appTab)
        if (!id || !dragging.current) return
        event.preventDefault(); dragging.current.dropped = true; reorderTab(id, tab.id)
      }}>
      <button type="button" role="tab" className="tab-label" aria-selected={current} onClick={() => { resumeWorkspace(); attempt(switchTab(tab.id)) }}
        onDoubleClick={() => chooseName(tab)} draggable
        onDragStart={event => { dragging.current = { id: tab.id, dropped: false, canceled: false }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(appTab, tab.id) }}
        onDragEnd={event => {
          const from = dragging.current
          dragging.current = null
          if (!from || from.dropped || from.canceled || (!event.screenX && !event.screenY)) return
          if (event.screenX < screenX - 12 || event.screenX > screenX + outerWidth + 12
            || event.screenY < screenY - 12 || event.screenY > screenY + outerHeight + 12) attempt(moveWindow(from.id, null))
        }}>
        {tab.pinned ? <Pin size={13} /> : first?.kind === 'file' ? <FileIcon path={first.path} /> : <span className="empty-tab-icon" />}
        <span className="truncate">{tabLabel(tab)}</span>
        {dirty && <span className="dirty-dot" aria-label="Unsaved changes" />}
      </button>
      <IconButton label={'Close ' + tabLabel(tab)} className="tab-close" onClick={() => attempt(endTab(tab.id))}><X size={13} /></IconButton>
    </div>
  }
  const tab = activeTab(workspace)
  function action(event: React.MouseEvent<HTMLButtonElement>, run: () => void) {
    const menu = event.currentTarget.closest('details')
    if (menu) menu.open = false
    run()
  }
  return <div className="tab-bar">
    <div className="tab-list" role="tablist" aria-label="Workspace tabs">{workspace.tabs.map(display)}
      {show !== 'closed' && <div className={'workspace-tab ' + (show === 'active' ? 'tab-active' : '')}>
        <button type="button" role="tab" className="tab-label" aria-selected={show === 'active'} onClick={() => setShow('active')}>
          <TerminalIcon size={14} />Terminal Lab</button>
        <IconButton label="Close Terminal Lab" className="tab-close" onClick={() => setShow('closed')}><X size={13} /></IconButton>
      </div>}</div>
    <IconButton label="New Tab" onClick={() => { resumeWorkspace(); newTab() }} disabled={workspace.tabs.length >= 100}><Plus size={17} /></IconButton>
    <span className="flex-1" />
    {show !== 'active' && <details className="anchored-menu tab-menu" onToggle={event => { if (event.currentTarget.open) attempt(api.request('windowChoices', null).then(setWindows)) }}>
      <summary aria-label={msg('ワークスペースタブの操作')} title={msg('ワークスペースタブの操作')}><Ellipsis size={17} /></summary>
      <div className="inline-menu">
        <Button onClick={event => action(event, () => chooseName(tab))}>{msg('タブ名を変更')}</Button>
        <Button onClick={event => action(event, () => copyTab(tab.id))}>{msg('タブを複製')}</Button>
        <Button onClick={event => action(event, () => pinTab(tab.id))}>{tab.pinned ? msg('ピン留めを外す') : msg('ピン留め')}</Button>
        <Button onClick={event => action(event, () => attempt(moveWindow(tab.id, null)))}>{msg('独立ウィンドウに分離')}</Button>
        {windows.map(window => <Button key={window.id} onClick={event =>
          action(event, () => attempt(moveWindow(tab.id, window.id)))}>{msg('{0} に移動', window.label)}</Button>)}
      </div>
    </details>}
  </div>
}
function Toasts() {
  const toasts = useApp(state => state.toasts)
  return <div className="notifications" aria-live="polite">
    {toasts.map(item => <div className="toast" key={item.id}><span>{item.message}</span>
      {item.path && <Button onClick={() => attempt(api.request('showFile', { path: item.path! }))}>Show in Finder</Button>}
      <IconButton label="Dismiss notification" onClick={() => dismiss(item.id)}><X size={14} /></IconButton>
    </div>)}
  </div>
}
function App() {
  useDisclosureDismissal()
  const model = useApp(state => state.model)
  const palette = useApp(state => state.palette)
  const settingsOpen = useApp(state => state.settingsOpen)
  const trashOpen = useApp(state => state.trashOpen)
  const draftsOpen = useApp(state => state.draftsOpen)
  const [prompt, showPrompt] = useState<PromptAction | null>(null)
  const [error, setError] = useState('')
  const [show, setShow] = useState<'closed' | 'active' | 'inactive'>('closed')
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => { document.documentElement.lang = model?.settings.language ?? 'ja' }, [model?.settings.language])
  const colors = useMemo(() => appearance(model?.settings ?? defaultSettings, systemDark), [model?.settings, systemDark])
  useEffect(() => {
    const patch = (value: Partial<NonNullable<ReturnType<typeof live>['model']>>) => useApp.setState(state =>
      state.model ? { model: { ...state.model, ...value } } : {})
    const beforeBootstrap: DropResult[] = []
    const off = [
      api.on('workspace', adopt), api.on('document', accept), api.on('message', toast),
      api.on('settings', settings => patch({ settings })), api.on('marker', markers => patch({ markers })),
      api.on('recent', recent => patch({ recent })),
      api.on('filesChanged', () => useApp.setState(state => ({ tree: state.tree + 1 }))),
      api.on('routeChanged', ({ from, to }) => { if (live().model) routeChanged(from, to) }),
      api.on('dropped', data => {
        if (live().model) attempt(openImported(data, data.paneId))
        else beforeBootstrap.push(data)
      }),
      api.on('shortcut', id => {
        if (!live().model || document.querySelector('dialog[open]')) return
        if (id === showShortcut) setShow('active')
        else execute(createCommands(showPrompt).find(command => command.id === id))
      }),
      api.on('prepareClose', id => {
        attempt((async () => {
          try { await settleEdits(); await persist() }
          finally { await api.request('readyClose', { id }) }
        })())
      }),
    ]
    let active = true
    void api.request('bootstrap', null).then(async ({ pendingImport, ...data }) => {
      if (!active) return
      adopt(data)
      await openImported(pendingImport)
      for (const drop of beforeBootstrap) await openImported(drop, drop.paneId)
      for (const tab of data.workspace.tabs) for (const pane of tab.panes) {
        if (pane.content.kind === 'terminal') {
          const { cwd, shell } = pane.content
          attempt(api.request('terminalStart', { id: pane.id, cwd, shell, cols: 80, rows: 24 }))
        }
      }
      if ((await api.request('drafts', null)).length) ui.drafts(true)
    }).catch(error => { if (active) setError(error.message) })
    const keyboard = (event: KeyboardEvent) => checkKey(event, showPrompt)
    // Give workspace search and Mermaid insertion priority over editor key handlers.
    const searchShortcut = (event: KeyboardEvent) => {
      if (event.shiftKey && ['f', 'm'].includes(event.key.toLowerCase())) keyboard(event)
    }
    window.addEventListener('keydown', searchShortcut, true)
    window.addEventListener('keydown', keyboard)
    return () => {
      active = false
      off.forEach(remove => remove())
      window.removeEventListener('keydown', searchShortcut, true)
      window.removeEventListener('keydown', keyboard)
    }
  }, [])
  useEffect(() => {
    const preference = matchMedia('(prefers-color-scheme: dark)')
    const changed = () => setSystemDark(preference.matches)
    preference.addEventListener('change', changed)
    return () => preference.removeEventListener('change', changed)
  }, [])
  useEffect(() => {
    const capture = (event: KeyboardEvent) => {
      if (!live().model || keyIsComposing(event) || document.querySelector('dialog[open]')) return
      const mac = /mac/i.test(navigator.platform)
      const id = shortcutId({ key: event.key, code: event.code, control: event.ctrlKey,
        command: mac ? event.metaKey : event.ctrlKey, shift: event.shiftKey, alt: event.altKey, mac })
      if (id !== showShortcut && !(show === 'active' && id)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (id === showShortcut) setShow('active')
      else if (id === 'close-tab') setShow('closed')
      else if (id === 'new-tab') { setShow('inactive'); newTab() }
      else if (id === 'next-tab' || id === 'prev-tab') setShow('inactive')
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [show])
  if (!model) return error ? <Unavailable title="Unable to start egomemo" detail={error} />
    : <div className="loading app-loading">Starting…</div>
  const { settings, workspace } = model
  const customFont = settings.uiFont.replace(/[";\\]/g, '')
  const style = { ...colors.style, '--ui': customFont ? '"' + customFont + '", var(--system)' : 'var(--system)' } as CSSProperties
  const commands = createCommands(showPrompt)
  return <div className="shell" data-density={settings.density} data-platform={/mac/i.test(navigator.platform) ? 'mac' : 'other'} style={style}>
    <header className="titlebar">
      <div className="title-left">
        <IconButton label="Toggle Explorer" aria-pressed={workspace.explorer.visible} onClick={toggleExplorer}><PanelLeft size={17} /></IconButton>
        <span className="brand">egomemo</span>
      </div>
      <button type="button" className="title-search" aria-label="Find Files" onClick={() => ui.palette('files')}>
        <Search size={15} /><span>Find Files</span><kbd>⌘P</kbd>
      </button>
      <div className="title-right">
        <IconButton label="Command Palette" onClick={() => ui.palette('commands')}><CommandIcon size={16} /></IconButton>
        <IconButton label="Settings" onClick={() => ui.settings(true)}><Settings2 size={17} /></IconButton>
      </div>
    </header>
    <Tabs prompt={showPrompt} show={show} setShow={setShow} />
    <div className="workbench" hidden={show === 'active'}>
      {workspace.explorer.visible && <><Explorer /><ExplorerDivider /></>}
      <WorkspacePanes dark={colors.isDark} />
    </div>
    {show !== 'closed' && <div className="workbench" hidden={show !== 'active'}><TerminalShow /></div>}
    {settings.statusVisible && (show === 'active'
      ? <footer className="status-bar" aria-label="Workspace status"><span className="flex-1" /><span>5/5 panes</span></footer>
      : <Status />)}
    <Toasts />
    {palette === 'search' && <SearchPalette />}
    {(palette === 'files' || palette === 'commands') && <Palette key={palette} kind={palette} commands={commands} />}
    {settingsOpen && <SettingsDialog systemDark={systemDark} />}{trashOpen && <TrashDialog />}{draftsOpen && <RecoveryDialog />}
    {prompt && <Prompt {...prompt} close={() => showPrompt(null)} />}
  </div>
}

const root = createRoot(document.getElementById('root')!)
window.addEventListener('unhandledrejection', event => { event.preventDefault(); failure(event.reason) })
root.render(<Boundary><App /></Boundary>)
