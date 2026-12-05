import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useMoneyFmt } from '../api'
import { useUI } from '../store'

export const cls = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ')

export function Button({
  variant = 'primary',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'soft'
}) {
  const styles = {
    primary: 'bg-accent text-accentink hover:brightness-110 elev-2 lift font-semibold',
    soft: 'bg-accentsoft text-accent hover:bg-accent/20 font-medium',
    ghost: 'bg-surface2/60 text-ink hover:bg-surface2 border border-line',
    danger: 'bg-neg/10 text-neg hover:bg-neg/20 border border-neg/30'
  }[variant]
  return (
    <button
      className={cls(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
        styles,
        className
      )}
      {...props}
    />
  )
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cls(
        'w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink outline-none transition-all placeholder:text-soft/60 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/20',
        className
      )}
      {...props}
    />
  )
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cls(
        'w-full rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-sm text-ink outline-none transition-all focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/20',
        className
      )}
      {...props}
    />
  )
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-soft">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-soft">{hint}</span>}
    </label>
  )
}

export function Card({
  className,
  children,
  onClick
}: {
  className?: string
  children: React.ReactNode
  onClick?: () => void
}) {
  return (
    <div
      onClick={onClick}
      className={cls(
        'surface-card rounded-2xl border border-line bg-surface p-5',
        onClick && 'cursor-pointer hover:border-accent/40',
        className
      )}
    >
      {children}
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="fadein absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        className={cls(
          'rise scroll-thin relative max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-line bg-surface p-5 pb-7 elev-4 sm:rounded-3xl sm:p-6',
          wide ? 'sm:max-w-2xl' : 'sm:max-w-md'
        )}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line sm:hidden" />
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
          <button
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-full text-soft transition-colors hover:bg-surface2 hover:text-ink"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div className={cls('inline-flex rounded-xl border border-line bg-surface2/70 p-1', className)}>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cls(
            'rounded-lg px-3 py-1.5 text-xs font-semibold transition-all sm:text-sm',
            value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-soft hover:text-ink'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  body,
  action
}: {
  icon: React.ReactNode
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <div className="rise flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface/50 px-6 py-14 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl border border-line bg-surface2 text-2xl">{icon}</div>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <p className="mt-1 max-w-xs text-sm text-soft">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Progress({ value, color }: { value: number; color?: string }) {
  const v = Math.min(1, Math.max(0, value))
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-surface2">
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{
          width: `${v * 100}%`,
          background: color || (value > 1 ? 'var(--negative)' : 'var(--accent)')
        }}
      />
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cls('animate-pulse rounded-2xl bg-surface2/80', className)} />
}

export function Spinner() {
  return <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
}

export function Money({ n, className }: { n: number; className?: string }) {
  const fmt = useMoneyFmt()
  return <span className={cls('tabular-nums', className)}>{fmt(n)}</span>
}

export function Toaster() {
  const { toasts, dismiss } = useUI()
  return (
    <div className="pointer-events-none fixed bottom-24 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2 sm:bottom-6">
      {toasts.map(t => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cls(
            'rise pointer-events-auto rounded-xl border px-4 py-2.5 text-sm font-medium shadow-xl backdrop-blur-md',
            t.tone === 'pos' && 'border-accent/40 bg-accent text-accentink',
            t.tone === 'neg' && 'border-neg/40 bg-neg text-white',
            t.tone === 'neutral' && 'border-line bg-surface text-ink'
          )}
        >
          {t.message}
        </button>
      ))}
    </div>
  )
}
