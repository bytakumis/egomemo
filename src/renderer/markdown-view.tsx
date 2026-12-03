import { useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkFrontmatter from 'remark-frontmatter'
import type { Root } from 'hast'
import { visit } from 'unist-util-visit'
import { Copy, Download, Minus, Plus, RotateCcw, Workflow } from 'lucide-react'
import DOMPurify from 'dompurify'
import { colorStyle, safeColors } from '../shared/markdown'
import { parsePassageHref, passageCopyEvent } from '../shared/note-links'
import { basename, fileType } from '../shared/model'
import { api } from './api'
import { msg, attempt, chooseFolder, clearPassage, openPassage, openPath, toast, useApp } from './store'
import { Button, IconButton } from './ui'
import { copyPassage, passageRange, selectedPassage } from './passage-links'
import { useScroll } from './scroll'

function allowedStyles() {
  return (tree: Root) => visit(tree, 'element', node => {
    const style = node.properties?.style
    if (!style) return
    const colors = node.tagName === 'span' && typeof style === 'string' ? safeColors(style) : null
    if (colors) node.properties.style = colorStyle(colors)
    else delete node.properties.style
  })
}
const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'details', 'summary', 'mark', 'kbd', 'sub', 'sup'],
  attributes: { ...defaultSchema.attributes, span: ['style'], details: ['open'],
    code: [['className', /^language-[\w+.-]+$/, 'math-inline', 'math-display']] },
}
export function useDebounce<T>(value: T, milliseconds: number) {
  const [output, setOutput] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setOutput(value), milliseconds)
    return () => clearTimeout(timer)
  }, [value, milliseconds])
  return output
}
export function useAsset(path: string, href?: string) {
  const [result, set] = useState<{ src: string; bytes: number; mime: string } | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let url = ''
    set(undefined)
    setError('')
    const request = href === undefined ? api.request('media', { path }) : api.request('asset', { path, href })
    void request.then(value => {
      if (!active) return
      if (!value) { set(null); return }
      url = URL.createObjectURL(new Blob([Uint8Array.from(value.data)], { type: value.mime }))
      set({ src: url, bytes: value.data.byteLength, mime: value.mime })
    }).catch(error => { if (active) setError(error.message) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [path, href])
  return { result, error }
}
export function LocalImage({ path, href, alt = '', title }: { path: string; href: string; alt?: string; title?: string }) {
  const { result } = useAsset(path, href)
  return result ? <img src={result.src} alt={alt} title={title} draggable={false} />
    : <span className="missing-image" title={href}>{alt || msg('画像を読み込めません')}</span>
}
export async function follow(path: string, href: string) {
  if (/^https?:\/\//i.test(href)) { await api.request('external', { url: href }); return }
  const target = parsePassageHref(href)
  const item = await api.request('localLink', { path, href: target?.file || href })
  if (target && item && !item.directory && fileType(item.path) === 'markdown') await openPassage(item.path, target.passage)
  else if (item?.directory) chooseFolder(item.path)
  else if (item) await openPath(item.path, 'tab')
  else toast(msg('リンク先を開けません'))
}
let job = Promise.resolve<unknown>(undefined)
function draw(source: string, dark: boolean) {
  const result = job.catch(() => undefined).then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral',
      htmlLabels: false, maxTextSize: 80_000, maxEdges: 650 })
    // Diagrams are data. Ignore configuration directives supplied by documents.
    const safe = source.replace(/\r\n?/g, '\n').replace(/^\s*---\s*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '').replace(/%%\{[\s\S]*?\}%%/g, '')
    const id = 'diagram-' + crypto.randomUUID()
    try {
      const { svg } = await mermaid.render(id, safe)
      const cleaned = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['script', 'foreignObject', 'a'], FORBID_ATTR: ['href', 'xlink:href'] })
      const root = new DOMParser().parseFromString(cleaned, 'image/svg+xml').documentElement
      if (root.localName !== 'svg') throw new Error(msg('図を生成できません'))
      const box = (root.getAttribute('viewBox') ?? '0 0 800 600').split(/\s+/).map(Number)
      root.setAttribute('width', String(Math.max(1, Math.ceil(box[2] || 800))))
      root.setAttribute('height', String(Math.max(1, Math.ceil(box[3] || 600))))
      return { svg: new XMLSerializer().serializeToString(root), width: Number(root.getAttribute('width')),
        height: Number(root.getAttribute('height')) }
    } finally { document.getElementById('d' + id)?.remove() }
  })
  job = result
  return result
}
export async function rasterize(source: string, width: number, height: number) {
  const image = new Image()
  image.src = source
  await image.decode()
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 4096 / Math.max(width, height))
  canvas.width = Math.max(1, Math.ceil(width * scale)); canvas.height = Math.max(1, Math.ceil(height * scale))
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(msg('画像を変換できません'))), 'image/png'))
  return new Uint8Array(await png.arrayBuffer())
}
export function PanImage({ src, alt, scale, width, pan, onPan }: {
  src: string; alt: string; scale: number; width?: number; pan: { x: number; y: number };
  onPan: (pan: { x: number; y: number }) => void
}) {
  const start = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  return <div className="pan-image" onPointerDown={event => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    start.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
  }} onPointerMove={event => {
    const begin = start.current
    if (begin) onPan({ x: begin.panX + event.clientX - begin.x, y: begin.panY + event.clientY - begin.y })
  }} onPointerUp={() => { start.current = null }} onPointerCancel={() => { start.current = null }}>
    <img src={src} alt={alt} draggable={false} style={{ width, transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + scale + ')' }} />
  </div>
}

