import { expect, test } from 'vitest'
import { activeTransfers, coordinatorLog, transferPlan, jobs, progress, rowCount, showDuration, workerLog } from '../../src/renderer/terminal-show-log'

test('the fake workers scroll at distinct rates and each settles at 100%', () => {
  const rates = jobs.map((job, i) => rowCount(i, job.start + 2000))
  expect(new Set(rates).size).toBe(4)
  expect(rates[0]).toBeGreaterThan(rates[3] * 10)
  expect(workerLog(2, 6000).split('\n').some(line => line.length > 200)).toBe(true)
  for (const [i, job] of jobs.entries()) {
    expect(progress(i, job.start)).toBe(0)
    expect(progress(i, job.end - 1)).toBeLessThan(100)
    expect(progress(i, job.end)).toBe(100)
    expect(workerLog(i, job.end)).toBe(workerLog(i, showDuration + 5000))
  }
})

test('the coordinator shows events from all workers in time order', () => {
  const events = coordinatorLog(5000)
  expect(new Set(events.map(event => event.worker)).size).toBe(4)
  expect(events.map(event => event.at)).toEqual(events.map(event => event.at).sort((a, b) => a - b))
  expect(coordinatorLog(showDuration).at(-1)?.text).toBe('Process exited with code 0')
})

test('both package lanes linger at 100% then reset independently', () => {
  const plan = transferPlan(144)
  expect(transferPlan(177)).not.toEqual(plan)
  for (const lane of [0, 1]) {
    const entries = plan.filter(item => item.lane === lane)
    expect(entries.length).toBeGreaterThan(4)
    for (const [index, entry] of entries.entries()) {
      expect(activeTransfers(plan, entry.start).find(item => item.lane === lane)?.percent).toBe(0)
      expect(activeTransfers(plan, entry.end + 120).find(item => item.lane === lane)?.percent).toBe(100)
      if (index + 1 < entries.length) expect(entries[index + 1].start).toBe(entry.next)
    }
  }
  expect(activeTransfers(plan, showDuration).map(item => item.percent)).toEqual([100, 100])
  expect(coordinatorLog(12000, plan).some(item => item.text.startsWith('[100%]'))).toBe(true)
})
