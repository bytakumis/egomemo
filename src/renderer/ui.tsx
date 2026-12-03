import { msg } from './store'
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react'
import { X } from 'lucide-react'
import { fileType } from '../shared/model'
import { Braces, FileText, File, FileImage, FileCode2, FileSpreadsheet, FileType2, Folder, Workflow } from 'lucide-react'

function escape(event: KeyboardEvent) { return event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 }

export function useDisclosureDismissal() {
  useEffect(() => {
    const close = (target?: EventTarget | null, keyboard = false) => {
      const menus = document.querySelectorAll<HTMLDetailsElement>('details.anchored-menu[open], details.node-actions[open]')
      for (const menu of menus) {
        if (target instanceof Node && menu.contains(target)) continue
        const restoreFocus = keyboard && menu.contains(document.activeElement)
        menu.open = false
        if (restoreFocus) menu.querySelector('summary')?.focus()
      }
      return menus.length > 0
    }
    const outside = (event: PointerEvent) => close(event.target)
    const blur = () => close()
    const key = (event: KeyboardEvent) => {
      if (escape(event) && close(null, true)) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', blur)
    }
  }, [])
}

export function usePopoverDismissal(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const onClose = useRef(close)
  onClose.current = close
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !ref.current?.contains(event.target)) onClose.current()
    }
    const key = (event: KeyboardEvent) => {
      if (escape(event)) {
        if (ref.current?.contains(document.activeElement)) {
          event.preventDefault()
          event.stopPropagation()
          ref.current.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
        }
        onClose.current()
      }
    }
    const blur = () => onClose.current()
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', blur)
    }
  }, [ref, open])
}

export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className={'button ' + className} />
}
export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} {...props} className={'icon-button ' + className}>{children}</button>
}
export function FileIcon({ path, directory = false }: { path: string; directory?: boolean }) {
  const kind = fileType(path)
  const Icon = directory ? Folder : kind === 'markdown' || kind === 'text' ? FileText
    : kind === 'image' || kind === 'svg' ? FileImage : kind === 'json' || kind === 'yaml' ? Braces
      : kind === 'pdf' ? FileType2 : kind === 'csv' ? FileSpreadsheet : kind === 'mermaid' ? Workflow
        : kind === 'html' ? FileCode2 : File
  return <Icon className={'file-icon file-' + (directory ? 'folder' : kind)} size={14} />
}
export function Dialog({ label, children, close, className = '' }: { label: string; children: ReactNode; close: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={label} className={'overlay-dialog ' + className}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="dialog-inner">
      <header className="dialog-header"><h2>{label}</h2><IconButton label={msg('閉じる')} onClick={close}><X size={15} /></IconButton></header>
      {children}
    </div>
  </dialog>
}
type PromptProps = { label: string; value?: string; submit: (value: string) => void; close: () => void }
export function Prompt({ label, value = '', submit, close }: PromptProps) {
  return <Dialog label={label} close={close}>
    <form className="dialog-form" onSubmit={event => {
      event.preventDefault()
      const name = new FormData(event.currentTarget).get('value')?.toString().trim()
      if (name) { submit(name); close() }
    }}>
      <input aria-label={label} name="value" defaultValue={value} maxLength={192} required autoFocus onFocus={event => event.target.select()} />
      <div className="dialog-actions"><Button onClick={close}>{msg('キャンセル')}</Button><Button type="submit" className="primary">{msg('保存')}</Button></div>
    </form>
  </Dialog>
}
export function Unavailable({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="unavailable"><strong>{title}</strong>{detail && <p>{detail}</p>}{children}</div>
}
