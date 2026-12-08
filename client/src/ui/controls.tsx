import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { XIcon } from './icons'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Filled navy: the main action on a screen or dialog. */
  primary?: boolean
  /** No border or fill: quiet secondary actions. */
  ghost?: boolean
  size?: 'normal' | 'small' | 'icon'
  block?: boolean
}

export function Button({
  primary,
  ghost,
  size = 'normal',
  block,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  const cls = [
    'btn',
    primary && 'primary',
    ghost && 'ghost',
    size === 'small' && 'sm',
    size === 'icon' && 'icon',
    block && 'block',
    className,
  ]
  return <button type={type} className={cls.filter(Boolean).join(' ')} {...rest} />
}

/** Modal dialog: white card over a navy scrim. Esc cancels. */
export function Dialog({
  title,
  onClose,
  children,
  width,
  closeButton,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  width?: number
  /** Show an X in the top-right corner, for dialogs with no Cancel/Close action. */
  closeButton?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        {closeButton ? (
          <div className="dialog-head">
            <h2>{title}</h2>
            <Button ghost size="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              <XIcon />
            </Button>
          </div>
        ) : (
          <h2>{title}</h2>
        )}
        {children}
      </div>
    </div>
  )
}
