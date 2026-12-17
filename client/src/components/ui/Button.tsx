import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { cn } from '@/utils/cn'
import type { Size, Tone } from '@/utils/tone-styles'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'outline-white' | 'ghost' | 'danger' | 'link' | 'plain'
export type ButtonSize = Size | 'icon'

export interface BaseButtonProps {
  variant?: ButtonVariant
  tone?: Tone
  size?: ButtonSize
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  loading?: boolean
  loadingText?: string
  fullWidth?: boolean
}

const VARIANT_CLS: Record<ButtonVariant, string> = {
  primary: 'bg-action-primary text-action-primary-fg hover:bg-action-primary-hover border border-transparent shadow-xs rogym-sweep',
  secondary: 'bg-surface-elevated text-fg-primary hover:bg-surface-card-hover border border-line-subtle shadow-xs rogym-sweep',
  outline: 'bg-transparent text-fg-primary border border-line-subtle hover:bg-surface-card-hover hover:border-line-strong rogym-sweep',
  'outline-white': 'bg-transparent text-fg-primary border border-line-subtle hover:bg-surface-card-hover hover:border-line-strong rogym-sweep',
  ghost: 'bg-transparent text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary border-0',
  danger: 'bg-status-danger-solid text-status-danger-on-solid hover:opacity-90 border border-transparent shadow-xs rogym-sweep',
  link: 'bg-transparent text-action-primary underline-offset-4 hover:underline border-0 p-0 h-auto',
  plain: 'bg-transparent p-0 border-0',
}

const SIZE_CLS: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-lg',
  sm: 'h-8 px-3 text-xs gap-2 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-xl',
  lg: 'h-12 px-5 text-base gap-2.5 rounded-xl',
  xl: 'h-14 px-6 text-lg gap-3 rounded-2xl',
  icon: 'h-10 w-10 p-0 rounded-xl',
}

const TONE_CLS: Partial<Record<Tone, string>> = {
  accent: 'text-action-accent border-line-accent-subtle hover:bg-action-accent-soft',
  danger: 'text-status-danger-fg border-status-danger-border hover:bg-status-danger-surface',
  success: 'text-status-success-fg border-status-success-border hover:bg-status-success-surface',
  warning: 'text-status-warning-fg border-status-warning-border hover:bg-status-warning-surface',
}

function btnClass({ variant = 'primary', tone, size = 'md', fullWidth }: BaseButtonProps, className?: string) {
  return cn(
    'relative inline-flex items-center justify-center font-medium select-none shrink-0 transition-all duration-150 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50',
    VARIANT_CLS[variant],
    SIZE_CLS[size],
    tone && (variant === 'outline' || variant === 'ghost' || variant === 'link') && TONE_CLS[tone],
    fullWidth && 'w-full',
    className
  )
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, BaseButtonProps {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'primary', tone, size = 'md', leftIcon, rightIcon, loading, loadingText, fullWidth, disabled, className, children, type = 'button', ...props }, ref) => (
    <button ref={ref} type={type} disabled={disabled || loading} className={btnClass({ variant, tone, size, fullWidth }, className)} {...props}>
      {loading ? <Loader2 size={16} className="animate-spin shrink-0" /> : leftIcon}
      {loading && loadingText ? loadingText : children}
      {!loading && rightIcon}
    </button>
  )
)
Button.displayName = 'Button'

export interface ButtonLinkProps extends Omit<LinkProps, 'color'>, BaseButtonProps {}

export const ButtonLink = forwardRef<HTMLAnchorElement, ButtonLinkProps>(
  ({ variant = 'primary', tone, size = 'md', leftIcon, rightIcon, fullWidth, className, children, ...props }, ref) => (
    <Link ref={ref} className={btnClass({ variant, tone, size, fullWidth }, className)} {...props}>
      {leftIcon}{children}{rightIcon}
    </Link>
  )
)
ButtonLink.displayName = 'ButtonLink'

export const SubmitButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'type'>>(
  ({ loading = false, disabled, children, ...props }, ref) => (
    <Button ref={ref} type="submit" loading={loading} disabled={disabled || loading} {...props}>{children}</Button>
  )
)
SubmitButton.displayName = 'SubmitButton'
