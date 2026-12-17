import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cn } from '@/utils'
import { Button } from '../actions/Button'

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: ReactNode
  title?: ReactNode
  description?: ReactNode
  actionLabel?: string
  onAction?: () => void
  action?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  bordered?: boolean
}

const SIZES = {
  sm: { box: 'py-6 px-4 gap-1.5', icon: 'h-8 w-8 rounded-lg', iconPx: 16, title: 'text-xs font-semibold', desc: 'text-[11px]' },
  md: { box: 'py-10 px-6 gap-2', icon: 'h-12 w-12 rounded-xl', iconPx: 22, title: 'text-sm font-semibold', desc: 'text-xs' },
  lg: { box: 'py-16 px-8 gap-3', icon: 'h-16 w-16 rounded-2xl', iconPx: 30, title: 'text-base font-bold', desc: 'text-sm' },
}

export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ icon, title = 'Không có dữ liệu', description, actionLabel, onAction, action, size = 'md', bordered, className, ...props }, ref) => {
    const s = SIZES[size]
    return (
      <div
        ref={ref}
        className={cn('flex flex-col items-center justify-center text-center', s.box, bordered && 'rounded-2xl border border-dashed border-line-subtle bg-surface-sunken', className)}
        {...props}
      >
        <div className={cn('flex items-center justify-center bg-surface-sunken text-fg-dim', s.icon)}>
          {icon ?? <Inbox size={s.iconPx} />}
        </div>
        <div className="max-w-sm space-y-1">
          {title ? <h4 className={cn('text-fg-primary', s.title)}>{title}</h4> : null}
          {description ? <p className={cn('leading-relaxed text-fg-dim', s.desc)}>{description}</p> : null}
        </div>
        {action || (actionLabel && onAction) ? (
          <div className="mt-2">
            {action ?? <Button variant="outline" size={size === 'sm' ? 'xs' : 'sm'} onClick={onAction}>{actionLabel}</Button>}
          </div>
        ) : null}
      </div>
    )
  }
)
EmptyState.displayName = 'EmptyState'
