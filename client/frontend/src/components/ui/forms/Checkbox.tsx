import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/utils'
import { useFormField } from './FormField'

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label?: ReactNode
  description?: ReactNode
  error?: boolean | string
  onCheckedChange?: (checked: boolean) => void
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ id, label, description, error, checked, defaultChecked, disabled, onChange, onCheckedChange, className, ...props }, ref) => {
    const genId = useId()
    const field = useFormField()
    const inputId = id ?? genId
    const isDis = disabled ?? field?.disabled ?? false

    return (
      <label htmlFor={inputId} className={cn('inline-flex items-start gap-2 select-none', isDis ? 'cursor-not-allowed opacity-50' : 'cursor-pointer', className)}>
        <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
          <input
            ref={ref}
            id={inputId}
            type="checkbox"
            checked={checked}
            defaultChecked={defaultChecked}
            disabled={isDis}
            onChange={(e) => { onChange?.(e); onCheckedChange?.(e.target.checked) }}
            className="peer sr-only"
            {...props}
          />
          <span className="flex h-4 w-4 items-center justify-center rounded border border-line-strong bg-surface-card text-action-primary-fg transition-colors peer-checked:border-action-primary peer-checked:bg-action-primary peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-1">
            <Check size={12} strokeWidth={3} className={checked ? 'opacity-100' : 'opacity-0 peer-checked:opacity-100'} />
          </span>
        </span>
        {label || description || error ? (
          <span className="flex flex-col">
            {label ? <span className="text-sm font-medium text-fg-primary">{label}</span> : null}
            {description ? <span className="text-xs text-fg-muted">{description}</span> : null}
            {typeof error === 'string' && error ? <span className="text-xs text-status-danger-fg">{error}</span> : null}
          </span>
        ) : null}
      </label>
    )
  }
)
Checkbox.displayName = 'Checkbox'
