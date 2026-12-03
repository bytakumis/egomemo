import { useEffect, useRef, useState } from 'react'
import { AnnotationMode, getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ChevronLeft, ChevronRight, Columns2, File, Minus, Plus, RotateCw, Search, Shrink } from 'lucide-react'
import type { Pane } from '../../shared/model'
import { api } from '../api'
import { msg, view } from '../store'
import { findEvent, useScroll } from '../scroll'
import { Button, IconButton, Unavailable } from '../ui'

GlobalWorkerOptions.workerSrc = worker
function CanvasPage({ page, scale, rotation, search = '' }: { page: PDFPageProxy; scale: number; rotation: number; search?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const viewport = page.getViewport({ scale, rotation: (rotation + page.rotate) % 360 })
  useEffect(() => {
    const element = canvas.current!
    const container = text.current!
    const viewport = page.getViewport({ scale, rotation: (rotation + page.rotate) % 360 })
    const pixelRatio = Math.max(0.25, Math.min(devicePixelRatio, 4096 / Math.max(viewport.width, viewport.height)))
    element.width = Math.ceil(viewport.width * pixelRatio)
    element.height = Math.ceil(viewport.height * pixelRatio)
    const task = page.render({ canvas: element, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0], annotationMode: AnnotationMode.DISABLE })
    container.replaceChildren()
    const layer = new TextLayer({ textContentSource: page.streamTextContent(), container, viewport })
    let active = true
    void task.promise.catch(error => { if (active) setError(error.message) })
    void layer.render().then(() => {
      if (!active || !search) return
      for (const segment of layer.textDivs) if (segment.textContent?.toLowerCase().includes(search.toLowerCase())) segment.classList.add('pdf-match')
    }).catch(error => { if (active) setError(error.message) })
    return () => { active = false; task.cancel(); layer.cancel() }
  }, [page, scale, rotation, search])
  return <div className="pdf-page" style={{ width: viewport.width, height: viewport.height, '--total-scale-factor': viewport.scale } as React.CSSProperties}>
    <canvas ref={canvas} aria-label={msg('PDF ページ {0}', page.pageNumber)} />
    <div ref={text} className="textLayer" />
    {error && <div className="viewer-error">{error}</div>}
  </div>
}
function Thumbnail({ pdf, number, current, select }: { pdf: PDFDocumentProxy; number: number; current: boolean; select: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true
    let cancel = () => {}
    void pdf.getPage(number).then(page => {
      if (!active) return
      const canvas = ref.current!
      const viewport = page.getViewport({ scale: 92 / page.getViewport({ scale: 1 }).width })
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
      const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE })
      cancel = () => task.cancel()
      return task.promise
    }).catch(() => undefined)
    return () => { active = false; cancel() }
  }, [pdf, number])
  return <button type="button" onClick={select} aria-current={current ? 'page' : undefined}><canvas ref={ref} aria-hidden /><span>{number}</span></button>
}
export default function PdfViewer({ path, pane }: { path: string; pane: Pane }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [error, setError] = useState('')
  const [space, setSpace] = useState({ width: 0, height: 0 })
  const [find, showFind] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<number[] | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const { page: current = 1, zoom = 1, rotation = 0, fit = 'width', thumbnails = false } = pane.view
  const number = Math.min(current, pdf?.numPages ?? current)
  useScroll(scroller, pane.id, null, pane.view.scroll ?? 0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSpace({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(scroller.current!)
    const handle = (event: Event) => { if ((event as CustomEvent<string>).detail === pane.id) { showFind(true); setTimeout(() => searchInput.current?.focus(), 0) } }
    window.addEventListener(findEvent, handle)
    return () => { observer.disconnect(); window.removeEventListener(findEvent, handle) }
  }, [pane.id])
  useEffect(() => {
    let active = true
    let dispose = () => {}
    setPdf(null)
    setError('')
    void api.request('media', { path }).then(({ data }) => {
      if (!active) return
      const base = new URL('/pdf/', window.location.href).href
      const task = getDocument({ data, useWorkerFetch: false, cMapPacked: true, cMapUrl: base + 'cmaps/',
        standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', enableXfa: false,
        maxImageSize: 24_000_000, disableFontFace: false })
      dispose = () => { void task.destroy().catch(() => undefined) }
      return task.promise.then(pdf => { if (active) setPdf(pdf) })
    }).catch(error => { if (active) setError(error.message) })
    return () => { active = false; dispose() }
  }, [path])
  useEffect(() => {
    if (!pdf) return
    let active = true
    void pdf.getPage(number).then(page => { if (active) setPage(page) }).catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [number, pdf])
  useEffect(() => {
    setMatches(null)
    if (!pdf || !query.trim()) return
    let active = true
    const timer = setTimeout(() => {
      void (async () => {
        const result: number[] = []
        for (let page = 1; active && page <= pdf.numPages; page++) {
          const content = await (await pdf.getPage(page)).getTextContent()
          if (content.items.map(item => 'str' in item ? item.str : '').join(' ').toLowerCase().includes(query.toLowerCase())) result.push(page)
        }
        if (active) setMatches(result)
      })().catch(() => { if (active) setMatches([]) })
    }, 220)
    return () => { active = false; clearTimeout(timer) }
  }, [query, pdf])
  const setNumber = (value: number) => {
    if (!Number.isFinite(value)) return
    view(pane.id, { page: Math.min(Math.max(1, Math.round(value)), pdf?.numPages ?? 1), scroll: 0 })
    if (scroller.current) scroller.current.scrollTop = 0
  }
  const original = page?.getViewport({ scale: 1, rotation: ((page?.rotate ?? 0) + rotation) % 360 })
  const scale = original && fit !== 'actual'
    ? Math.max(0.15, Math.min(4, (space.width - 36) / original.width, fit === 'page' ? (space.height - 34) / original.height : Infinity)) : 1
  const firstThumb = Math.max(1, number - 8)
  return <div className="media-column">
    <div className="viewer-tools">
      <IconButton label={msg('サムネイル')} aria-pressed={thumbnails} disabled={!pdf} onClick={() => view(pane.id, { thumbnails: !thumbnails })}><Columns2 size={14} /></IconButton>
      <IconButton label={msg('前のページ')} disabled={number < 2} onClick={() => setNumber(number - 1)}><ChevronLeft size={15} /></IconButton>
      <input className="page-number" aria-label={msg('ページ番号')} type="number" min={1} max={pdf?.numPages} value={number}
        onChange={event => { if (event.target.value) setNumber(Number(event.target.value)) }} />
      <span> / {pdf?.numPages ?? '—'}</span>
      <IconButton label={msg('次のページ')} disabled={!pdf || number >= pdf.numPages} onClick={() => setNumber(number + 1)}><ChevronRight size={15} /></IconButton>
      <span className="tool-divider" />
      <IconButton label={msg('縮小')} onClick={() => view(pane.id, { zoom: Math.max(0.1, zoom / 1.2) })}><Minus size={14} /></IconButton>
      <span>{Math.round(scale * zoom * 100)}%</span>
      <IconButton label={msg('拡大')} onClick={() => view(pane.id, { zoom: Math.min(8, zoom * 1.2) })}><Plus size={14} /></IconButton>
      <IconButton label={msg('ページ幅に合わせる')} onClick={() => view(pane.id, { fit: 'width', zoom: 1 })}><Shrink size={14} /></IconButton>
      <IconButton label={msg('ページ全体に合わせる')} onClick={() => view(pane.id, { fit: 'page', zoom: 1 })}><File size={14} /></IconButton>
      <IconButton label={msg('90度回転')} onClick={() => view(pane.id, { rotation: (rotation + 90) % 360 })}><RotateCw size={14} /></IconButton>
      <span className="flex-1" />
      <IconButton label={msg('PDF内検索')} onClick={() => { showFind(!find); setTimeout(() => searchInput.current?.focus(), 0) }}><Search size={14} /></IconButton>
    </div>
    {find && <div className="viewer-tools">
      <input aria-label={msg('PDF内検索')} ref={searchInput} value={query} onChange={event => setQuery(event.target.value)} />
      <span>{matches ? msg('{0}ページ', matches.length) : query ? msg('検索中…') : ''}</span>
      <Button disabled={!matches?.length} onClick={() => setNumber(matches!.find(page => page > number) ?? matches![0])}>{msg('次の一致')}</Button>
    </div>}
    <div className="pdf-body">
      {pdf && thumbnails && <div className="pdf-thumbnails" aria-label={msg('PDFのサムネイル')}>
        {Array.from({ length: Math.min(17, pdf.numPages - firstThumb + 1) }, (_, i) => firstThumb + i).map(page =>
          <Thumbnail key={page} pdf={pdf} number={page} current={page === number} select={() => setNumber(page)} />)}
      </div>}
      <div className="pdf-scroll" ref={scroller}>
        {error ? <Unavailable title={msg('PDFを表示できません')} detail={error} /> : page
          ? <CanvasPage key={page.pageNumber} page={page} scale={scale * zoom} rotation={rotation} search={query} />
          : <div className="loading">{msg('PDFを読み込み中…')}</div>}
      </div>
    </div>
  </div>
}
