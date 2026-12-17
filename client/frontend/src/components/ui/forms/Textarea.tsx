import { forwardRef, type TextareaHTMLAttributes } from 'react'
import { cn } from '@/utils'
import { useFormField } from './FormField'

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean | string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ id, error, disabled, required, className, rows = 3, ...props }, ref) => {
    const field = useFormField()
    const hasErr = Boolean(error ?? field?.hasError)
    const isDis = disabled ?? field?.disabled ?? false
    return (
      <textarea
        ref={ref}
        id={id ?? field?.id}
        rows={rows}
        disabled={isDis}
        required={required ?? field?.required}
        aria-invalid={hasErr || undefined}
        aria-describedby={field ? (field.hasError ? field.errorId : field.hintId) : undefined}
        className={cn(
          'w-full rounded-xl border bg-surface-card px-3.5 py-2.5 text-sm text-fg-primary outline-hidden transition-all placeholder:text-fg-muted focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50',
          hasErr ? 'border-status-danger-border focus:ring-status-danger-border' : 'border-line-subtle focus:border-action-primary focus:ring-focus-ring',
          className
        )}
        {...props}
      />
    )
  }
)
Textarea.displayName = 'Textarea'
