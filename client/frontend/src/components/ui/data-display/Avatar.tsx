import { forwardRef, useState, type HTMLAttributes } from 'react'
import { cn } from '@/utils'
import type { Tone, Size } from '@/lib/variants'

const SIZE_CLS: Record<Size, string> = {
  xs: 'h-6 w-6 text-[10px]', sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-base', xl: 'h-16 w-16 text-lg',
}
const TONE_CLS: Record<Tone, string> = {
  accent: 'bg-action-primary-soft text-action-primary border-action-primary-soft-border',
  success: 'bg-status-success-bg text-status-success-fg border-status-success-border',
  warning: 'bg-status-warning-bg text-status-warning-fg border-status-warning-border',
  danger: 'bg-status-danger-bg text-status-danger-fg border-status-danger-border',
  info: 'bg-status-info-bg text-status-info-fg border-status-info-border',
  neutral: 'bg-surface-elevated text-fg-secondary border-line-subtle',
}

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  src?: string | null
  alt?: string
  name?: string
  fallback?: string
  size?: Size
  tone?: Tone
}

export const Avatar = forwardRef<HTMLSpanElement, AvatarProps>(
  ({ src, alt, name, fallback, size = 'md', tone = 'accent', className, ...props }, ref) => {
    const [imgErr, setImgErr] = useState(false)
    const initials = fallback ?? (name ? name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : '?')
    return (
      <span
        ref={ref}
        className={cn('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border font-semibold select-none', SIZE_CLS[size], TONE_CLS[tone], className)}
        {...props}
      >
        {src && !imgErr ? (
          <img src={src} alt={alt ?? name ?? 'Avatar'} onError={() => setImgErr(true)} className="h-full w-full object-cover" />
        ) : (
          <span>{initials}</span>
        )}
      </span>
    )
  }
)
Avatar.displayName = 'Avatar'
