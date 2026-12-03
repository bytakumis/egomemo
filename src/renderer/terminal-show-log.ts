// A deterministic fake transcript. Nothing here executes or accesses a registry.
export const jobs = [
  { name: 'Dependencies', tag: 'DEPS', color: 'matrix', command: 'pnpm install --reporter=append-only', start: 0, end: 10200, interval: 44, burst: 12 },
  { name: 'Typecheck & bundle', tag: 'BUILD', color: 'compile', command: 'pnpm exec tsc --noEmit && pnpm exec vite build', start: 180, end: 11200, interval: 106, burst: 2 },
  { name: 'Integrity checks', tag: 'HASH', color: 'scan', command: 'node scripts/verify-cache.mjs --verbose', start: 350, end: 12100, interval: 84, burst: 4 },
  { name: 'Test suites', tag: 'TEST', color: 'verify', command: 'pnpm exec vitest run --reporter=verbose', start: 540, end: 13400, interval: 135, burst: 1 },
] as const
export const showDuration = jobs[jobs.length - 1].end
const packages = ['@workspace/core', '@workspace/renderer', '@types/node', 'typescript', 'vite', 'picocolors', 'nanoid', 'rollup', 'esbuild', 'postcss', 'zod', 'undici', 'fast-glob', 'semver', 'debug', 'yargs-parser']
const features = ['editor', 'clipboard', 'layout', 'markdown', 'command-palette', 'theme', 'explorer', 'workspace', 'renderer', 'document', 'settings', 'session']
const hex = (n: number) => (Math.imul(n ^ 0x5bf03635, 0x45d9f3b) >>> 0).toString(16).padStart(8, '0')
const pick = <T>(items: readonly T[], n: number) => items[n % items.length]
const id = (n: number) => String(n).padStart(4, '0')
const sum = (n: number, chunks: number) => Array.from({ length: chunks }, (_, i) => hex(n * 17 + i * 619)).join('')
const clamp = (n: number) => Math.max(0, Math.min(1, n))

export function progress(i: number, at: number) {
  const job = jobs[i]
  return Math.floor(clamp((at - job.start) / (job.end - job.start)) * 100)
}

export function rowCount(i: number, at: number) {
  const job = jobs[i]
  const step = Math.floor(Math.max(0, Math.min(at, job.end) - job.start) / job.interval)
  // Faster workers alternate short bursts and dense batches, while the test runner steps one line at a time.
  return step * job.burst - (job.burst > 1 && step % 4 === 1 ? 1 : 0)
}

function line(i: number, n: number, percent: number) {
  const pkg = pick(packages, n * 17 + Math.floor(n / 11)) + '@' + (1 + n % 6) + '.' + (n * 13 % 101) + '.' + n % 14
  const file = pick(features, n * 5 + Math.floor(n / 13))
  const path = 'src/renderer/' + file + '/' + pick(['index', 'model', 'adapter', 'events'], n) + '.ts'
  if (i === 0) {
    if (n % 13 === 0) {
      const done = Math.min(764, Math.floor(percent * 7.64))
      return 'Progress: resolved ' + Math.min(839, 71 + percent * 9) + ', reused ' + Math.min(done, 131) + ', downloaded ' + Math.max(0, done - 131) + ', added ' + done
    }
    if (percent < 18) return 'pnpm:resolution  ' + pkg + ' → lockfile hit  (' + (n % 29 + 1) + 'ms)'
    if (percent < 70) return 'pnpm:fetching     ' + pkg.padEnd(37) + ((n * 1.37 % 18) + 0.3).toFixed(2).padStart(5) + ' MiB  [200] verified'
    if (percent < 92) return 'pnpm:importing    node_modules/.pnpm/' + pkg.replace('/', '+') + '/node_modules'
    return n % 5 === 0 ? ' WARN  Skipped optional dependency: platform does not match ' + pkg : 'pnpm:link        ' + pkg + ' → virtual store  done'
  }
  if (i === 1) {
    if (percent < 35) return 'tsc: check ' + path + ':' + (n % 231 + 1) + '  (' + (n % 93 + 3) + 'ms)'
    if (percent < 74) return 'vite:transform  [' + id(n * 21) + '] ' + path
    return n % 4 < 2 ? 'rendering chunks… [' + id(n) + '] ' + file + '-' + hex(n) + '.js'
      : 'dist/assets/' + file + '-' + hex(n) + '.js'.padEnd(14) + '  ' + (n % 131 + 3.25).toFixed(2) + ' kB │ gzip: ' + (n % 35 + 0.8).toFixed(2) + ' kB'
  }
  if (i === 2) {
    return n % 5 === 0
      ? '[cas] index-v4/sha512/' + sum(n, 8) + ' · checked ' + id(n) + ' blobs · cache hit'
      : '[sha512] ' + sum(n, 16) + '  node_modules/.pnpm/' + pkg.replace('/', '+') + '/dist/' + file + '.' + hex(n) + '.js  size=' + (n * 53113 % 2528176) + '  OK'
  }
  return n % 9 === 0 ? 'stdout | tests/' + file + '.test.ts > fixture loaded (' + (n % 31 + 3) + 'ms)'
    : ' ✓ tests/' + file + '.test.ts > ' + pick(['preserves existing state', 'handles empty input', 'loads fixture', 'restores workspace', 'writes isolated snapshot'], n) + '  ' + (n * 7 % 95 + 2) + 'ms'
}

