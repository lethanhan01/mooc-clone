import type { AriaRole, ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/utils/cn'
import type { Tone } from '@/lib/variants'

export type NotificationTone = Tone

const TOAST_TONE_CLASS: Record<string, string> = {
  success: 'border-status-success-border bg-status-success-surface text-status-success-fg',
  danger: 'border-status-danger-border bg-status-danger-surface text-status-danger-fg',
  error: 'border-status-danger-border bg-status-danger-surface text-status-danger-fg',
  warning: 'border-status-warning-border bg-status-warning-surface text-status-warning-fg',
  info: 'border-status-info-border bg-status-info-surface text-status-info-fg',
  accent: 'border-line-accent-subtle bg-surface-card text-fg-primary',
  neutral: 'border-line-subtle bg-surface-elevated text-fg-primary',
}

export function NotificationToast({
  tone,
  message,
  icon,
  action,
  onClose,
  role,
}: Readonly<{
  tone: NotificationTone
  message: ReactNode
  icon?: ReactNode
  action?: ReactNode
  onClose?: () => void
  role?: AriaRole
}>) {
  return (
    <div
      className={cn(
        'rogym-notification-toast grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 rounded-lg border p-3 sm:px-4 text-sm font-semibold opacity-100 shadow-card isolate',
        TOAST_TONE_CLASS[tone] ?? TOAST_TONE_CLASS.success
      )}
      data-tone={tone}
      role={role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}
    >
      {icon && <span className="rogym-notification-toast__icon inline-flex shrink-0 items-center justify-center">{icon}</span>}
      <div className="rogym-notification-toast__message min-w-0 break-words">{message}</div>
      {action && <div className="rogym-notification-toast__action [grid-column:2]">{action}</div>}
      {onClose && (
        <button
          type="button"
          className="rogym-notification-toast__close inline-flex w-7 h-7 -mt-1.5 -mr-1.5 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-current cursor-pointer opacity-70 hover:opacity-100 hover:bg-surface-card-hover transition-opacity"
          onClick={onClose}
          aria-label="Close notification"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}
