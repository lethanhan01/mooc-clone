import React from 'react'
import { toast as sonnerToast, type ExternalToast } from 'sonner'
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react'
import { NotificationToast } from '@/components/shared/NotificationUI'
import { Button } from '@/components/ui/Button'
import type { Tone } from './tone-styles'

type ToastOptions = ExternalToast & {
  action?: { label: string; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void }
}

const ICONS: Partial<Record<Tone, React.ReactNode>> = {
  success: <CheckCircle2 size={16} />,
  danger: <AlertCircle size={16} />,
  warning: <AlertTriangle size={16} />,
  info: <Info size={16} />,
}

const recent = new Map<string, number>()

function showToast(message: React.ReactNode, tone: Tone, options?: ToastOptions) {
  const key = options?.id !== undefined ? String(options.id) : `${tone}:${String(message)}`
  const now = Date.now()
  const prev = recent.get(key)
  if (options?.id === undefined && prev && now - prev < 1500) return key
  recent.set(key, now)

  const className = ['rogym-sonner-toast', options?.className].filter(Boolean).join(' ')
  const { description: _d, className: _c, action, ...rest } = options ?? {}
  return sonnerToast.custom(
    (t) => (
      <NotificationToast
        tone={tone}
        message={message}
        icon={options?.icon || ICONS[tone]}
        action={
          action ? (
            <Button
              variant="link"
              tone="accent"
              size="sm"
              onClick={(e) => { action.onClick(e); sonnerToast.dismiss(t) }}
              className="rogym-text-link rogym-text-link--accent text-sm font-semibold h-auto p-0"
            >
              {action.label}
            </Button>
          ) : undefined
        }
        onClose={() => sonnerToast.dismiss(t)}
      />
    ),
    { ...rest, className, duration: options?.duration ?? 2000 }
  )
}

export const toast = Object.assign((msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'info', opt), {
  success: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'success', opt),
  error: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'danger', opt),
  danger: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'danger', opt),
  warning: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'warning', opt),
  info: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'info', opt),
  loading: sonnerToast.loading,
  dismiss: sonnerToast.dismiss,
  promise: sonnerToast.promise,
  custom: sonnerToast.custom,
})
