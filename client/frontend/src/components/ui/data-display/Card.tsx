import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils'
import type { Tone } from '@/lib/variants'

const VARIANT_CLS = {
  default: 'rounded-2xl md:rounded-[24px] border border-line-accent-subtle bg-surface-card shadow-md',
  compact: 'rounded-xl md:rounded-2xl border border-line-accent-subtle bg-surface-card shadow-xs',
  interactive: 'rounded-xl md:rounded-2xl border border-line-accent-subtle bg-surface-card shadow-xs hover:-translate-y-0.5 hover:border-line-accent-hover hover:bg-surface-card-hover cursor-pointer',
  glass: 'rounded-2xl md:rounded-[24px] border border-line-subtle bg-surface-overlay shadow-glass backdrop-blur-xl',
  bordered: 'rounded-2xl md:rounded-[24px] border-2 border-line-accent-subtle bg-surface-card shadow-md',
  elevated: 'rounded-2xl md:rounded-[24px] border border-line-subtle bg-surface-card shadow-2xl',
}
const PAD_CLS = { none: 'p-0', xs: 'p-2.5 sm:p-3', sm: 'p-3.5 sm:p-4 md:p-5', md: 'p-4 sm:p-5 md:p-6', lg: 'p-5 sm:p-6 md:p-8' }
const TONE_CLS: Record<Tone, string> = {
  neutral: '', accent: 'border-action-accent/40 bg-action-accent/[0.04]',
  success: 'border-status-success-border bg-status-success-bg/15', warning: 'border-status-warning-border bg-status-warning-bg/15',
  danger: 'border-status-danger-border bg-status-danger-bg/15', info: 'border-status-info-border bg-status-info-bg/15',
}

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'article' | 'section' | 'li' | 'aside'
  variant?: keyof typeof VARIANT_CLS
  padding?: keyof typeof PAD_CLS
  tone?: Tone
}

export const Card = forwardRef<HTMLElement, CardProps>(
  ({ as = 'div', variant = 'default', padding = 'md', tone = 'neutral', className, children, ...props }, ref) =>
    createElement(
      as,
      { ref, className: cn('relative overflow-hidden text-fg-primary transition-all duration-200', VARIANT_CLS[variant], PAD_CLS[padding], TONE_CLS[tone], className), ...props },
      children
    )
)
Card.displayName = 'Card'
