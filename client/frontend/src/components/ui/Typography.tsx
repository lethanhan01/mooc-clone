import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6
export type HeadingSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'
export type TextTone = 'default' | 'muted' | 'dim' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral'

const HEADING_SIZES: Record<HeadingSize, string> = {
  xs: 'text-base font-semibold', sm: 'text-lg', md: 'text-xl', lg: 'text-2xl', xl: 'text-3xl', '2xl': 'text-4xl font-black', '3xl': 'text-5xl font-black',
}
const DEFAULT_H_SIZE: Record<HeadingLevel, HeadingSize> = { 1: '2xl', 2: 'xl', 3: 'lg', 4: 'md', 5: 'sm', 6: 'xs' }
const TONE_CLS: Record<TextTone, string> = {
  default: 'text-fg-primary', muted: 'text-fg-secondary', dim: 'text-fg-dim', accent: 'text-action-accent',
  success: 'text-status-success-fg', warning: 'text-status-warning-fg', danger: 'text-status-danger-fg',
  info: 'text-status-info-fg', neutral: 'text-fg-muted',
}

export interface HeadingProps extends Omit<HTMLAttributes<HTMLHeadingElement>, 'color'> {
  level?: HeadingLevel; as?: `h${HeadingLevel}`; size?: HeadingSize; tone?: Exclude<TextTone, 'dim'>; truncate?: boolean
}
export const Heading = forwardRef<HTMLHeadingElement, HeadingProps>(
  ({ level = 2, as, size, tone = 'default', truncate, className, children, ...props }, ref) =>
    createElement(as ?? `h${level}`, {
      ref,
      className: cn('font-bold tracking-tight', HEADING_SIZES[size ?? DEFAULT_H_SIZE[level]], TONE_CLS[tone], truncate && 'truncate', className),
      ...props,
    }, children)
)
Heading.displayName = 'Heading'

const TEXT_VARIANTS = {
  body: 'text-base leading-relaxed', caption: 'text-xs leading-normal',
  overline: 'text-xs uppercase tracking-wider font-semibold', lead: 'text-lg leading-relaxed', code: 'font-mono text-xs',
}
const TEXT_SIZES = { xs: 'text-xs', sm: 'text-sm', md: 'text-base', lg: 'text-lg', xl: 'text-xl' }
const WEIGHTS = { normal: 'font-normal', medium: 'font-medium', semibold: 'font-semibold', bold: 'font-bold' }
const CLAMP: Record<number, string> = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3', 4: 'line-clamp-4', 5: 'line-clamp-5', 6: 'line-clamp-6' }

export interface TextProps extends Omit<HTMLAttributes<HTMLElement>, 'color'> {
  as?: 'span' | 'p' | 'strong' | 'em' | 'small' | 'time' | 'code' | 'label'
  variant?: keyof typeof TEXT_VARIANTS; size?: keyof typeof TEXT_SIZES; weight?: keyof typeof WEIGHTS
  tone?: TextTone; truncate?: boolean; clamp?: 1 | 2 | 3 | 4 | 5 | 6; dateTime?: string
}
export const Text = forwardRef<HTMLElement, TextProps>(
  ({ as = 'span', variant = 'body', size, weight = 'normal', tone = 'default', truncate, clamp, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      className: cn(TEXT_VARIANTS[variant], size && TEXT_SIZES[size], WEIGHTS[weight], TONE_CLS[tone], truncate && 'truncate', clamp && CLAMP[clamp], className),
      ...props,
    }, children)
)
Text.displayName = 'Text'
