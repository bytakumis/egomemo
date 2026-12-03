import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import Fuse from 'fuse.js'
import { FileSearch, Search, TerminalSquare, TextSearch } from 'lucide-react'
import { basename, isText, parent, under, type Entry, type FindHit } from '../shared/model'
import { api } from './api'
import { attempt, chooseFolder, directoryForSelection, openPath, ui, useApp } from './store'
import { commandPriority, execute, type Command } from './commands'
import { useDebounce } from './markdown-view'
import { Button, Dialog, FileIcon } from './ui'

type Result = { id: string; run: (tab: boolean) => void; disabled?: boolean; label: string; path?: string; directory?: boolean; detail?: string; shortcut?: string }
function pathLabel(root: string | null, path: string) { return root && under(root, path) ? path.slice(root.length + 1) : path }

export function Palette({ kind, commands }: { kind: 'commands' | 'files'; commands: Command[] }) {
  const data = useApp(state => state.model!)
  const epoch = useApp(state => state.tree)
  const [entries, setEntries] = useState<Entry[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(kind === 'files')
  useEffect(() => {
    if (kind !== 'files') return
    let active = true
    void api.request('files', null).then(value => { if (active) { setEntries(value); setError(''); setLoading(false) } })
      .catch(error => { if (active) { setLoading(false); setError(error.message.replace(/^.*Error: /, '')) } })
    return () => { active = false }
  }, [kind, data.root, epoch])
  const files = useMemo(() => {
    const known = new Set(entries.map(entry => entry.path))
    const list = [...entries, ...data.recent.filter(path => !known.has(path)).map(path => ({ path, name: basename(path), directory: false }))]
      .map(entry => ({ ...entry, nested: pathLabel(data.root, entry.path) }))
    return { list, index: new Fuse(list, { keys: [{ name: 'name', weight: 3 }, 'nested'], includeScore: true, threshold: 0.42, ignoreLocation: true }) }
  }, [data.recent, data.root, entries])
  let result: Result[]
  if (kind === 'commands') {
    const ranked = query.trim() ? new Fuse(commands, { keys: ['label', 'keywords'], threshold: 0.38, ignoreLocation: true })
      .search(query.trim()).map(item => item.item) : [...commands].sort((a, b) => commandPriority(a.id) - commandPriority(b.id))
    result = ranked.map(command => ({ ...command, run: () => { ui.palette(null); execute(command) } }))
  } else {
    const ext = /(?:^|\s)(?:ext:|\.)((?:[\w-]{1,12}))(?=\s|$)/i.exec(query)
    const term = ext ? query.replace(ext[0], ' ').trim() : query.trim()
    const recent = new Map(data.recent.map((path, index) => [path, index]))
    const ranked = term ? files.index.search(term, { limit: 180 }).map(item => item.item)
      : [...files.list].sort((a, b) => (recent.get(a.path) ?? 1000) - (recent.get(b.path) ?? 1000))
    result = ranked.filter(entry => !ext || !entry.directory && entry.name.toLowerCase().endsWith('.' + ext[1].toLowerCase()))
      .slice(0, 100).map(entry => ({
        id: entry.path, label: entry.name, path: entry.path, directory: entry.directory,
        detail: entry.nested, run: tab => {
          ui.palette(null)
          if (entry.directory) chooseFolder(entry.path)
          else attempt(openPath(entry.path, tab ? 'tab' : 'current'))
        },
      }))
  }
  const next = (delta: number) => {
    if (!result.length) return
    let index = selected
    for (let i = 0; i < result.length; i++) {
      index = (index + delta + result.length) % result.length
      if (!result[index].disabled) break
    }
    setSelected(index)
    requestAnimationFrame(() => document.getElementById('palette-item-' + index)?.scrollIntoView({ block: 'nearest' }))
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); next(event.key === 'ArrowDown' ? 1 : -1) }
    if (event.key === 'Enter') {
      event.preventDefault()
      const entry = result[Math.min(selected, result.length - 1)]
      if (entry && !entry.disabled) entry.run(event.metaKey || event.ctrlKey)
    }
  }
  const label = kind === 'commands' ? 'Command Palette' : 'Find Files'
  return <Dialog label={label} close={() => ui.palette(null)} className="palette-dialog">
    <div className="palette-field">{kind === 'commands' ? <TerminalSquare size={18} /> : <FileSearch size={18} />}
      <input autoFocus aria-label={label} placeholder={kind === 'commands' ? 'Search commands…' : 'Search by name or path…'}
        value={query} onChange={event => { setQuery(event.target.value); setSelected(0) }} onKeyDown={key}
        aria-controls="palette-results" aria-activedescendant={result.length ? 'palette-item-' + Math.min(result.length - 1, selected) : undefined} />
      <kbd>Esc</kbd>
    </div>
    <div className="palette-results" id="palette-results">
      {result.length ? result.map((entry, index) => <button type="button" key={entry.id} id={'palette-item-' + index}
        className="result-row" aria-current={index === selected} disabled={entry.disabled} onMouseMove={() => setSelected(index)}
        onClick={event => entry.run(event.metaKey || event.ctrlKey)}>
        {entry.path && <FileIcon path={entry.path} directory={entry.directory} />}<span>{entry.label}</span>
        {entry.detail && <small title={entry.path}>{entry.detail}</small>}
        {entry.shortcut && <kbd>{entry.shortcut}</kbd>}
      </button>) : <p className="palette-empty">{error || (loading ? 'Loading files…' : 'No matches')}</p>}
    </div>
    <div className="palette-help"><kbd>↑ ↓</kbd> Select <kbd>↵</kbd> {kind === 'files' ? 'Open' : 'Run'}{kind === 'files' && <><kbd>⌘↵</kbd> Open in New Tab</>}</div>
  </Dialog>
}

