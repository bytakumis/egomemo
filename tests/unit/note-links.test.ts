import { describe, expect, it } from 'vitest'
import { locatePassage, makePassage, markdownNoteLink, noteLink, parsePassageHref, passageClipboard, pastePassage } from '../../src/shared/note-links'
import { localReference } from '../../src/main/guard'
import { parseMarkdown } from '../../src/shared/markdown'

describe('note links', () => {
  it('creates same-folder relative links rather than absolute or app-specific URLs', () => {
    expect(noteLink('/notes/current.md', '/notes/next.md')).toEqual({ label: 'next', href: './next.md' })
  })
  it('round-trips nested folders, Unicode, and Markdown punctuation', () => {
    const from = '/notes/drafts/current.md'
    const to = '/notes/参照/計画 [A](v2)#?.md'
    const link = noteLink(from, to)
    expect(link.href.startsWith('../')).toBe(true)
    expect(link.href).not.toMatch(/[ ()#?]/)
    expect(localReference(from, link.href)).toBe(to)
    expect(parseMarkdown(markdownNoteLink(link.label, link.href)).children[0]).toMatchObject({
      type: 'paragraph', children: [{ type: 'link', url: link.href, children: [{ type: 'text', value: link.label }] }],
    })
  })
})

describe('passage links', () => {
  it('preserves the selected occurrence and builds a relative Markdown destination', () => {
    const passage = makePassage('同じ 一節', '冒頭 同じ 一節\n\n二番目: ')
    expect(passage).toEqual({ quote: '同じ 一節', occurrence: 1 })
    const url = passageClipboard('日本語/A #1.md', passage!)
    const href = pastePassage(url, '/notes', '/notes/別/Source.md')
    expect(parsePassageHref(href!)).toEqual({ file: '../%E6%97%A5%E6%9C%AC%E8%AA%9E/A%20%231.md', passage })
    expect(locatePassage('冒頭 同じ 一節 二番目: 同じ 一節', passage!)).toBe(14)
    expect(locatePassage('冒頭 同じ 一節', passage!)).toBe(-1)
  })
  it('rejects clipboard links with traversal, malformed encoding or a non-note destination', () => {
    for (const path of ['../outside.md', '%2e%2e/outside.md', 'folder%2Fnote.md', '%ZZ.md', '/note.md', 'note.html']) {
      expect(pastePassage('egomemo-note:' + path + '#egomemo-text=0,word', '/notes', '/notes/A.md')).toBeNull()
    }
  })
})