export function Diagram({ source, dark, name, independent, standalone = false }: {
  source: string; dark: boolean; name: string; independent?: () => void; standalone?: boolean;
}) {
  const value = useDebounce(source, 240)
  const [diagram, show] = useState<{ svg: string; width: number; height: number; src: string } | null>(null)
  const [error, setError] = useState('')
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  useEffect(() => {
    let active = true
    let src = ''
    show(null)
    setError('')
    void draw(value, dark).then(item => {
      if (!active) return
      src = URL.createObjectURL(new Blob([item.svg], { type: 'image/svg+xml' }))
      show({ ...item, src })
    }).catch(error => { if (active) setError(String(error?.message ?? error)) })
    return () => { active = false; if (src) URL.revokeObjectURL(src) }
  }, [value, dark])
  async function exportFigure(format: 'svg' | 'png') {
    if (!diagram) return
    const data = format === 'svg' ? new TextEncoder().encode(diagram.svg)
      : await rasterize(diagram.src, diagram.width, diagram.height)
    if (await api.request('exportDiagram', { name, format, data })) toast(msg('図を書き出しました'))
  }
  return <div className={standalone ? 'diagram diagram-standalone' : 'diagram'} aria-label={msg('Mermaidプレビュー')}>
    <div className="viewer-tools">
      <IconButton label={msg('Mermaidソースをコピー')} onClick={() => attempt(api.request('copy', { text: source }))}><Copy size={13} /></IconButton>
      {independent && <IconButton label={msg('図を別ペインで表示')} onClick={independent}><Workflow size={13} /></IconButton>}
      {diagram && <>
        <IconButton label={msg('縮小')} onClick={() => setScale(value => Math.max(0.25, value / 1.2))}><Minus size={13} /></IconButton>
        <span>{Math.round(scale * 100)}%</span>
        <IconButton label={msg('拡大')} onClick={() => setScale(value => Math.min(6, value * 1.2))}><Plus size={13} /></IconButton>
        <IconButton label={msg('表示をリセット')} onClick={() => { setScale(1); setPan({ x: 0, y: 0 }); viewport.current?.scrollTo(0, 0) }}><RotateCcw size={13} /></IconButton>
        <span className="flex-1" />
        <Button onClick={() => attempt(exportFigure('svg'))}><Download size={12} /> SVG</Button>
        <Button onClick={() => attempt(exportFigure('png'))}>PNG</Button>
      </>}
    </div>
    {error ? <div className="diagram-error"><strong>{msg('Mermaid 構文エラー')}</strong><pre>{error}</pre></div>
      : standalone ? <div ref={viewport} className="diagram-viewport" role="region" aria-label={msg('Mermaid 図の表示領域')} tabIndex={0}
        onPointerDown={event => {
          if (event.button !== 0 || event.pointerType === 'touch') return
          const host = event.currentTarget
          host.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, y: event.clientY, left: host.scrollLeft, top: host.scrollTop }
        }} onPointerMove={event => {
          const start = drag.current
          if (start && event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY)
          }
        }} onLostPointerCapture={() => { drag.current = null }}>
        {diagram ? <img src={diagram.src} alt={msg('Mermaid の図')} draggable={false}
          style={{ width: `calc(min(${diagram.width}px, 100%) * ${scale})` }} /> : <div className="loading">{msg('図を描画中…')}</div>}
      </div> : diagram ? <PanImage src={diagram.src} alt={msg('Mermaid の図')} scale={scale} pan={pan} onPan={setPan} />
        : <div className="loading">{msg('図を描画中…')}</div>}
  </div>
}
function Code({ children, text }: { children: ReactNode; text: string }) {
  return <div className="code-block">
    <IconButton label={msg('コードをコピー')} onClick={() => attempt(api.request('copy', { text }))}><Copy size={13} /></IconButton>
    <pre>{children}</pre>
  </div>
}
export function MarkdownView({ path, source, dark, id, group, scroll, openDiagram }: {
  path: string; source: string; dark: boolean; id: string; group: string | null; scroll: number; openDiagram: (line: number) => void
}) {
  const value = useDebounce(source, 110)
  const host = useRef<HTMLDivElement>(null)
  useScroll(host, id, group, scroll)
  const article = useRef<HTMLElement>(null)
  const passage = useApp(state => state.passage)
  useEffect(() => {
    function copy(event: Event) {
      if ((event as CustomEvent<string>).detail === id && article.current) copyPassage(path, selectedPassage(article.current))
    }
    window.addEventListener(passageCopyEvent, copy)
    return () => window.removeEventListener(passageCopyEvent, copy)
  }, [id, path])
  useEffect(() => {
    if (!passage || passage.pane !== id || passage.path !== path || value !== source) return
    const element = article.current
    if (!element) return
    const range = passageRange(element, passage.target)
    if (!range) {
      clearPassage(passage)
      toast(msg('メモは開きましたが、リンク先の文章が見つかりません'))
      return
    }
    const scroll = host.current
    if (scroll) scroll.scrollTop += range.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 3
    CSS.highlights.set('egomemo-passage', new Highlight(range))
    const timeout = setTimeout(() => {
      CSS.highlights.delete('egomemo-passage')
      clearPassage(passage)
    }, 2800)
    return () => { clearTimeout(timeout); CSS.highlights.delete('egomemo-passage') }
  }, [id, passage, path, source, value])
  return <div ref={host} className="markdown-scroll"><article ref={article} className="prose" aria-label={msg('Markdownプレビュー')}>
    <Markdown remarkPlugins={[remarkFrontmatter, remarkGfm, remarkMath]}
      rehypePlugins={[rehypeRaw, allowedStyles, [rehypeSanitize, schema], [rehypeKatex, { trust: false, strict: 'warn', maxExpand: 1000 }], rehypeHighlight]}
      urlTransform={url => url}
      components={{
        img: ({ src, alt, title }) => <LocalImage path={path} href={String(src ?? '')} alt={alt} title={title} />,
        a: ({ href, children }) => href?.startsWith('#')
          ? <a href={href} onClick={event => {
            event.preventDefault()
            const id = href.slice(1)
            try {
              const target = host.current?.querySelector('#' + CSS.escape(id))
                ?? host.current?.querySelector('#' + CSS.escape('user-content-' + id))
              target?.scrollIntoView({ block: 'center' })
            } catch { /* Invalid fragment. */ }
          }}>{children}</a>
          : <button type="button" className="markdown-link" onClick={event => {
            if (event.nativeEvent.isTrusted && href) attempt(follow(path, href))
          }}>{children}</button>,
        pre: ({ node, children }) => {
          const code = node?.children.find(child => child.type === 'element' && child.tagName === 'code')
          const extract = (value: typeof code): string => value?.type === 'element' ? value.children.map(child =>
            child.type === 'text' ? child.value : child.type === 'element' ? extract(child) : '').join('') : ''
          const line = code?.position?.start.line ?? node?.position?.start.line ?? 1
          const text = extract(code).replace(/\n$/, '')
          const attributes = code?.type === 'element' ? code.properties.className : []
          if (Array.isArray(attributes) && attributes.some(item => String(item).toLowerCase() === 'language-mermaid')) {
            return <Diagram source={text} dark={dark} name={basename(path).replace(/\.\w+$/, '')}
              independent={() => openDiagram(line)} />
          }
          return <Code text={text}>{children}</Code>
        },
      }}>{value}</Markdown>
  </article></div>
}