export function SearchPalette() {
  const { root } = useApp(state => state.model!)
  const [query, change] = useState('')
  const [sensitive, setSensitive] = useState(false)
  const [exact, setExact] = useState(false)
  const [regex, setRegex] = useState(false)
  const [extension, setExtension] = useState('')
  const [directory, setDirectory] = useState<string | null>(null)
  const [hits, setHits] = useState<FindHit[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const term = useDebounce(query.trim(), 200)
  useEffect(() => {
    if (!term) { setHits([]); setError(''); setSearching(false); return }
    let active = true
    setSearching(true)
    setError('')
    void api.request('search', { query: term, directory, extension, sensitive, exact, regex }).then(items => {
      if (active) { setHits(items); setSearching(false) }
    }).catch(error => {
      if (active) { setHits([]); setSearching(false); setError(error.message.replace(/^.*Error: /, '')) }
    })
    return () => { active = false }
  }, [term, root, directory, extension, sensitive, exact, regex])
  const grouped = Map.groupBy(hits, hit => hit.path)
  async function show(hit: FindHit, tab: boolean) {
    ui.palette(null)
    await openPath(hit.path, tab ? 'tab' : 'current', hit.line && isText(hit.path) ? 'source' : undefined, hit.line)
  }
  return <Dialog label="Search Notes" close={() => ui.palette(null)} className="search-dialog">
    <div className="palette-field"><Search size={16} /><input autoFocus aria-label="Search query" value={query}
      placeholder="Search file names and contents" maxLength={256} onChange={event => change(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && hits[0]) attempt(show(hits[0], event.metaKey)) }} /></div>
    <div className="search-options">
      <Button aria-pressed={sensitive} onClick={() => setSensitive(!sensitive)}>Match Case</Button>
      <Button aria-pressed={exact} onClick={() => setExact(!exact)}>Whole Word</Button>
      <Button aria-pressed={regex} onClick={() => setRegex(!regex)}>Regex</Button>
      <Button aria-pressed={!!directory} onClick={() => setDirectory(directory ? null : directoryForSelection())}>
        {directory ? (directory === root ? 'Notes' : basename(directory)) : 'Selected Folder'}</Button>
      <input className="search-extension" aria-label="Filter by Extension" placeholder="Extension" maxLength={18} value={extension} onChange={event => setExtension(event.target.value)} />
    </div>
    <div className="search-results">
      {error ? <p role="alert" className="palette-empty danger">{error}</p>
        : !hits.length ? <p className="palette-empty">{searching ? 'Searching…' : term ? 'No matches' : 'Enter a search query'}</p>
          : [...grouped].map(([path, entries]) => <section key={path} className="hit-group">
            <h3><FileIcon path={path} />{basename(path)}<small>{pathLabel(root, parent(path))}</small></h3>
            {entries.map(hit => <button type="button" className="hit" key={hit.line} onClick={event => attempt(show(hit, event.metaKey))}>
              <span>{hit.line || <TextSearch size={13} />}</span>
              <span>{hit.text.slice(0, hit.from)}<mark>{hit.text.slice(hit.from, hit.to)}</mark>{hit.text.slice(hit.to)}</span>
            </button>)}
          </section>)}
    </div>
    <div className="palette-help" aria-live="polite">{hits.length} results{searching ? ' · Searching' : ''}{hits.length === 300 ? ' · First 300' : ''}</div>
  </Dialog>
}
