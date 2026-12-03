import { locatePassage, makePassage, passageClipboard, type Passage } from '../shared/note-links'
import { under } from '../shared/model'
import { api } from './api'
import { msg, model, toast } from './store'

export function copyPassage(path: string, passage: Passage | null) {
  if (!passage) { toast(msg('リンク先の文章を選択してください')); return }
  const root = model().root
  if (!under(root, path) || root === path) return
  const text = passageClipboard(path.slice(root.replace(/\/$/, '').length + 1), passage)
  if (text.length > 4096) { toast(msg('リンクが長すぎます')); return }
  void api.request('copy', { text }).then(() => toast(msg('メモリンクをコピーしました。別のメモの文章を選んで ⌘V。')),
    () => toast(msg('メモリンクをコピーできませんでした')))
}

type TextLocation = { node: Text; offset: number }
function textParts(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode(node) {
    return node.parentElement?.closest('[aria-hidden="true"], .code-block > button')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  } })
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
  return nodes
}
const block = (node: Text) => node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,div[data-raw-block]')

export function selectedPassage(root: HTMLElement) {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  let before = '', chosen = ''
  let previous: Text | undefined
  for (const node of textParts(root)) {
    const endOfNode = { node, offset: node.length }
    if (range.comparePoint(node, 0) === 1) break
    const separator = previous && block(previous) !== block(node) ? ' ' : ''
    if (range.comparePoint(endOfNode.node, endOfNode.offset) === -1) before += separator + node.data
    else {
      const start = range.startContainer === node ? range.startOffset : 0
      const end = range.endContainer === node ? range.endOffset : node.length
      if (chosen) chosen += separator
      else before += separator + node.data.slice(0, start)
      chosen += node.data.slice(start, end)
    }
    previous = node
  }
  return makePassage(chosen, before)
}

export function passageRange(root: HTMLElement, passage: Passage) {
  let text = ''
  const positions: TextLocation[] = []
  let previous: Text | undefined
  let pendingSpace = false
  for (const node of textParts(root)) {
    if (previous && block(previous) !== block(node)) pendingSpace = true
    for (let offset = 0; offset < node.length; offset++) {
      const char = node.data[offset]
      if (/\s/.test(char)) { pendingSpace = true; continue }
      if (pendingSpace && text) { text += ' '; positions.push({ node, offset }) }
      pendingSpace = false
      text += char
      positions.push({ node, offset })
    }
    previous = node
  }
  const start = locatePassage(text, passage)
  if (start < 0) return null
  const first = positions[start], last = positions[start + passage.quote.length - 1]
  const range = document.createRange()
  range.setStart(first.node, first.offset)
  range.setEnd(last.node, last.offset + 1)
  return range
}
