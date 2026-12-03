import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { ChevronDown, ChevronRight, ClipboardPaste, Ellipsis, FilePlus2, Files, FolderOpen, FolderPlus, Pin, Search, Star, Terminal, Trash2 } from 'lucide-react'
import { basename, fileType, parent, under, type Entry, type FileDescriptor } from '../shared/model'
import type { BatchResult } from '../shared/ipc'
import { api } from './api'
import { msg, activeTab, attempt, chooseFolder, directoryForSelection, exportFiles, importItems,
  mutate, newNote, openPath, select, selectionDirectories, settleEdits, terminal, toast, ui, useApp } from './store'
import { NoteTemplatesDialog } from './note-tools'
import { Button, FileIcon, IconButton, Prompt, usePopoverDismissal } from './ui'

const dragType = 'application/x-egomemo-entry'
type Context = { x: number; y: number; item: FileDescriptor }
type Form = { type: 'folder' | 'rename' | 'move'; item: FileDescriptor }
const dragHas = (event: DragEvent) => event.dataTransfer.types.includes(dragType)
type TreeProps = {
  directory: string; depth: number; onPress: (entry: Entry, event: MouseEvent) => void
  onContext: (entry: Entry, event: MouseEvent) => void; bulk: FileDescriptor[] | null; onTrash: (entry: FileDescriptor) => void; moving: boolean;
}
function Tree({ directory, depth, onPress, onContext, bulk, onTrash, moving }: TreeProps) {
  const epoch = useApp(state => state.tree)
  const { expanded, selected } = useApp(state => state.model!.workspace.explorer)
  const markers = useApp(state => state.model!.markers)
  const [entries, setEntries] = useState<Entry[]>([])
  const [error, setError] = useState('')
  const [limit, setLimit] = useState(400)
  useEffect(() => {
    selectionDirectories.add(directory)
    let active = true
    void api.request('list', { path: directory }).then(items => {
      if (!active) return
      for (const item of items) if (item.directory) selectionDirectories.add(item.path)
      setEntries(items)
      setError('')
    }).catch(error => { if (active) { setEntries([]); setError(error.message.replace(/^.*Error: /, '')) } })
    return () => { active = false }
  }, [directory, epoch])
  function moveTo(event: DragEvent, directoryTo: string) {
    if (!dragHas(event)) return
    event.preventDefault()
    event.stopPropagation()
    try {
      const item = JSON.parse(event.dataTransfer.getData(dragType)) as FileDescriptor
      if (!item.path || typeof item.directory !== 'boolean') return
      attempt(api.request('move', { path: item.path, directory: item.directory, directoryTo }).then(() => toast(msg('移動しました'))))
    } catch { /* Ignore unrelated drag data. */ }
  }
  return <div role="group" onDragOver={event => { if (depth === 0 && dragHas(event)) event.preventDefault() }}
    onDrop={event => { if (depth === 0) moveTo(event, directory) }}>
    {error && <div className="tree-error" title={error}>{error}</div>}
    {entries.slice(0, limit).map(entry => {
      const open = entry.directory && expanded.includes(entry.path)
      const pinned = markers.some(marker => marker.path === entry.path && marker.pinned)
      const checked = bulk?.some(item => item.path === entry.path) ?? false
      return <div key={entry.path} role="treeitem" aria-selected={bulk ? checked : selected === entry.path}
        aria-expanded={entry.directory ? open : undefined}>
        <div className={'tree-entry' + (checked ? ' checked' : '')}>
        <button className="tree-row" type="button" draggable title={entry.path} data-selected={!bulk && selected === entry.path}
          data-entry-path={entry.path} data-entry-directory={entry.directory} style={{ paddingInlineStart: 10 + 14 * depth }}
          onClick={event => onPress(entry, event)} onContextMenu={event => onContext(entry, event)}
          onKeyDown={event => {
            if (entry.directory && ((event.key === 'ArrowRight' && !open) || (event.key === 'ArrowLeft' && open))) {
              event.preventDefault()
              onPress(entry, event as unknown as MouseEvent)
            }
          }}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData(dragType, JSON.stringify({ path: entry.path, directory: entry.directory }))
          }}
          onDragOver={event => {
            if (entry.directory && dragHas(event)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move' }
          }} onDrop={event => { if (entry.directory) moveTo(event, entry.path) }}>
          <span className="tree-chevron">{entry.directory && (open ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}</span>
          <FileIcon path={entry.path} directory={entry.directory} />
          <span className="truncate">{entry.name}</span>
        </button>
        {!entry.directory && <IconButton label={(pinned ? 'Unpin ' : 'Pin ') + entry.name}
          className="tree-pin" aria-pressed={pinned} onClick={() =>
            attempt(api.request('marker', { path: entry.path, kind: 'pinned' }))}><Pin size={13} /></IconButton>}
        {!entry.directory && <IconButton label={'Move ' + entry.name + ' to Trash'} className="tree-trash" disabled={moving}
          onClick={() => onTrash({ path: entry.path, directory: false })}><Trash2 size={13} /></IconButton>}
        </div>
        {open && <Tree directory={entry.path} depth={depth + 1} onPress={onPress} onContext={onContext} bulk={bulk} onTrash={onTrash} moving={moving} />}
      </div>
    })}
    {entries.length > limit && <Button className="more-files" onClick={() => setLimit(value => value + 400)}>Show more</Button>}
    {depth === 0 && !entries.length && !error && <p className="tree-error">No files yet</p>}
  </div>
}
export function Explorer() {
  const data = useApp(state => state.model!)
  const [templates, setTemplates] = useState(false)
  const [menu, setMenu] = useState<Context | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [copy, setCopy] = useState<FileDescriptor | null>(null)
  const [bulk, setBulk] = useState<FileDescriptor[] | null>(null)
  const [moving, setMoving] = useState(false)
  const [moveFailures, setMoveFailures] = useState<BatchResult['failed']>([])
  const anchor = useRef<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [limitOpen, setLimitOpen] = useState<string | null>(null)
  const root = data.root
  const scope = directoryForSelection()
  usePopoverDismissal(menuRef, !!menu, () => setMenu(null))
  useEffect(() => api.on('routeChanged', ({ from, to }) => {
    const map = (path: string) => to && under(from, path) ? to + path.slice(from.length) : path
    setBulk(items => items?.filter(item => to || !under(from, item.path)).map(item => ({ ...item, path: map(item.path) })) ?? null)
    if (anchor.current && under(from, anchor.current)) anchor.current = to ? map(anchor.current) : null
  }), [])
  function folder(path: string) {
    mutate(workspace => {
      const expanded = new Set(workspace.explorer.expanded)
      if (expanded.has(path)) expanded.delete(path)
      else expanded.add(path)
      return { ...workspace, explorer: { ...workspace.explorer, expanded: [...expanded], selected: path } }
    })
  }
  function press(item: Entry, event: MouseEvent) {
    const additive = event.metaKey || event.ctrlKey
    if (additive || event.shiftKey) {
      const rows = event.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLButtonElement>('[data-entry-path]')
      const visible = Array.from(rows ?? [], row => ({ path: row.dataset.entryPath!, directory: row.dataset.entryDirectory === 'true' }))
      const primary = visible.find(entry => entry.path === data.workspace.explorer.selected)
      const current = bulk ?? (primary ? [primary] : [])
      const entry = { path: item.path, directory: item.directory }
      if (event.shiftKey) {
        const from = visible.findIndex(entry => entry.path === anchor.current)
        const to = visible.findIndex(entry => entry.path === item.path)
        const range = from < 0 || to < 0 ? [entry] : visible.slice(Math.min(from, to), Math.max(from, to) + 1)
        setBulk(additive ? [...new Map([...current, ...range].map(entry => [entry.path, entry])).values()] : range)
        if (from < 0) anchor.current = item.path
      } else {
        anchor.current = item.path
        setBulk(current.some(entry => entry.path === item.path) ? current.filter(entry => entry.path !== item.path) : [...current, entry])
      }
      return
    }
    anchor.current = item.path
    setBulk(null)
    if (item.directory) { folder(item.path); return }
    select(item.path)
    attempt(openPath(item.path))
  }
  async function trashFiles(items: FileDescriptor[]) {
    if (moving || !items.length) return
    setMoving(true)
    setMoveFailures([])
    try {
      await settleEdits()
      const result = await api.request('moveToTrash', { items })
      setMoveFailures(result.failed)
      if (result.completed.length) toast(`Moved ${result.completed.length} ${result.completed.length === 1 ? 'item' : 'items'} to Trash.`)
    } finally { setMoving(false) }
  }
  function context(entry: Entry | FileDescriptor, event: MouseEvent) {
    event.preventDefault()
    select(entry.path)
    setMenu({ x: Math.max(4, Math.min(event.clientX, innerWidth - 252)), y: Math.max(4, Math.min(event.clientY, innerHeight - 490)), item: { path: entry.path, directory: entry.directory } })
  }
  async function openInPane(path: string) {
    if (!await openPath(path, 'pane')) setLimitOpen(path)
  }
  async function doForm(value: string) {
    if (!form) return
    const { type, item } = form
    if (type === 'folder') {
      const path = await api.request('createDir', { directory: item.path, name: value })
      selectionDirectories.add(path)
      chooseFolder(path)
      toast(msg('フォルダを作成しました'))
    } else if (type === 'rename') {
      const path = await api.request('rename', { ...item, name: value })
      select(path)
      toast(msg('名前を変更しました'))
    } else {
      const directoryTo = value === '.' || value === '/' ? root : value.startsWith('/') ? value : root + '/' + value.replace(/\/$/, '')
      const path = await api.request('move', { ...item, directoryTo })
      select(path)
      toast(msg('移動しました'))
    }
  }
  function menuAction(label: string, action: () => void, danger = false, disabled = false) {
    return <button type="button" role="menuitem" disabled={disabled} className={danger ? 'danger' : ''}
      onClick={() => { setMenu(null); action() }}>{label}</button>
  }
  const markerEntries = data.markers.filter(item => root && under(root, item.path))
  const selectedNotes = bulk?.filter(item => !item.directory && under(root, item.path) && fileType(item.path) === 'markdown').map(item => item.path) ?? []
  return <aside className="explorer" aria-label="Explorer" style={{ width: data.workspace.explorer.width }}>
    <header className="explorer-head">
      <h2>Explorer</h2>
      <IconButton label="New Note" onClick={() => attempt(newNote())}><FilePlus2 size={15} /></IconButton>
      <IconButton label="New from Template" onClick={() => setTemplates(true)}><Files size={15} /></IconButton>
      <IconButton label="New Folder" onClick={() => setForm({ type: 'folder', item: { path: scope, directory: true } })}><FolderPlus size={15} /></IconButton>
      <details className="anchored-menu explorer-import">
        <summary aria-label="Import" title="Import files or folders"><FolderOpen size={15} /></summary>
        <div className="inline-menu">
          <Button onClick={event => {
            event.currentTarget.closest('details')!.open = false
            attempt(importItems('files'))
          }}>Import Files…</Button>
          <Button onClick={event => {
            event.currentTarget.closest('details')!.open = false
            attempt(importItems('folder'))
          }}>Import Folder…</Button>
        </div>
      </details>
      <IconButton label="Open Terminal" onClick={() => attempt(terminal())}><Terminal size={15} /></IconButton>
      <details className="anchored-menu"><summary aria-label="Explorer options" title="Explorer options"><Ellipsis size={16} /></summary>
        <div className="inline-menu">
          <Button onClick={event => {
            event.currentTarget.closest('details')!.open = false
            attempt(exportFiles([], root))
          }}>{msg('メモ全体を書き出す')}</Button>
        </div>
      </details>
    </header>
    <div className="explorer-main">
      {markerEntries.length > 0 && <section className="bookmarks">
        <h3>Bookmarks</h3>
        {markerEntries.map(entry => <button type="button" className="tree-row marker-row" key={entry.path} title={entry.path}
          onClick={() => selectionDirectories.has(entry.path) ? chooseFolder(entry.path) : attempt(openPath(entry.path))}>
          {entry.pinned ? <Pin size={13} /> : <Star size={13} />}<span className="truncate">{basename(entry.path)}</span>
        </button>)}
      </section>}
      <div className="root-row">
        <button type="button" className="root-select" title="Select the top-level Notes folder" aria-pressed={!data.workspace.explorer.selected || data.workspace.explorer.selected === root}
          onClick={() => { setBulk(null); anchor.current = null; select(root) }}><FolderOpen size={15} /><strong>Notes</strong></button>
        {copy && <IconButton label="Paste into Notes" onClick={() =>
          attempt(api.request('duplicate', { ...copy, directoryTo: root }).then(() => toast(msg('コピーしました'))))}><ClipboardPaste size={14} /></IconButton>}
      </div>
      <div role="tree" aria-label="Notes and files" aria-multiselectable="true">
        <Tree directory={root} depth={0} onPress={press} onContext={context} bulk={bulk} moving={moving} onTrash={item => attempt(trashFiles([item]))} />
      </div>
    </div>
    {templates && <NoteTemplatesDialog directory={scope} close={() => setTemplates(false)} />}
    {moveFailures.length > 0 && <div className="tree-failures" role="alert">
      {moveFailures.map(({ key, message }) => <p key={key}><strong>{basename(key)}</strong> · {message}</p>)}
      <Button onClick={() => setMoveFailures([])}>Dismiss</Button>
    </div>}
    {!!bulk?.length && <div className="bulk-bar">
      <Button disabled={moving} onClick={() => attempt(trashFiles(bulk))}><Trash2 size={14} />Move {bulk.length} to Trash</Button>
      {selectedNotes.length > 0 && <Button onClick={() => attempt(exportFiles(selectedNotes))}>Export {selectedNotes.length} {selectedNotes.length === 1 ? 'note' : 'notes'}</Button>}
      <Button onClick={() => setBulk(null)}>Clear Selection</Button></div>}
    <footer className="explorer-foot">
      <Button onClick={() => ui.palette('search')}><Search size={15} />Search Notes</Button>
      <Button onClick={() => ui.trash(true)}><Trash2 size={15} />Trash</Button>
    </footer>
    {menu && <div ref={menuRef} role="menu" className="context-menu" style={{ left: menu.x, top: menu.y }}>
      {menu.item.directory ? <>
        {menuAction(msg('このフォルダにメモを作成'), () => attempt(newNote(menu.item.path)))}
        {menuAction(msg('サブフォルダを作成'), () => setForm({ type: 'folder', item: menu.item }))}
      </> : <>
        {menuAction(msg('現在のペインで開く'), () => attempt(openPath(menu.item.path)))}
        {menuAction(msg('新規ペインで開く'), () => attempt(openInPane(menu.item.path)))}
        {menuAction(msg('新規タブで開く'), () => attempt(openPath(menu.item.path, 'tab')))}
        {menuAction(msg('新規ウィンドウで開く'), () => attempt(api.request('newWindow', { file: menu.item.path })))}
      </>}
      <hr />
      {menuAction(msg('名前を変更'), () => setForm({ type: 'rename', item: menu.item }))}
      {menuAction(msg('複製'), () => attempt(api.request('duplicate', { ...menu.item, directoryTo: null }).then(path => { select(path); toast(msg('複製しました')) })))}
      {menuAction(msg('移動'), () => setForm({ type: 'move', item: menu.item }))}
      {menuAction(msg('コピー'), () => setCopy(menu.item))}
      {copy && menu.item.directory && menuAction(msg('貼り付け'), () => attempt(api.request('duplicate', { ...copy, directoryTo: menu.item.path }).then(() => toast(msg('コピーしました')))))}
      {menuAction(msg('ファイルパスをコピー'), () => attempt(api.request('copy', { text: menu.item.path })))}
      {menuAction(msg('Finderで表示'), () => attempt(api.request('showFile', { path: menu.item.path })))}
      <hr />
      {menuAction(markerEntries.find(item => item.path === menu.item.path)?.favorite ? msg('お気に入りから外す') : msg('お気に入りに追加'),
        () => attempt(api.request('marker', { path: menu.item.path, kind: 'favorite' })))}
      {menuAction(markerEntries.find(item => item.path === menu.item.path)?.pinned ? msg('ピン留めを外す') : msg('ピン留め'),
        () => attempt(api.request('marker', { path: menu.item.path, kind: 'pinned' })))}
      {(menu.item.directory || fileType(menu.item.path) === 'markdown') && menuAction(msg('Markdownとして書き出し'),
        () => attempt(menu.item.directory ? exportFiles([], menu.item.path) : exportFiles([menu.item.path])))}
      {menuAction(msg('削除'), () => attempt(api.request('remove', menu.item).then(ok => { if (ok) toast(msg('削除しました')) })), true)}
    </div>}
    {form && <Prompt label={form.type === 'folder' ? msg('新しいフォルダ名') : form.type === 'move' ? msg('移動先のフォルダ（相対パス）') : msg('新しい名前')}
      value={form.type === 'rename' ? basename(form.item.path) : form.type === 'move' ? root && parent(form.item.path) !== root ? parent(form.item.path).slice(root.length + 1) : '.' : ''}
      submit={value => attempt(doForm(value))} close={() => setForm(null)} />}
    {limitOpen && <Prompt label={msg('{0}ペインを使用中です。新規タブで開く', activeTab().panes.length)} value={basename(limitOpen)}
      submit={() => attempt(openPath(limitOpen, 'tab'))} close={() => setLimitOpen(null)} />}
  </aside>
}
export function ExplorerDivider() {
  function resize(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const width = Math.min(560, Math.max(160, event.clientX))
    mutate(workspace => ({ ...workspace, explorer: { ...workspace.explorer, width } }))
  }
  return <div role="separator" aria-label="Explorer width" aria-orientation="vertical" tabIndex={0} className="explorer-divider"
    onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId) }}
    onPointerMove={resize} onPointerUp={resize} onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      const delta = event.key === 'ArrowRight' ? 12 : -12
      mutate(workspace => ({ ...workspace, explorer: { ...workspace.explorer,
        width: Math.max(160, Math.min(560, workspace.explorer.width + delta)) } }))
    }} />
}
