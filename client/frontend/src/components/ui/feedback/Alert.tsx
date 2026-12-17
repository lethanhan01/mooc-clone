import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from '@/utils'
import { toneClasses } from '@/lib/tone-styles'
import type { Tone, Emphasis } from '@/lib/variants'

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: Tone
  emphasis?: Emphasis
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  onClose?: () => void
}

const ICONS: Record<Tone, typeof Info> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: AlertCircle,
  info: Info,
  neutral: Info,
  accent: Info,
}

export const Alert = forwardRef<HTMLDivElement, AlertProps>(
  ({ tone = 'info', emphasis = 'subtle', title, description, action, onClose, className, children, role, ...props }, ref) => {
    const IconComp = ICONS[tone]
    return (
      <div
        ref={ref}
        role={role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}
        className={cn('relative flex items-start gap-3 rounded-xl border p-3.5 text-sm', toneClasses(tone, emphasis), className)}
        {...props}
      >
        <IconComp size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          {title ? <h4 className="mb-0.5 font-semibold tracking-wide text-inherit">{title}</h4> : null}
          {description ? <p className="text-xs sm:text-sm leading-relaxed opacity-90">{description}</p> : null}
          {children}
          {action ? <div className="mt-2.5 flex items-center gap-2">{action}</div> : null}
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Đóng thông báo" data-no-sweep className="rounded-lg p-1 opacity-75 hover:opacity-100">
            <X size={16} />
          </button>
        ) : null}
      </div>
    )
  }
)
Alert.displayName = 'Alert'
