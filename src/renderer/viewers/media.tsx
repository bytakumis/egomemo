import { useEffect, useRef, useState } from 'react'
import { Copy, FolderOpen, Image as ImageIcon, Maximize2, Minus, Plus } from 'lucide-react'
import { basename, type Pane } from '../../shared/model'
import { api } from '../api'
import { msg, attempt, view } from '../store'
import { Button, IconButton, Unavailable } from '../ui'
import { PanImage, rasterize, useAsset } from '../markdown-view'

export function HtmlViewer({ path }: { path: string }) {
  const [source, setSource] = useState('')
  const [error, showError] = useState('')
  useEffect(() => {
    let active = true
    let id = ''
    setSource('')
    showError('')
    void api.request('report', { path }).then(report => {
      id = report.id
      if (active) setSource(report.url)
      else attempt(api.request('closeReport', { id }))
    }).catch(error => { if (active) showError(error.message) })
    return () => { active = false; if (id) attempt(api.request('closeReport', { id })) }
  }, [path])
  if (error) return <Unavailable title="Unable to display HTML" detail={error} />
  return source ? <iframe title="HTML Preview" src={source} sandbox="" referrerPolicy="no-referrer" className="report-frame" />
    : <div className="loading">Loading HTML…</div>
}
export function ImageViewer({ pane, path }: { pane: Pane; path: string }) {
  const { result, error } = useAsset(path)
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const [imageError, setImageError] = useState(false)
  useEffect(() => {
    if (!result) return
    setImageError(false)
    let active = true
    const image = new Image()
    image.src = result.src
    void image.decode().then(() => { if (active) setSize({ width: image.naturalWidth, height: image.naturalHeight }) })
      .catch(() => { if (active) setImageError(true) })
    return () => { active = false }
  }, [result])
  useEffect(() => {
    const element = host.current!
    const observer = new ResizeObserver(([entry]) => setSpace({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const { zoom = 1, fit = 'page', background = 'checker', panX = 0, panY = 0 } = pane.view
  const fitScale = fit === 'actual' || !size.width ? 1 : Math.min(1, (space.width - 32) / size.width, (space.height - 28) / size.height)
  async function copy() {
    if (result?.mime === 'image/svg+xml' || result?.mime === 'image/webp' || result?.mime === 'image/gif') {
      await api.request('copyPng', { data: await rasterize(result.src, size.width, size.height) })
    } else await api.request('copyImage', { path })
  }
  return <div className="media-column">
    <div className="viewer-tools">
      <IconButton label={msg('縮小')} onClick={() => view(pane.id, { zoom: Math.max(0.1, zoom / 1.25) })}><Minus size={14} /></IconButton>
      <span>{Math.round(fitScale * zoom * 100)}%</span>
      <IconButton label={msg('拡大')} onClick={() => view(pane.id, { zoom: Math.min(12, zoom * 1.25) })}><Plus size={14} /></IconButton>
      <IconButton label={msg('ペインに合わせる')} onClick={() => view(pane.id, { zoom: 1, fit: 'page', panX: 0, panY: 0 })}><Maximize2 size={14} /></IconButton>
      <Button onClick={() => view(pane.id, { zoom: 1, fit: 'actual', panX: 0, panY: 0 })}>{msg('原寸')}</Button>
      <select aria-label={msg('画像の背景')} value={background} onChange={event => view(pane.id, { background: event.target.value as typeof background })}>
        <option value="checker">{msg('透過')}</option><option value="dark">{msg('暗い背景')}</option><option value="light">{msg('明るい背景')}</option>
      </select>
      <span className="flex-1" />
      {result && <span className="media-data"><ImageIcon size={13} />{size.width} × {size.height} · {new Intl.NumberFormat('ja').format(result.bytes)} B</span>}
      <IconButton label={msg('画像をコピー')} disabled={!result || imageError} onClick={() => attempt(copy())}><Copy size={14} /></IconButton>
      <IconButton label={msg('Finderで表示')} onClick={() => attempt(api.request('showFile', { path }))}><FolderOpen size={14} /></IconButton>
    </div>
    <div ref={host} className={'image-view background-' + background}>
      {error || imageError ? <Unavailable title={msg('画像を表示できません')} detail={error} /> : result
        ? <PanImage src={result.src} alt={basename(path)} scale={Math.max(0.001, fitScale * zoom)} width={size.width || undefined}
          pan={{ x: panX, y: panY }} onPan={({ x, y }) => view(pane.id, { panX: x, panY: y })} />
        : <div className="loading">{msg('画像を読み込み中…')}</div>}
    </div>
  </div>
}
