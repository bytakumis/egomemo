import { parse, serialize, type DefaultTreeAdapterTypes } from 'parse5'

const removed = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'link',
  'base', 'meta', 'portal', 'applet', 'noscript', 'template'])
const blocked = new Set(['target', 'ping', 'download', 'action', 'formaction', 'poster', 'background', 'autofocus'])
const inlineImage = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml|avif)[;,]/i
export const reportPolicy = [
  "default-src 'none'", "script-src 'none'", "style-src 'unsafe-inline'", 'img-src data:',
  'font-src data:', "object-src 'none'", "base-uri 'none'", "form-action 'none'", 'sandbox',
].join('; ')

export function staticReport(source: string): string {
  const report = parse(source)
  const stack: DefaultTreeAdapterTypes.ParentNode[] = [report]
  while (stack.length) {
    const parent = stack.pop()!
    parent.childNodes = parent.childNodes.filter(node => !('tagName' in node) || !removed.has(node.tagName.toLowerCase()))
    for (const node of parent.childNodes) {
      if (!('tagName' in node)) continue
      node.attrs = node.attrs.filter(attribute => {
        const name = attribute.name.toLowerCase()
        const value = attribute.value.trim()
        if (name === 'href') return /^#[^\s]*$/.test(value)
        if (name === 'src' && node.tagName === 'img') return inlineImage.test(value)
        return !/^(on|src|data-url)/.test(name) && !blocked.has(name)
      })
      stack.push(node)
    }
  }
  return serialize(report)
}
