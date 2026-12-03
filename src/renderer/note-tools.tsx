import { useState } from 'react'
import { type NoteTemplate } from '../shared/model'
import { newNote, useApp } from './store'
import { Button, Dialog } from './ui'

const builtIn = [
  { id: 'daily', name: '日報', content: '# 日報\n\n## 今日やったこと\n\n## 気づいたこと\n\n## 次にやること\n' },
  { id: 'meeting', name: '議事録', content: '# 議事録\n\n## 議題\n\n## 決まったこと\n\n## 次のアクション\n\n- [ ] \n' },
  { id: 'research', name: '調べもの', content: '# 調べもの\n\n## 知りたいこと\n\n## わかったこと\n\n## 参考資料\n' },
]
const errorText = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/^.*Error: /, '')
export function NoteTemplatesDialog({ directory, close }: { directory: string; close: () => void }) {
  const custom = useApp(state => state.model!.settings.noteTemplates)
  const options = [...builtIn, ...(custom ?? [])]
  const [id, choose] = useState(options[0].id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const template = options.find(item => item.id === id)
  return <Dialog label="New from Template" close={() => { if (!busy) close() }}>
    <form className="dialog-form" onSubmit={event => {
      event.preventDefault()
      if (!template || busy) return
      setBusy(true); setError('')
      void newNote(directory, template.content).then(close, error => { setError(errorText(error)); setBusy(false) })
    }}>
      <label className="note-tool-field">Template<select aria-label="Template" autoFocus value={id} disabled={busy} onChange={event => choose(event.target.value)}>
        {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <pre className="note-template-preview">{template?.content}</pre>
      {error && <p role="alert" className="dialog-error">{error}</p>}
      <div className="dialog-actions"><Button className="primary" type="submit" disabled={!template || busy}>Create Note</Button></div>
    </form>
  </Dialog>
}

export function TemplateSettings({ templates, onChange }: { templates: NoteTemplate[]; onChange: (next: NoteTemplate[]) => void }) {
  const [id, choose] = useState('')
  const current = templates.find(item => item.id === id)
  const update = (change: Partial<NoteTemplate>) => onChange(templates.map(item => item.id === id ? { ...item, ...change } : item))
  return <div className="template-settings">
    <p>自分のひな形を保存すると、Explorerの「New from Template」から選べます。</p>
    <div className="template-settings-actions">
      <select aria-label="編集するテンプレート" value={id} onChange={event => choose(event.target.value)}>
        <option value="">テンプレートを選ぶ</option>
        {templates.map(item => <option value={item.id} key={item.id}>{item.name || '名前未入力'}</option>)}
      </select>
      <Button disabled={templates.length >= 30} onClick={() => {
        const next = { id: crypto.randomUUID(), name: '新しいテンプレート', content: '' }
        onChange([...templates, next]); choose(next.id)
      }}>追加</Button>
    </div>
    {current && <>
      <label className="note-tool-field">テンプレート名
        <input value={current.name} maxLength={100} onChange={event => update({ name: event.target.value })} />
      </label>
      <label className="note-tool-field">Markdown本文
        <textarea rows={7} value={current.content} maxLength={100_000} onChange={event => update({ content: event.target.value })} />
      </label>
      <Button onClick={() => { onChange(templates.filter(item => item.id !== id)); choose('') }}>削除</Button>
    </>}
  </div>
}
