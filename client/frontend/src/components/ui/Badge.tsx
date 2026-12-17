import { forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import { toneClasses, type Emphasis, type Size, type Tone } from '@/utils/tone-styles'

const SIZE_CLS: Record<Size, string> = { xs: 'h-5 px-2 text-[10px] gap-1', sm: 'h-6 px-2.5 text-xs gap-1.5', md: 'h-7 px-3 text-xs gap-1.5', lg: 'h-8 px-3.5 text-sm gap-2', xl: 'h-9 px-4 text-sm gap-2' }

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone; emphasis?: Emphasis; size?: Size; variant?: 'pill' | 'rounded'
}
export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ tone = 'neutral', emphasis = 'subtle', size = 'md', variant = 'pill', className, children, ...props }, ref) => (
    <span ref={ref} className={cn('inline-flex items-center justify-center border font-semibold select-none shrink-0 transition-colors', variant === 'rounded' ? 'rounded-md' : 'rounded-full', SIZE_CLS[size], toneClasses(tone, emphasis), className)} {...props}>
      {children}
    </span>
  )
)
Badge.displayName = 'Badge'
