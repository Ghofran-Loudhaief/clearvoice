import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CircleAlert, CircleCheck, Info, LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-700',
  secondary: 'bg-white text-slate-700 border border-line shadow-card hover:bg-slate-50 hover:border-slate-300',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-white text-red-600 border border-red-200 hover:bg-red-50',
}
const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-[10px]',
  lg: 'h-12 px-6 text-[15px] gap-2.5 rounded-xl',
}

export function buttonClass(variant: Variant = 'primary', size: Size = 'md', extra?: string) {
  return cx(
    'inline-flex items-center justify-center font-medium whitespace-nowrap transition-colors select-none',
    'disabled:opacity-50 disabled:pointer-events-none',
    VARIANTS[variant],
    SIZES[size],
    extra,
  )
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: LucideIcon
  loading?: boolean
}

export function Button({ variant, size, icon: Icon, loading, className, children, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} className={buttonClass(variant, size, className)} disabled={loading || rest.disabled}>
      {loading ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : (
        Icon && <Icon className="size-4 shrink-0" aria-hidden />
      )}
      {children}
    </button>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('rounded-2xl border border-line bg-white shadow-card', className)}>{children}</section>
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </header>
  )
}

const NOTICE = {
  info: { icon: Info, box: 'border-brand-100 bg-brand-50 text-slate-700', tint: 'text-brand-600' },
  error: { icon: CircleAlert, box: 'border-red-200 bg-red-50 text-red-800', tint: 'text-red-500' },
  success: { icon: CircleCheck, box: 'border-emerald-200 bg-emerald-50 text-emerald-900', tint: 'text-emerald-600' },
  warning: { icon: CircleAlert, box: 'border-amber-200 bg-amber-50 text-amber-900', tint: 'text-amber-500' },
}

export function Notice({
  kind = 'info',
  title,
  children,
}: {
  kind?: keyof typeof NOTICE
  title?: string
  children?: ReactNode
}) {
  const { icon: Icon, box, tint } = NOTICE[kind]
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl border px-4 py-3 text-sm leading-relaxed', box)}>
      <Icon className={cx('mt-0.5 size-4 shrink-0', tint)} aria-hidden />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cx(title && 'mt-0.5 opacity-90')}>{children}</div>}
      </div>
    </div>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  to,
  cta,
}: {
  icon: LucideIcon
  title: string
  text: string
  to?: string
  cta?: string
}) {
  return (
    <Card className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
        <Icon className="size-6" aria-hidden />
      </span>
      <h2 className="mt-4 text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-1 max-w-sm text-sm leading-relaxed text-slate-500">{text}</p>
      {to && cta && (
        <Link to={to} className={buttonClass('primary', 'md', 'mt-6')}>
          {cta}
        </Link>
      )}
    </Card>
  )
}

export function ProgressBar({
  percent,
  label,
  onCancel,
}: {
  percent: number
  label: string
  onCancel?: () => void
}) {
  const value = Math.max(0, Math.min(100, Math.round(percent)))
  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate text-sm text-slate-600" role="status">
          {label}
        </p>
        <p className="text-sm font-semibold tabular-nums text-brand-700">{value} %</p>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={label}
        className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-[width] duration-300 ease-out"
          style={{ width: `${Math.max(2, value)}%` }}
        />
      </div>
      {onCancel && (
        <div className="mt-3 text-right">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Annuler
          </Button>
        </div>
      )}
    </div>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string; disabled?: boolean }[]
  label: string
  disabled?: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full rounded-xl bg-slate-100 p-1 sm:w-auto">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled || option.disabled}
          onClick={() => onChange(option.value)}
          className={cx(
            'h-9 flex-1 rounded-[9px] px-4 text-sm font-medium transition-all disabled:opacity-40 sm:flex-none',
            value === option.value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
