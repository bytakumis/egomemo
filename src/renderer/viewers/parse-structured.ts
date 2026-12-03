import { parseDocument } from 'yaml'

export function parsed(source: string, yaml: boolean): unknown {
  if (!yaml) return JSON.parse(source.replace(/^\uFEFF/, ''))
  const document = parseDocument(source, { schema: 'core', strict: true, uniqueKeys: true })
  if (document.errors.length) throw document.errors[0]
  return document.toJS({ maxAliasCount: 30 })
}