export function workerLog(i: number, at: number) {
  const job = jobs[i]
  const rows = rowCount(i, at)
  const length = Math.min(42, rows)
  const pct = progress(i, at)
  return [
    ...(rows <= 42 ? ['$ ' + job.command, ''] : []),
    ...Array.from({ length }, (_, row) => line(i, rows - length + row + 1, pct)),
    ...(at >= job.end ? [pick(['Packages: +764  ·  Done in 10.2s', '✓ built in 11.20s', '[cas] Integrity checks passed', 'Test Files  18 passed (18)'], i), '$'] : []),
  ].join('\n')
}

export function coordinatorLog(at: number, transfers: Transfer[] = []) {
  const events: { at: number; worker: number; text: string }[] = []
  for (const [i, job] of jobs.entries()) {
    if (at < job.start) continue
    events.push({ at: job.start, worker: i, text: '$ ' + job.command })
    const step = 76 + i * 29
    const count = Math.floor((Math.min(at, job.end) - job.start) / step)
    for (let n = Math.max(1, count - 34); n <= count; n++) {
      const time = job.start + n * step
      const pct = progress(i, time)
      const text = i === 2 ? 'verified ' + job.tag.toLowerCase() + ' object ' + hex(n) + ' · ' + pct + '%'
        : i === 0 && n % 2 === 0 ? 'worker received package batch #' + id(n) + ' · ' + rowCount(i, time) + ' events'
          : line(i, rowCount(i, time), pct).trim()
      events.push({ at: time, worker: i, text })
    }
    if (at >= job.end) events.push({ at: job.end, worker: i, text: 'Process exited with code 0' })
  }
  for (const item of transfers) {
    if (item.start <= at) events.push({ at: item.start, worker: item.lane ? 2 : 0,
      text: (item.lane ? 'Verify queued: ' : 'GET queued: ') + item.path })
    if (item.end <= at) events.push({ at: item.end, worker: item.lane ? 2 : 0,
      text: '[100%] ' + item.path + (item.lane ? ' · checksum match' : ' · staged in virtual store') })
  }
  return events.sort((a, b) => a.at - b.at).slice(-104).map(event => ({
    ...event,
    stamp: (event.at / 1000).toFixed(3).padStart(6, '0'),
  }))
}

export type Transfer = { lane: number; path: string; start: number; end: number; next: number }

export function transferPlan(seed: number): Transfer[] {
  const transfers: Transfer[] = []
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  for (const lane of [0, 1]) {
    let start = lane === 0 ? 0 : 390
    let serial = lane === 0 ? 0 : 7
    while (start < showDuration - 650) {
      const end = Math.min(showDuration - 260, start + 360 + Math.floor(random() * (lane === 0 ? 990 : 1590)))
      const next = end + 155 + Math.floor(random() * 125)
      const path = pick(packages, serial++) + '@' + (1 + Math.floor(random() * 8)) + '.' + Math.floor(random() * 22) + '.' + Math.floor(random() * 10)
      transfers.push({ lane, path, start, end, next })
      start = next
    }
  }
  return transfers
}

export function activeTransfers(transfers: Transfer[], at: number) {
  const active: Transfer[] = []
  for (const item of transfers) if (item.start <= at) active[item.lane] = item
  return active.filter(Boolean).map(transfer => ({
    ...transfer,
    percent: Math.floor(clamp((at - transfer.start) / (transfer.end - transfer.start)) * 100),
  }))
}
