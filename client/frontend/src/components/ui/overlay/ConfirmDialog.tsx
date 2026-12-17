import { useEffect, type ReactNode } from 'react'
import { AlertTriangle, Info, X } from 'lucide-react'
import { Button } from '../actions/Button'

export interface ConfirmDialogProps {
  open: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
  title: string
  description: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'danger' | 'primary' | 'warning'
  loading?: boolean
  icon?: ReactNode
}

export function ConfirmDialog({
  open, onClose, onConfirm, title, description,
  confirmLabel, cancelLabel = 'Hủy', variant = 'primary', loading = false, icon,
}: Readonly<ConfirmDialogProps>) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !loading) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, loading, onClose])

  if (!open) return null
  const isDanger = variant === 'danger'
  const isWarning = variant === 'warning'
  const iconWrap = isDanger
    ? 'bg-status-danger-bg text-status-danger-fg'
    : isWarning ? 'bg-status-warning-bg text-status-warning-fg' : 'bg-action-accent-soft text-action-accent'

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-2xl border border-line-subtle bg-surface-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-5 py-3.5">
          <h3 className="text-base font-bold text-fg-primary">{title}</h3>
          <button type="button" onClick={onClose} disabled={loading} aria-label="Đóng" data-no-sweep className="rounded-lg p-1 text-fg-muted hover:bg-surface-card-hover hover:text-fg-primary">
            <X size={18} />
          </button>
        </div>
        <div className="flex flex-col items-center gap-4 px-5 py-5 text-center sm:flex-row sm:items-start sm:text-left">
          {icon ?? (
            <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${iconWrap}`}>
              {isDanger || isWarning ? <AlertTriangle size={24} /> : <Info size={24} />}
            </div>
          )}
          <div className="text-sm leading-relaxed text-fg-secondary">{description}</div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line-subtle px-5 py-3.5">
          <Button variant="outline" onClick={onClose} disabled={loading}>{cancelLabel}</Button>
          <Button
            variant={isDanger ? 'danger' : 'primary'}
            className={isWarning ? 'bg-status-warning-solid text-status-warning-on-solid hover:opacity-90 border-transparent' : undefined}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel ?? (isDanger ? 'Xóa' : 'Xác nhận')}
          </Button>
        </div>
      </div>
    </div>
  )
}
