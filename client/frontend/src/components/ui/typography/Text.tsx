import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils'

export type TextTag = 'span' | 'p' | 'strong' | 'em' | 'small' | 'time' | 'code' | 'label'
export type TextTone = 'default' | 'muted' | 'dim' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral'

const VARIANT_CLS = {
  body: 'text-base leading-relaxed', caption: 'text-xs leading-normal',
  overline: 'text-xs uppercase tracking-wider font-semibold', lead: 'text-lg leading-relaxed', code: 'font-mono text-xs',
}
const SIZE_CLS = { xs: 'text-xs', sm: 'text-sm', md: 'text-base', lg: 'text-lg', xl: 'text-xl' }
const WEIGHT_CLS = { normal: 'font-normal', medium: 'font-medium', semibold: 'font-semibold', bold: 'font-bold' }
const TONE_CLS: Record<TextTone, string> = {
  default: 'text-fg-primary', muted: 'text-fg-secondary', dim: 'text-fg-dim', accent: 'text-action-accent',
  success: 'text-status-success-fg', warning: 'text-status-warning-fg', danger: 'text-status-danger-fg',
  info: 'text-status-info-fg', neutral: 'text-fg-muted',
}
const CLAMP_CLS: Record<number, string> = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3', 4: 'line-clamp-4', 5: 'line-clamp-5', 6: 'line-clamp-6' }

export interface TextProps extends Omit<HTMLAttributes<HTMLElement>, 'color'> {
  as?: TextTag
  variant?: keyof typeof VARIANT_CLS
  size?: keyof typeof SIZE_CLS
  weight?: keyof typeof WEIGHT_CLS
  tone?: TextTone
  truncate?: boolean
  clamp?: 1 | 2 | 3 | 4 | 5 | 6
  dateTime?: string
}

export const Text = forwardRef<HTMLElement, TextProps>(
  ({ as = 'span', variant = 'body', size, weight = 'normal', tone = 'default', truncate, clamp, className, children, ...props }, ref) =>
    createElement(
      as,
      { ref, className: cn(VARIANT_CLS[variant], size && SIZE_CLS[size], WEIGHT_CLS[weight], TONE_CLS[tone], truncate && 'truncate', clamp && CLAMP_CLS[clamp], className), ...props },
      children
    )
)
Text.displayName = 'Text'
