import type { ChangeSet } from '@codemirror/state'

export const normalized = (source: string) => source.replace(/\r\n?|\n/g, '\n')
export function applySourceChanges(source: string, changes: ChangeSet) {
  const crlf = [...source.matchAll(/\r\n/g)].map((match, offset) => match.index - offset)
  const at = (index: number) => {
    let low = 0, high = crlf.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (crlf[middle] < index) low = middle + 1
      else high = middle
    }
    return index + low
  }
  const ending = source.match(/\r\n|\n|\r/)?.[0] ?? '\n'
  let cursor = 0
  const pieces: string[] = []
  changes.iterChanges((from, to, _nextFrom, _nextTo, insert) => {
    pieces.push(source.slice(cursor, at(from)), insert.toString().replace(/\n/g, ending))
    cursor = at(to)
  })
  return pieces.join('') + source.slice(cursor)
}
