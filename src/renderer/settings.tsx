import { useEffect, useState } from 'react'
import { FolderOpen, RotateCcw } from 'lucide-react'
import { translate } from '../shared/localization'
import { basename, defaultSettings, settingsSchema, type Settings, type TrashItem } from '../shared/model'
import { guides } from '../shared/welcome'
import type { BatchResult, Recovery } from '../shared/ipc'
import { api } from './api'
import { language, msg, accept, attempt, failure, openPath, toast, ui, useApp } from './store'
import { appearance } from './theme'
import { TemplateSettings } from './note-tools'
import { Button, Dialog, FileIcon } from './ui'

const groups = ['一般', 'エディタ', 'テンプレート', '外観', 'ターミナル', '書き出し', '使い方'] as const
type Bool = { [K in keyof Settings]-?: Settings[K] extends boolean ? K : never }[keyof Settings]
type Numeric = { [K in keyof Settings]-?: Settings[K] extends number ? K : never }[keyof Settings]
export function SettingsDialog({ systemDark }: { systemDark: boolean }) {
  const model = useApp(state => state.model!)
  const [draft, set] = useState(model.settings)
  const language = model.settings.language
  const [section, show] = useState<typeof groups[number]>('一般')
  const [error, setError] = useState('')
  const sample = appearance(draft, systemDark)
  const chooseTheme = (theme: Settings['theme']) => set(previous => ({ ...previous, theme, accent: defaultSettings.accent, themeColors: undefined }))
  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => set(previous => ({ ...previous, [key]: value }))
  const flag = (key: Bool, label: string) => <label className="setting-row"><span>{label}</span>
    <input type="checkbox" checked={draft[key]} onChange={event => update(key, event.target.checked)} /></label>
  const num = (key: Numeric, label: string, min: number, max: number, step = 1) => <label className="setting-row"><span>{label}</span>
    <input type="number" min={min} max={max} step={step} value={draft[key]} onChange={event => update(key, Number(event.target.value))} /></label>
  const text = (key: 'noteName' | 'editorFont' | 'uiFont' | 'terminalFont', label: string, hint?: string) =>
    <label className="setting-row"><span>{label}</span><input maxLength={140} value={draft[key]} placeholder={hint} required={key === 'noteName'}
      onChange={event => update(key, event.target.value)} /></label>
  const options = <K extends keyof Settings>(key: K, label: string, options: readonly (readonly [Settings[K], string])[]) =>
    <label className="setting-row"><span>{label}</span><select aria-label={label} value={String(draft[key] ?? '')}
      onChange={event => update(key, (event.target.value || null) as Settings[K])}>
      {options.map(([value, text]) => <option value={String(value ?? '')} key={String(value)}>{text}</option>)}
    </select></label>
  async function remember(clear: boolean) {
    const value = await api.request('chooseExport', { clear })
    if (value) update('exportDirectory', value.exportDirectory)
  }
  async function save() {
    const next = settingsSchema.safeParse(draft)
    if (!next.success) { setError(msg('設定値を確認してください') + ' ' + next.error.issues.map(issue => issue.path.join('.')).join(language === 'ja' ? '、' : ', ')); return }
    try { await api.request('settings', next.data); ui.settings(false); toast(translate(next.data.language, '設定を保存しました')) }
    catch (error) { setError((error as Error).message.replace(/^.*Error: /, '')) }
  }
  return <Dialog label={msg('設定')} close={() => ui.settings(false)} className="settings-dialog">
    <form onSubmit={event => { event.preventDefault(); attempt(save()) }}>
      <div className="settings-grid">
        <nav aria-label={msg('設定カテゴリ')}>{groups.map(group => <Button aria-current={group === section} key={group} onClick={() => show(group)}>{msg(group)}</Button>)}</nav>
        <div className="settings-content">
          <h3>{msg(section)}</h3>
          {section === '使い方' && <div className="help-guide">
            <p>{msg('egomemo は、メモを書きながら、となりで資料も読めるメモ帳です。')}</p>
            <ol>{guides[language].map(([title, description]) => <li key={title}><h4>{title}</h4><p>{description}</p></li>)}</ol>
            {/mac/i.test(navigator.platform) && <details className="help-margin-note">
              <summary>{msg('余白のメモ')}</summary>
              {language === 'en' ? <>
                <p><code>⌃ ⌥ ⇧ ⌘</code>. Bring all four together, then add <code>J</code>.</p>
                <p>When the five windows open, type anything. To start the show, add the first symbol to <code>Enter</code>.</p>
              </> : <>
                <p><code>⌃ ⌥ ⇧ ⌘</code>。四つそろったら、最後の一文字は <code>J</code>。</p>
                <p>五つの窓が開いたら、好きなだけ書いていい。走らせるときだけ、最初の記号を <code>Enter</code> に添えて。</p>
              </>}
            </details>}
          </div>}
          {section === '一般' && <>
            {options('language', msg('言語'), [['ja', '日本語'], ['en', 'English']])}
            {text('noteName', msg('新規メモの初期名'))}
            {flag('restoreSession', msg('起動時に作業状態を復元'))}{flag('confirmDelete', msg('削除時に確認'))}{flag('useTrash', msg('ゴミ箱を使用'))}
          </>}
          {section === 'エディタ' && <>
            {options('mode', msg('既定の編集モード'), [['source', msg('ソース')], ['rich', msg('リッチテキスト')], ['preview', msg('プレビュー')]])}
            {text('editorFont', msg('エディタフォント'))}{num('editorSize', msg('文字サイズ'), 10, 40)}{num('lineHeight', msg('行間'), 1, 2.5, 0.05)}{num('tabSize', msg('タブ幅'), 1, 8)}
            {flag('lineNumbers', msg('行番号を表示'))}{flag('wrap', msg('長い行を折り返す'))}{flag('autoIndent', msg('自動インデント'))}
            {flag('autosave', msg('入力を停止すると自動保存'))}{num('autosaveMs', msg('自動保存間隔（ms）'), 200, 5000, 50)}
          </>}
          {section === 'テンプレート' && <TemplateSettings templates={draft.noteTemplates ?? []} onChange={value => update('noteTemplates', value)} />}
          {section === '外観' && <>
            <label className="setting-row"><span>{msg('テーマ')}</span><select aria-label={msg('テーマ')} value={draft.theme} onChange={event => chooseTheme(event.target.value as Settings['theme'])}>
              <option value="dark">{msg('ダーク')}</option><option value="light">{msg('ライト')}</option><option value="system">{msg('システム設定')}</option>
              <option value="paper">Paper</option><option value="pine">Pine</option><option value="midnight">Midnight</option>
            </select></label>
            {([['accent', msg('アクセントカラー'), sample.requestedAccent], ['background', msg('背景色'), sample.background],
              ['text', msg('文字色'), sample.requestedText]] as const).map(([key, label, value]) => <label className="setting-row" key={key}>
              <span>{label}</span><span className="theme-color"><code>{value}</code><input type="color" aria-label={label} value={value}
                onChange={event => update('themeColors', { ...draft.themeColors, [key]: event.target.value })} /></span>
            </label>)}
            <section className="theme-preview" aria-label={msg('テーマのプレビュー')} style={sample.style}>
              <header><strong>{msg('プレビュー')}</strong><span>Untitled.md</span><span className="theme-preview-accent">●</span></header>
              <div className="theme-preview-body"><aside><FileIcon path="Untitled.md" />Untitled.md</aside>
                <div><strong>{msg('メモの見出し')}</strong><p>{msg('本文と')} <u className="theme-preview-accent">{msg('リンク')}</u></p></div></div>
              <footer><span className="state-saved">{msg('✓ 保存済み')}</span><span className="state-external">{msg('注意')}</span><span className="state-error">{msg('エラー')}</span></footer>
            </section>
            {sample.adjusted && <p className="theme-contrast" role="status">{msg('コントラストを確保するため、表示色を調整しています。')}</p>}
            <Button onClick={() => chooseTheme(defaultSettings.theme)}><RotateCcw size={14} />{msg('テーマを既定値に戻す')}</Button>
            {options('density', msg('表示密度'), [['compact', msg('コンパクト')], ['comfortable', msg('ゆとり')]])}
            {flag('explorerVisible', msg('新しいウィンドウでエクスプローラーを表示'))}{flag('statusVisible', msg('ステータスバーを表示'))}{text('uiFont', msg('UIフォント'), msg('システムフォント'))}
          </>}
          {section === 'ターミナル' && <>
            {options('shell', msg('既定のシェル'), [['default', msg('OS 設定')], ['zsh', 'zsh'], ['bash', 'bash']])}
            {options('terminalDir', msg('作業ディレクトリ'), [['root', msg('メモフォルダ')], ['home', msg('ホーム')], ['selected', msg('選択フォルダ')], ['choose', msg('毎回選択')]])}
            {text('terminalFont', msg('フォント'))}{num('terminalSize', msg('文字サイズ'), 9, 36)}
            {options('terminalCursor', msg('カーソル形状'), [['bar', msg('縦線')], ['block', msg('ブロック')], ['underline', msg('下線')]])}
            {num('terminalScrollback', msg('スクロールバック行数'), 100, 20000, 100)}
            {options('terminalTheme', msg('配色'), [['dark', msg('ダーク')], ['light', msg('ライト')]])}
          </>}
          {section === '書き出し' && <>
            <div className="setting-row"><span>{msg('既定の保存先')}</span><div className="setting-directory">
              <small title={draft.exportDirectory ?? undefined}>{draft.exportDirectory ?? msg('前回の保存先を使用')}</small>
              <Button onClick={() => attempt(remember(false))}><FolderOpen size={14} />{msg('選択')}</Button>
              <Button onClick={() => attempt(remember(true))}>{msg('解除')}</Button></div></div>
            {options('exportName', msg('ファイル名'), [['original', msg('元のファイル名')], ['date', msg('先頭に日付を追加')]])}
            {options('exportCollision', msg('同名ファイル'), [['number', msg('連番を付ける')], ['skip', msg('書き出しを省略')]])}
            {flag('exportImages', msg('添付画像も書き出す'))}{flag('revealExport', msg('書き出したファイルをFinderで表示'))}
          </>}
        </div>
      </div>
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {section === '使い方' ? <div className="dialog-actions"><span className="flex-1" />
        <Button onClick={() => ui.settings(false)}>{msg('閉じる')}</Button></div>
      : <div className="dialog-actions"><Button onClick={() => set({ ...defaultSettings, language: draft.language, exportDirectory: draft.exportDirectory, noteTemplates: draft.noteTemplates })}><RotateCcw size={14} />{msg('既定値に戻す')}</Button>
        <span className="flex-1" /><Button onClick={() => ui.settings(false)}>{msg('キャンセル')}</Button><Button className="primary" type="submit">{msg('保存')}</Button></div>}
    </form>
  </Dialog>
}
export function TrashDialog() {
  const [items, setItems] = useState<TrashItem[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [failed, setFailed] = useState<Array<BatchResult['failed'][number] & { name: string }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { attempt(api.request('trash', null).then(setItems)) }, [])
  async function change(action: 'restore' | 'purge', ids: string[] | null) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api.request('changeTrash', { action, ids })
      if (result.canceled) return
      setFailed(result.failed.map(item => ({ ...item, name: basename(items.find(row => row.id === item.key)?.original ?? '') })))
      const next = await api.request('trash', null)
      setItems(next)
      const remaining = new Set(next.map(item => item.id))
      setSelected(ids => ids.filter(id => remaining.has(id)))
      if (result.completed.length) toast(action === 'restore' ? msg('{0} 件を元の場所に復元しました', result.completed.length)
        : msg('{0} 件を完全に削除しました', result.completed.length))
    } catch (problem) { setError((problem as Error).message.replace(/^.*Error: /, '')) }
    finally { setBusy(false) }
  }
  return <Dialog label={msg('ゴミ箱')} close={() => ui.trash(false)} className="trash-dialog">
    {items.length > 0 && <div className="trash-actions">
      <span>{msg('{0} 件を選択中', selected.length)}</span>
      <Button disabled={!selected.length || busy} onClick={() => attempt(change('restore', selected))}>{msg('選択した項目を復元')}</Button>
      <Button disabled={!selected.length || busy} className="danger" onClick={() => attempt(change('purge', selected))}>{msg('選択した項目を完全に削除')}</Button>
      <Button disabled={busy} onClick={() => attempt(change('restore', null))}>{msg('すべて復元')}</Button>
      <Button disabled={busy} className="danger" onClick={() => attempt(change('purge', null))}>{msg('ゴミ箱を空にする')}</Button>
    </div>}
    <div className="asset-list">
      {items.length ? items.map(item => <div key={item.id} className="asset-row">
        <input type="checkbox" aria-label={msg('{0} を選択', basename(item.original))} checked={selected.includes(item.id)} disabled={busy}
          onChange={event => setSelected(ids => event.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} />
        <FileIcon path={item.original} directory={item.directory} /><div className="asset-name">
          <strong>{basename(item.original)}</strong><small title={item.original}>{item.original}</small>
        </div>
        <Button disabled={busy} onClick={() => attempt(change('restore', [item.id]))}>{msg('復元')}</Button>
        <Button disabled={busy} className="danger" onClick={() => attempt(change('purge', [item.id]))}>{msg('完全に削除')}</Button>
      </div>) : <p className="palette-empty">{msg('ゴミ箱は空です')}</p>}
    </div>
    {(failed.length > 0 || error) && <div className="dialog-error trash-errors" role="alert">
      {error && <p>{error}</p>}
      {failed.map(item => <p key={item.key}><strong>{item.name === '/' ? msg('ゴミ箱の項目') : item.name}</strong> · {item.message}</p>)}
    </div>}
  </Dialog>
}
export function RecoveryDialog() {
  const [items, set] = useState<Recovery[]>([])
  const [error, setError] = useState('')
  const reload = () => api.request('drafts', null).then(set)
  useEffect(() => { attempt(reload()) }, [])
  async function resolve(id: string, choice: 'reload' | 'keep' | 'save-as') {
    try {
      const result = await api.request('resolveDraft', { id, choice })
      if (result?.document) accept(result.document)
      if (result?.exported) { toast('Saved a copy.', result.path); await reload() }
      else if (result) { await openPath(result.path, 'tab'); ui.drafts(false) }
      else await reload()
    } catch (error) { setError((error as Error).message.replace(/^.*Error: /, '')); failure(error) }
  }
  return <Dialog label={msg('復旧データ')} close={() => ui.drafts(false)}>
    <div className="asset-list">
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {items.length ? items.map(item => <div className="asset-row" key={item.id}>
        <FileIcon path={item.path} /><div className="asset-name">
          <strong>{basename(item.path)}</strong><small title={item.path}>{new Date(item.updatedAt).toLocaleString(language())}</small>
        </div>
        <Button onClick={() => attempt(resolve(item.id, 'keep'))}>{msg('復旧して開く')}</Button>
        <Button onClick={() => attempt(resolve(item.id, 'save-as'))}>{msg('別名で保存')}</Button>
        <Button className="danger" onClick={() => attempt(resolve(item.id, 'reload'))}>{msg('破棄')}</Button>
      </div>) : <p className="palette-empty">{msg('復旧が必要な編集はありません')}</p>}
    </div>
  </Dialog>
}
