import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Copy, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { parsed } from './parse-structured'
import Papa from 'papaparse'
import { type Language, translate } from '../../shared/localization'
import type { Pane } from '../../shared/model'
import { api } from '../api'
import { msg, attempt, useApp, view } from '../store'
import { findEvent, useScroll } from '../scroll'
import { Button, IconButton, Unavailable } from '../ui'
import { useDebounce } from '../markdown-view'

type Item = { key: string; path: string; display: string; type: string; value: unknown; children?: Item[] }
function treeOf(value: unknown, language: Language, key = '$', path = '$', parents = new Set<unknown>(), budget = { nodes: 16000 }): Item {
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  const item = { key, path, display: typeof value === 'string' ? JSON.stringify(value) : String(value), type, value }
  if (value === null || typeof value !== 'object') return item
  if (parents.has(value) || parents.size >= 60) return { ...item, display: translate(language, '参照') }
  const next = new Set(parents).add(value)
  const pairs = Object.entries(value)
  const children: Item[] = []
  for (const [key, value] of pairs) {
    if (budget.nodes-- <= 0) break
    const segment = type === 'array' ? '[' + key + ']' : /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']'
    children.push(treeOf(value, language, key, path + segment, next, budget))
  }
  return { ...item, display: (translate(language, type === 'array' ? '配列' : 'オブジェクト')) + ' · ' + pairs.length, children }
}
function matching(item: Item, query: string): Item | null {
  if (!query || item.key.toLowerCase().includes(query) || item.display.toLowerCase().includes(query)) return item
  const children = item.children?.flatMap(node => matching(node, query) ?? [])
  return children?.length ? { ...item, children } : null
}
function TreeItem({ item, closed, toggle, searching }: { item: Item; closed: (item: Item) => boolean; toggle: (item: Item) => void; searching: boolean }) {
  const copy = (what: 'key' | 'value' | 'path') => attempt(Promise.resolve().then(() =>
    api.request('copy', { text: what === 'key' ? item.key : what === 'path' ? item.path : JSON.stringify(item.value, null, 2) ?? String(item.value) })))
  const unfolded = !closed(item) || searching
  return <li>
    <div className="tree-node">
      {item.children ? <IconButton label={unfolded ? msg('折りたたむ {0}', item.key) : msg('展開 {0}', item.key)} onClick={() => toggle(item)}>
        {unfolded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</IconButton> : <span className="tree-indent" />}
      <span className="tree-key">{item.key}</span><span className={'tree-value value-' + item.type}>{item.display}</span>
      <details className="node-actions"><summary aria-label={msg('コピー操作')}><Copy size={12} /></summary>
        <div className="inline-menu"><Button onClick={() => copy('key')}>{msg('キーをコピー')}</Button>
          <Button onClick={() => copy('value')}>{msg('値をコピー')}</Button><Button onClick={() => copy('path')}>{msg('JSONパスをコピー')}</Button></div>
      </details>
    </div>
    {item.children && unfolded && <ul>{item.children.map(child => <TreeItem key={child.path} item={child} closed={closed} toggle={toggle} searching={searching} />)}</ul>}
  </li>
}
export function StructureViewer({ source, pane, yaml = false }: { source: string; pane: Pane; yaml?: boolean }) {
  const content = useDebounce(source, 130)
  const language = useApp(state => state.model!.settings.language)
  const tree = useMemo(() => {
    try { return { item: treeOf(parsed(content, yaml), language), error: '' } }
    catch (error) { return { item: null, error: (error as Error).message } }
  }, [content, yaml, language])
  const [query, setQuery] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const host = useRef<HTMLDivElement>(null)
  useScroll(host, pane.id, null, pane.view.scroll ?? 0)
  useEffect(() => {
    const handle = (event: Event) => { if ((event as CustomEvent<string>).detail === pane.id) field.current?.focus() }
    window.addEventListener(findEvent, handle)
    return () => window.removeEventListener(findEvent, handle)
  }, [pane.id])
  const collapsed = new Set(pane.view.collapsed)
  const closed = (item: Item) => item.path !== '$' && (Boolean(pane.view.collapseDefault) !== collapsed.has(item.path))
  const toggle = (item: Item) => {
    if (item.path === '$') return
    if (collapsed.has(item.path)) collapsed.delete(item.path)
    else if (collapsed.size < 3000) collapsed.add(item.path)
    view(pane.id, { collapsed: [...collapsed] })
  }
  const filtered = tree.item && matching(tree.item, query.trim().toLowerCase())
  return <div className="media-column">
    <div className="viewer-tools">
      <input ref={field} value={query} onChange={event => setQuery(event.target.value)} placeholder={msg('キー・値を検索')} aria-label={msg('キー・値を検索')} />
      <IconButton label={msg('すべて展開')} onClick={() => view(pane.id, { collapsed: [], collapseDefault: false })}><ChevronsUpDown size={14} /></IconButton>
      <IconButton label={msg('すべて折りたたむ')} onClick={() => view(pane.id, { collapsed: [], collapseDefault: true })}><ChevronsDownUp size={14} /></IconButton>
    </div>
    <div className="structure-scroll" ref={host}>
      {tree.error ? <Unavailable title={msg('{0}構文エラー', yaml ? 'YAML' : 'JSON')} detail={tree.error} />
        : filtered ? <ul className="structure-tree" aria-label={msg('{0}ツリー', yaml ? 'YAML' : 'JSON')}>
          <TreeItem item={filtered} closed={closed} toggle={toggle} searching={!!query} />
        </ul> : <Unavailable title={msg('一致する項目がありません')} />}
    </div>
  </div>
}
export function CsvViewer({ source, pane }: { source: string; pane: Pane }) {
  const content = useDebounce(source, 160)
  const { data, errors } = useMemo(() => Papa.parse<string[]>(content, { skipEmptyLines: 'greedy' }), [content])
  const [header, ...dataRows] = data
  const page = Math.min(pane.view.page ?? 1, Math.max(1, Math.ceil(dataRows.length / 300)))
  const host = useRef<HTMLDivElement>(null)
  useScroll(host, pane.id, null, pane.view.scroll ?? 0)
  return <div className="media-column">
    <div className="viewer-tools"><span>{msg('{0}行', dataRows.length)}</span><span className="flex-1" />
      {errors.some(error => error.type === 'Quotes') && <span className="warning">{msg('CSVの引用符を確認してください')}</span>}
      <IconButton label={msg('前の行へ')} disabled={page <= 1} onClick={() => view(pane.id, { page: page - 1 })}><ChevronDown className="rotate-180" size={14} /></IconButton>
      <span>{page}</span>
      <IconButton label={msg('次の行へ')} disabled={page * 300 >= dataRows.length} onClick={() => view(pane.id, { page: page + 1 })}><ChevronDown size={14} /></IconButton>
    </div>
    <div ref={host} className="csv-scroll">
      {header ? <table><thead><tr>{header.map((name, index) => <th key={index}>{name}</th>)}</tr></thead>
        <tbody>{dataRows.slice((page - 1) * 300, page * 300).map((row, index) => <tr key={index}>
          {row.map((value, col) => <td key={col}><button type="button" title={msg('セルの値をコピー')} onClick={() => attempt(api.request('copy', { text: value }))}>{value}</button></td>)}
        </tr>)}</tbody></table> : <Unavailable title={msg('CSVにデータがありません')} />}
    </div>
  </div>
}
