import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils'

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6
export type HeadingSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'
export type HeadingTone = 'default' | 'accent' | 'muted' | 'success' | 'warning' | 'danger' | 'info' | 'neutral'

const SIZE_CLS: Record<HeadingSize, string> = {
  xs: 'text-base font-semibold', sm: 'text-lg', md: 'text-xl', lg: 'text-2xl', xl: 'text-3xl', '2xl': 'text-4xl font-black', '3xl': 'text-5xl font-black',
}
const DEFAULT_SIZE: Record<HeadingLevel, HeadingSize> = { 1: '2xl', 2: 'xl', 3: 'lg', 4: 'md', 5: 'sm', 6: 'xs' }
const TONE_CLS: Record<HeadingTone, string> = {
  default: 'text-fg-primary', accent: 'text-action-accent', muted: 'text-fg-secondary',
  success: 'text-status-success-fg', warning: 'text-status-warning-fg', danger: 'text-status-danger-fg',
  info: 'text-status-info-fg', neutral: 'text-fg-muted',
}

export interface HeadingProps extends Omit<HTMLAttributes<HTMLHeadingElement>, 'color'> {
  level?: HeadingLevel
  as?: `h${HeadingLevel}`
  size?: HeadingSize
  tone?: HeadingTone
  truncate?: boolean
}

export const Heading = forwardRef<HTMLHeadingElement, HeadingProps>(
  ({ level = 2, as, size, tone = 'default', truncate, className, children, ...props }, ref) =>
    createElement(
      as ?? `h${level}`,
      { ref, className: cn('font-bold tracking-tight', SIZE_CLS[size ?? DEFAULT_SIZE[level]], TONE_CLS[tone], truncate && 'truncate', className), ...props },
      children
    )
)
Heading.displayName = 'Heading'
