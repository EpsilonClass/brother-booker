import { useEffect, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Default action: drawn with the extra black outline. */
  primary?: boolean
  /** Active toggle in a segmented group. */
  on?: boolean
  size?: 'normal' | 'small' | 'square'
}

export function Button({ primary, on, size = 'normal', className = '', type = 'button', ...rest }: ButtonProps) {
  const cls = [
    'btn',
    primary && 'default',
    on && 'on',
    size === 'small' && 'small-btn',
    size === 'square' && 'square',
    className,
  ]
  return <button type={type} className={cls.filter(Boolean).join(' ')} {...rest} />
}

export function GroupBox({
  caption,
  children,
  className = '',
  style,
}: {
  caption: string
  children: ReactNode
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <fieldset className={`group ${className}`} style={{ margin: 0, minWidth: 0, ...style }}>
      <legend className="caption">{caption}</legend>
      {children}
    </fieldset>
  )
}

export function Combo({ width, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { width?: number }) {
  return (
    <span className="combo" style={{ width }}>
      <select {...rest} />
    </span>
  )
}

/** Sunken white bar filled with separate blocks, never a smooth fill. */
export function ProgressBar({ value, max, width = 150 }: { value: number; max: number; width?: number }) {
  const slots = Math.floor((width - 6 + 2) / 10)
  const filled = max > 0 ? Math.round((Math.min(value, max) / max) * slots) : 0
  return (
    <div className="progress" style={{ width }} role="progressbar" aria-valuenow={value} aria-valuemax={max}>
      {Array.from({ length: filled }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}

/** Modal dialog: black (navy) title strip, not draggable, dims the window. Esc cancels. */
export function Dialog({
  title,
  onClose,
  children,
  width,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  width?: number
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
        <div className="title">{title}</div>
        <div className="body">{children}</div>
      </div>
    </div>
  )
}
