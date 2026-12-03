import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { keyIsComposing } from './scroll'
import { activeTransfers, coordinatorLog, jobs, progress, showDuration, transferPlan, workerLog } from './terminal-show-log'

export const showShortcut = 'terminal-show'
const success = [
  ' ____ _   _  ____ ____ _____ ____ ____ ',
  '/ ___| | | |/ ___/ ___| ____/ ___/ ___|',
  '\\___ \\ | | | |  | |   |  _| \\___ \\___ \\',
  ' ___) | |_| | |__| |___| |___ ___) |__) |',
  '|____/ \\___/ \\____\\____|_____|____/____/',
].join('\n')

function Buffer({ className, testId, children, after }: { className: string; testId?: string; children: ReactNode; after?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [children, after])
  return <div className={'terminal-show-output ' + className} data-testid={testId} ref={ref}>
    <pre aria-hidden="true">{children}</pre>
    {after}
  </div>
}


const last = (value: number) => String(value).padStart(3) + '%'
const blockCells = '█'.repeat(320)
const shadeCells = '░'.repeat(320)
const asciiCells = '='.repeat(320)

function ProgressLine({ tag, value, ascii = false }: { tag: string; value: number; ascii?: boolean }) {
  return <>
    <span>{tag}</span>
    <span className={'terminal-show-bar' + (ascii ? ' terminal-show-bar-ascii' : '')} aria-hidden="true"
      style={{ '--percent': value + '%' } as CSSProperties}>
      [<span className="terminal-show-track">
        {!ascii && <span className="terminal-show-shade">{shadeCells}</span>}
        <span className="terminal-show-fill">{ascii ? asciiCells : blockCells}</span>
        {ascii && value < 100 && <span className="terminal-show-cursor">&gt;</span>}
      </span>]
    </span>
    <span>{last(value)}</span>
  </>
}

function Completion({ transfers }: { transfers: number }) {
  return <div className="terminal-show-completion" role="status">
    <p className="terminal-show-matrix">[DONE] 4 workers exited with code 0</p>
    <pre aria-label="SUCCESS" role="img">{success}</pre>
    <dl>
      <dt>Session report</dt><dd>{transfers} 件のパッケージ風演出が完走。</dd>
      <dt>Network</dt><dd>転送 0 B。接続先なし。どこにも連絡していません。</dd>
      <dt>Workspace</dt><dd>インストール 0 件。ファイル変更 0 件。メモは開始前のまま。</dd>
      <dt>Result</dt><dd>大がかりに見えることに成功。特に何もしていません。</dd>
    </dl>
    <p lang="en">It looked busy, but nothing ran. No network traffic, installs, or file changes.</p>
    <p className="terminal-show-dim">~/workspace $ <span className="terminal-show-idle-cursor">▉</span></p>
  </div>
}

export function TerminalShow() {
  const [run, start] = useState<{ index: number; at: number; transfers: ReturnType<typeof transferPlan> } | null>(null)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!run) return
    const timer = window.setInterval(() => {
      const next = Math.min(showDuration, performance.now() - run.at)
      setElapsed(next)
      if (next === showDuration) window.clearInterval(timer)
    }, 40)
    return () => window.clearInterval(timer)
  }, [run])
  const order = [0, 1, 2, 3, 4].filter(i => i !== (run?.index ?? 4)).concat(run?.index ?? 4)
  return <div className="terminal-show" role="tabpanel" aria-label="Terminal Lab">
    {order.map((pane, slot) => {
      const job = jobs[slot]
      return <section className={'terminal-show-pane' + (slot === 4 ? ' terminal-show-controller' : '')}
        aria-label={'Terminal ' + (pane + 1)} key={pane}>
        <header><span className="terminal-show-lamp" aria-hidden="true" />zsh
          <span className="terminal-show-label">{run ? job?.tag ?? 'SESSION' : '~/workspace'} <span>·</span> tty0{pane + 1}</span>
        </header>
        {!run ? <div className="terminal-show-prompt">
          <span aria-hidden="true"><b>~/workspace</b> <i>git:(main)</i></span>
          <div className="terminal-show-entry"><span aria-hidden="true">$</span><textarea autoFocus={pane === 4} aria-label={'Terminal ' + (pane + 1) + ' input'} autoComplete="off"
            spellCheck={false} maxLength={2000}
            onKeyDown={event => {
              if (event.key !== 'Enter' || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
                || keyIsComposing(event.nativeEvent)) return
              event.preventDefault()
              if (!event.repeat && event.currentTarget.value.trim()) start({ index: pane, at: performance.now(),
                transfers: transferPlan(Math.floor(Math.random() * 2 ** 32)) })
            }} /></div>
        </div> : job ? <Buffer className={'terminal-show-' + job.color}>{workerLog(slot, elapsed)}</Buffer> : <>
          <Buffer className={'terminal-show-coordinator' + (elapsed === showDuration ? ' terminal-show-finished' : '')}
            testId="terminal-show-coordinator"
            after={elapsed === showDuration && <Completion transfers={run.transfers.length} />}>
            <span className="terminal-show-dim">$ pnpm -r run prepare:workspace</span>{'\n'}
            {coordinatorLog(elapsed, run.transfers).map(event => <span key={event.worker + ':' + event.at + ':' + event.text}>
              <span className="terminal-show-dim">{event.stamp}</span>{' '}
              <span className={'terminal-show-' + jobs[event.worker].color}>[{jobs[event.worker].tag}]</span>{' ' + event.text + '\n'}
            </span>)}
          </Buffer>
          <div className="terminal-show-package" aria-hidden="true">
            {activeTransfers(run.transfers, elapsed).map(item => <div key={item.lane} className="terminal-show-lane"
              data-testid="terminal-show-package" data-package={item.path} data-percent={item.percent}>
              <span className="terminal-show-package-name" title={item.path}>{item.path}</span>
              <div className="terminal-show-package-line">
                <ProgressLine tag={item.lane === 0 ? 'fetch' : 'verify'} value={item.percent} ascii />
              </div>
            </div>)}
          </div>
          <div className="terminal-show-progress">
            {jobs.map((item, index) => {
              const value = progress(index, elapsed)
              return <div className={'terminal-show-' + item.color} key={item.tag}
                role="progressbar" aria-valuenow={value} aria-label={item.name}>
                <ProgressLine tag={item.tag} value={value} />
              </div>
            })}
          </div>
        </>}
      </section>
    })}
  </div>
}
