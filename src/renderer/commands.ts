import { api } from './api'
import { activePane, activeTab, attempt, copyTab, directoryForSelection, endPane, endTab, exportFiles, live, markdownPath,
  modeFor, model, moveWindow, newNote, newTab, importItems, renameTab, restoreTab, save, split, switchTab,
  terminal, toast, toggleExplorer, togglePreview, ui, zoomPane, edit } from './store'
import { fileType, MAX_PANES } from '../shared/model'
import { shortcutId } from '../shared/shortcuts'
import { findEvent, keyIsComposing, mermaidInsertEvent } from './scroll'

export type PromptAction = { label: string; value?: string; submit: (value: string) => void }
export type Command = { id: string; label: string; keywords: string; shortcut?: string; disabled?: boolean; run: () => void }
const recency: string[] = []
export const commandPriority = (id: string) => {
  const rank = recency.indexOf(id)
  return rank < 0 ? 100 : rank
}
export function createCommands(prompt: (action: PromptAction) => void): Command[] {
  const tab = activeTab()
  const pane = activePane(tab)
  const { workspace, settings } = model()
  const file = pane.content.kind === 'file' ? pane.content : null
  const path = file?.path
  const md = markdownPath(pane)
  const format = path && fileType(path)
  const atLimit = tab.panes.length >= MAX_PANES
  const cycle = (delta: number) => {
    const index = workspace.tabs.indexOf(tab)
    attempt(switchTab(workspace.tabs[(index + delta + workspace.tabs.length) % workspace.tabs.length].id))
  }
  const changeSize = (delta: number) => {
    if (pane.content.kind === 'terminal') {
      const terminalSize = Math.min(36, Math.max(9, settings.terminalSize + delta))
      attempt(api.request('settings', { ...settings, terminalSize }))
    } else {
      const editorSize = Math.min(40, Math.max(10, settings.editorSize + delta))
      attempt(api.request('settings', { ...settings, editorSize }))
    }
  }
  const json = (pretty: boolean) => {
    if (!path) return
    const current = live().documents[path]
    if (!current) return
    try {
      const value = JSON.parse(current.content.replace(/^\uFEFF/, ''))
      const ending = current.content.includes('\r\n') ? '\r\n' : '\n'
      const next = JSON.stringify(value, null, pretty ? settings.tabSize : undefined).replace(/\n/g, ending)
      edit(path, (current.content.startsWith('\uFEFF') ? '\uFEFF' : '') + next + (pretty ? ending : ''), current.revision)
    } catch (error) { toast((error as Error).message) }
  }
  return [
    { id: 'new-note', label: 'New Note', keywords: 'new note create', shortcut: '⌘N', run: () => attempt(newNote()) },
    { id: 'new-dir', label: 'New Folder', keywords: 'new folder mkdir', run: () => {
      const directory = directoryForSelection()
      prompt({ label: '新しいフォルダ名', submit: name => attempt(api.request('createDir', { directory, name }).then(() => toast('フォルダを作成しました'))) })
    } },
    { id: 'new-tab', label: 'New Tab', keywords: 'new workspace tab', shortcut: '⌘T', run: newTab },
    { id: 'close-tab', label: '現在のタブを閉じる', keywords: 'close workspace tab', shortcut: '⌘W', run: () => attempt(endTab(tab.id)) },
    { id: 'copy-tab', label: 'ワークスペースタブを複製', keywords: 'duplicate workspace tab', run: () => copyTab(tab.id) },
    { id: 'rename-tab', label: 'ワークスペースタブの名前を変更', keywords: 'rename workspace tab',
      run: () => prompt({ label: 'タブ名', value: tab.title, submit: title => renameTab(tab.id, title) }) },
    { id: 'move-tab', label: 'タブを独立ウィンドウへ移動', keywords: 'move detach transfer workspace tab', run: () => attempt(moveWindow(tab.id, null)) },
    { id: 'restore-tab', label: '閉じたタブを復元', keywords: 'restore reopen workspace tab', shortcut: '⇧⌘T', disabled: !workspace.closed.length, run: restoreTab },
    { id: 'next-tab', label: '次のタブ', keywords: 'next workspace tab', shortcut: '⌃Tab', run: () => cycle(1) },
    { id: 'prev-tab', label: '前のタブ', keywords: 'previous workspace tab', shortcut: '⌃⇧Tab', run: () => cycle(-1) },
    { id: 'new-window', label: 'New Window', keywords: 'new window', shortcut: '⇧⌘N', run: () => attempt(api.request('newWindow', { file: null })) },
    { id: 'close-window', label: 'ウィンドウを閉じる', keywords: 'close window', shortcut: '⇧⌘W', run: () => attempt(api.request('closeWindow', null)) },
    { id: 'file', label: 'Import Files', keywords: 'open file import ファイルを取り込む', shortcut: '⌘O', run: () => attempt(importItems('files')) },
    { id: 'folder', label: 'Import Folder', keywords: 'open folder フォルダを取り込む', shortcut: '⇧⌘O', run: () => attempt(importItems('folder')) },
    { id: 'save', label: '保存', keywords: 'save write flush', shortcut: '⌘S', run: () => attempt(save().then(ok => { if (!ok) toast('保存できないファイルを確認してください') })) },
    { id: 'export', label: 'Markdown書き出し', keywords: 'export markdown md', shortcut: '⇧⌘E', disabled: !md, run: () => { if (md) attempt(exportFiles([md])) } },
    { id: 'copy-md', label: 'Markdownをコピー', keywords: 'copy markdown clipboard', disabled: !md,
      run: () => { if (md) attempt(api.request('copy', { text: live().documents[md]?.content ?? '' })) } },
    { id: 'source', label: 'ソースモード', keywords: 'source edit mode', disabled: !path || ['image', 'html', 'pdf', 'unsupported'].includes(format || ''),
      run: () => attempt(modeFor(pane.id, 'source')) },
    { id: 'rich', label: 'リッチテキストモード', keywords: 'rich format wysiwyg mode', disabled: !md, run: () => attempt(modeFor(pane.id, 'rich')) },
    { id: 'preview', label: 'プレビューを切り替え', keywords: 'toggle markdown preview mode', shortcut: '⇧⌘V',
      disabled: !md && format !== 'mermaid' && format !== 'svg', run: () => attempt(togglePreview(pane.id)) },
    { id: 'insert-mermaid', label: 'Insert Mermaid Block', keywords: 'diagram markdown fenced code マーメイド 図', shortcut: '⇧⌘M',
      disabled: !md || !file || !['rich', 'source'].includes(file.mode) || !live().documents[md],
      run: () => window.dispatchEvent(new CustomEvent(mermaidInsertEvent, { detail: pane.id })) },
    { id: 'split-h', label: '左右分割', keywords: 'split horizontal right columns', shortcut: '⌘\\', disabled: atLimit, run: () => split(pane.id, 'right') },
    { id: 'split-v', label: '上下分割', keywords: 'split vertical down rows', shortcut: '⇧⌘\\', disabled: atLimit, run: () => split(pane.id, 'bottom') },
    { id: 'zoom', label: 'ペインの最大化を切り替え', keywords: 'maximize restore zoom pane', run: () => zoomPane(pane.id) },
    { id: 'close-pane', label: 'ペインを閉じる', keywords: 'close pane', run: () => attempt(endPane(pane.id)) },
    { id: 'terminal', label: 'Open Terminal', keywords: 'open terminal shell pty', shortcut: '⌃ Backtick', run: () => attempt(terminal()) },
    { id: 'terminal-home', label: 'ホームでターミナルを開く', keywords: 'terminal home zsh', run: () => attempt(terminal('home', 'zsh')) },
    { id: 'terminal-choose', label: '作業フォルダを選んでターミナルを開く', keywords: 'terminal choose cwd', run: () => attempt(terminal('choose')) },
    { id: 'terminal-bash', label: 'bash ターミナルを開く', keywords: 'terminal bash', run: () => attempt(terminal(undefined, 'bash')) },
    { id: 'explorer', label: 'Toggle Explorer', keywords: 'toggle explorer sidebar', shortcut: '⌘B', run: toggleExplorer },
    { id: 'quick', label: 'Find Files', keywords: 'quick open files search', shortcut: '⌘P', run: () => ui.palette('files') },
    { id: 'commands', label: 'Command Palette', keywords: 'command palette', shortcut: '⇧⌘P', run: () => ui.palette('commands') },
    { id: 'find', label: 'ペイン内検索', keywords: 'find in panel', shortcut: '⌘F', run: () => {
      if (file && ['source', 'rich', 'structure'].includes(file.mode) || format === 'pdf') {
        window.dispatchEvent(new CustomEvent(findEvent, { detail: pane.id }))
      } else if (path) prompt({ label: 'ペイン内検索', submit: text => {
        const found = (window as Window & { find?: (text: string) => boolean }).find?.(text)
        if (!found) toast('一致する文字がありません')
      } })
    } },
    { id: 'search', label: '全文検索', keywords: 'full text workspace search', shortcut: '⇧⌘F', run: () => ui.palette('search') },
    { id: 'json-pretty', label: 'JSON整形', keywords: 'json format pretty', disabled: format !== 'json', run: () => json(true) },
    { id: 'json-minify', label: 'JSON圧縮', keywords: 'json compress minify', disabled: format !== 'json', run: () => json(false) },
    { id: 'settings', label: '設定を開く', keywords: 'settings preferences', shortcut: '⌘,', run: () => ui.settings(true) },
    { id: 'finder', label: 'Finderで表示', keywords: 'reveal finder file location', disabled: !path,
      run: () => { if (path) attempt(api.request('showFile', { path })) } },
    { id: 'trash', label: 'ゴミ箱を開く', keywords: 'show trash restore', run: () => ui.trash(true) },
    { id: 'recovery', label: '復旧データを確認', keywords: 'recovery drafts', run: () => ui.drafts(true) },
    { id: 'larger', label: 'フォントを拡大', keywords: 'increase font zoom', shortcut: '⌘+', run: () => changeSize(1) },
    { id: 'smaller', label: 'フォントを縮小', keywords: 'decrease font zoom', shortcut: '⌘−', run: () => changeSize(-1) },
  ]
}
export function execute(command: Command | undefined) {
  if (!command || command.disabled) return
  const index = recency.indexOf(command.id)
  if (index >= 0) recency.splice(index, 1)
  recency.unshift(command.id)
  command.run()
}
export function checkKey(event: KeyboardEvent, prompt: (action: PromptAction) => void) {
  if (event.defaultPrevented || keyIsComposing(event) || !live().model || document.querySelector('dialog[open]')) return
  const mac = /mac/i.test(navigator.platform)
  const id = shortcutId({
    key: event.key, code: event.code, control: event.ctrlKey, command: mac ? event.metaKey : event.ctrlKey,
    shift: event.shiftKey, alt: event.altKey,
    linuxTerminal: !mac && (event.target instanceof Element && !!event.target.closest('[data-pty-input]')),
  })
  if (!id) return
  const command = createCommands(prompt).find(command => command.id === id)
  if (!command || (id === 'insert-mermaid' && command.disabled)) return
  event.preventDefault(); event.stopPropagation()
  if (id !== 'insert-mermaid' || !event.repeat) execute(command)
}
