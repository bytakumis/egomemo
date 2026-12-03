import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { RichMarkdown, serializeBlock } from '../../src/renderer/rich-markdown'
import { applySourceChanges } from '../../src/renderer/source-text'
import { mermaidFence, mermaidInsertion, safeColors } from '../../src/shared/markdown'
import { parsed } from '../../src/renderer/viewers/parse-structured'

const document = [
  '# 設計メモ', '', '段落の **原文** と _表記_', '', '~~~mermaid', 'flowchart LR', '  A --> B', '~~~', '',
  '$$a^2+b^2=c^2$$', '', '<custom-block attr="x">保持</custom-block>', '', '![相対画像](<画像 1.png>)', '',
  '    code   with trailing spaces  ', '', '[example]: ./memo.md', '',
].join('\r\n')
describe('Mermaid fence insertion', () => {
  const fence = String.fromCharCode(96).repeat(3)
  const template = fence + 'mermaid\n\n' + fence
  function insert(source: string, position: number, expected: string) {
    const { at, insert, anchor } = mermaidInsertion(source, position)
    const result = source.slice(0, at) + insert + source.slice(at)
    expect(result).toBe(expected)
    expect(result.slice(anchor - 1, anchor + 1)).toBe('\n\n')
  }
  it('places the cursor on the empty line in a new note', () => insert('', 0, template))
  it('preserves existing prose and places the fence after its paragraph', () =>
    insert('first\nsecond\n\nnext', 2, 'first\nsecond\n\n' + template + '\n\nnext'))
  it('adds a second block outside an existing closed fence', () => {
    const original = fence + 'js\nconsole.log(1)\n' + fence
    insert(original, original.indexOf('console'), original + '\n\n' + template)
  })
})

describe('dedicated Mermaid previews', () => {
  it.each(['\n', '\r\n', '\r'])('accepts one Mermaid fence with blank lines and %j line endings', eol => {
    const input = ['', '', '~~~ Mermaid', 'sequenceDiagram', '  A->>B: Review', '~~~', '', ''].join(eol)
    expect(mermaidFence(input)?.value).toBe(['sequenceDiagram', '  A->>B: Review'].join(eol))
    expect(new RichMarkdown('').serialize({ type: 'doc', content: [{ type: 'rawBlock', attrs: { source: input } }] })).toBe(input)
  })
  it('keeps prose, other blocks, nested fences and bare Mermaid in the Markdown preview', () => {
    const fence = '~~~mermaid\nflowchart LR\nA --> B\n~~~'
    for (const input of ['sequenceDiagram\nA->>B: Review', 'sequenceDiagram is a Mermaid directive.', '# Notes\n\n' + fence,
      fence + '\n\nLater notes', fence + '\n\n' + fence, fence.split('\n').map(line => '> ' + line).join('\n'),
      fence.replace('mermaid', 'text')]) expect(mermaidFence(input)).toBeUndefined()
    expect(mermaidFence('# Notes\n\n' + fence, 3)?.value).toBe('flowchart LR\nA --> B')
  })
})
describe('Markdown source fidelity', () => {
  it('preserves unsupported blocks, link references, original punctuation and CRLF on mode changes', () => {
    const projection = new RichMarkdown(document)
    expect(projection.serialize(projection.doc)).toBe(document)
    const updated = structuredClone(projection.doc)
    updated.content![0].content![0].text = '更新した設計メモ'
    expect(projection.serialize(updated)).toBe(document.replace('# 設計メモ', '# 更新した設計メモ'))
  })
  it('round-trips HEX formatting with explicit HTML spans', () => {
    const colored = '<span style="color: #E06C75; background-color: #3D4555;">強調</span>'
    const projection = new RichMarkdown(colored)
    expect(projection.doc.content?.[0].content?.[0].marks?.[0].attrs).toEqual({ color: '#E06C75', backgroundColor: '#3D4555' })
    expect(serializeBlock(projection.doc.content![0])).toBe(colored)
    expect(safeColors('color: #004488; background-image: url(a.png)')).toBeNull()
  })
  it('keeps line endings outside a CodeMirror change', () => {
    const old = '一\r\n二\n三\r四'
    const changes = ChangeSet.of([{ from: 2, to: 3, insert: Text.of(['更新', '追加']) }], '一\n二\n三\n四'.length)
    expect(applySourceChanges(old, changes)).toBe('一\r\n更新\r\n追加\n三\r四')
  })
  it('rejects invalid JSON/YAML and understands UTF-8 BOM and Japanese keys', () => {
    expect(parsed('\uFEFF{"項目":[1,false]}', false)).toEqual({ 項目: [1, false] })
    expect(() => parsed('{', false)).toThrow()
    expect(parsed('項目:\n  - 日本語', true)).toEqual({ 項目: ['日本語'] })
    expect(() => parsed('a: [1', true)).toThrow()
  })
})
