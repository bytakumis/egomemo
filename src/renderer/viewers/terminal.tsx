import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Copy, Eraser, Pencil } from 'lucide-react'
import type { Pane, Settings, TerminalChunk } from '../../shared/model'
import { api } from '../api'
import { msg, attempt, paneUpdate } from '../store'
import { IconButton, Prompt, Unavailable } from '../ui'

export default function TerminalView({ pane, settings }: { pane: Pane; settings: Settings }) {
  const root = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [error, setError] = useState('')
  const [exited, setExited] = useState(false)
  const [rename, setRename] = useState(false)
  const content = pane.content.kind === 'terminal' ? pane.content : null
  const id = pane.id
  const cwd = content?.cwd ?? null
  const shell = content?.shell ?? 'default'
  useEffect(() => {
    const host = root.current!
    const term = new Terminal({ allowProposedApi: false, scrollback: settingsRef.current.terminalScrollback,
      fontSize: settingsRef.current.terminalSize, fontFamily: settingsRef.current.terminalFont + ', monospace',
      cursorStyle: settingsRef.current.terminalCursor, cursorBlink: true,
      theme: settingsRef.current.terminalTheme === 'dark' ? { background: '#131519', foreground: '#d4d8e0', cursor: '#82aaff' }
        : { background: '#f4f6fa', foreground: '#272d3b', cursor: '#315cb7' } })
    terminal.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    fit.fit()
    let offset = 0
    let active = true
    let started = false
    const backlog: TerminalChunk[] = []
    const apply = ({ offset: from, data }: TerminalChunk) => {
      if (from + data.length <= offset) return
      term.write(data.slice(Math.max(0, offset - from)))
      offset = from + data.length
    }
    const stopOutput = api.on('terminalData', chunk => {
      if (chunk.id !== id) return
      if (started) apply(chunk)
      else backlog.push(chunk)
    })
    const stopExit = api.on('terminalExit', target => { if (target === id) setExited(true) })
    const input = term.onData(data => { if (started) api.terminalInput(id, data) })
    term.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && (event.metaKey || (event.ctrlKey && event.shiftKey))
          && event.key.toLowerCase() === 'c' && term.hasSelection()) {
        event.preventDefault()
        attempt(api.request('copy', { text: term.getSelection() }))
        return false
      }
      return true
    })
    const resize = new ResizeObserver(() => {
      fit.fit()
      if (started && term.cols > 1 && term.rows > 0) attempt(api.request('terminalResize', { id, cols: Math.min(800, term.cols), rows: Math.min(500, term.rows) }))
    })
    resize.observe(host)
    void api.request('terminalStart', { id, cwd, shell, cols: Math.min(800, Math.max(2, term.cols)), rows: Math.min(500, Math.max(1, term.rows)) })
      .then(snapshot => {
        if (!active) return
        started = true
        offset = snapshot.offset
        if (snapshot.buffer) term.write(snapshot.buffer)
        for (const chunk of backlog.splice(0)) apply(chunk)
        setExited(snapshot.exited)
        const focus = host.closest('[data-active-pane="true"]')
        if (focus) term.focus()
      }).catch(error => { if (active) setError(error.message) })
    return () => {
      active = false; resize.disconnect(); stopOutput(); stopExit(); input.dispose(); term.dispose(); terminal.current = null
    }
  }, [id, cwd, shell])
  useEffect(() => {
    if (!terminal.current) return
    terminal.current.options.fontSize = settings.terminalSize
    terminal.current.options.fontFamily = settings.terminalFont + ', monospace'
    terminal.current.options.cursorStyle = settings.terminalCursor
    terminal.current.options.scrollback = settings.terminalScrollback
    terminal.current.options.theme = settings.terminalTheme === 'dark' ? { background: '#131519', foreground: '#d4d8e0', cursor: '#82aaff' }
      : { background: '#f4f6fa', foreground: '#272d3b', cursor: '#315cb7' }
  }, [settings])
  return <div className="terminal-view">
    <div className="viewer-tools"><span className="terminal-directory" title={cwd ?? 'Home'}>{cwd ?? 'Home'}</span><span className="flex-1" />
      {exited && <span>Exited</span>}
      <IconButton label={msg('ターミナル名を変更')} onClick={() => setRename(true)}><Pencil size={13} /></IconButton>
      <IconButton label={msg('選択範囲をコピー')} onClick={() => attempt(api.request('copy', { text: terminal.current?.getSelection() ?? '' }))}><Copy size={13} /></IconButton>
      <IconButton label={msg('ターミナル表示をクリア')} onClick={() => terminal.current?.clear()}><Eraser size={13} /></IconButton>
    </div>
    {error && <Unavailable title="Unable to start terminal" detail={error} />}
    <div ref={root} className="terminal-host" data-pty-input={id} aria-label="Terminal pane" />
    {rename && <Prompt label={msg('ターミナル名')} value={content?.title} close={() => setRename(false)} submit={title => {
      paneUpdate(id, current => current.content.kind === 'terminal' ? { ...current, content: { ...current.content, title } } : current)
    }} />}
  </div>
}
