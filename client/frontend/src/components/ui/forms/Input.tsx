import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/utils'
import { useFormField } from './FormField'

const SIZE_CLS = { sm: 'h-9 px-2.5 text-xs gap-1.5', md: 'h-11 px-3.5 text-sm gap-2', lg: 'h-12 px-4 text-base gap-2.5' }

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: keyof typeof SIZE_CLS
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  error?: boolean | string
  fullWidth?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ id, type = 'text', size = 'md', leftIcon, rightIcon, error, fullWidth = true, disabled, required, className, ...props }, ref) => {
    const field = useFormField()
    const [showPwd, setShowPwd] = useState(false)
    const isPwd = type === 'password'
    const hasErr = Boolean(error ?? field?.hasError)
    const isDis = disabled ?? field?.disabled ?? false

    return (
      <div
        className={cn(
          'relative flex items-center rounded-xl border bg-surface-card text-fg-primary transition-all focus-within:ring-2 focus-within:ring-offset-1',
          hasErr ? 'border-status-danger-border focus-within:ring-status-danger-border' : 'border-line-subtle focus-within:border-action-primary focus-within:ring-focus-ring',
          SIZE_CLS[size],
          fullWidth ? 'w-full' : 'w-auto inline-flex',
          isDis && 'cursor-not-allowed bg-surface-sunken opacity-50',
          className
        )}
      >
        {leftIcon ? <span className="shrink-0 text-fg-muted">{leftIcon}</span> : null}
        <input
          ref={ref}
          id={id ?? field?.id}
          type={isPwd && showPwd ? 'text' : type}
          disabled={isDis}
          required={required ?? field?.required}
          aria-invalid={hasErr || undefined}
          aria-describedby={field ? (field.hasError ? field.errorId : field.hintId) : undefined}
          className="h-full w-full border-0 bg-transparent p-0 font-body text-inherit outline-hidden placeholder:text-fg-muted disabled:cursor-not-allowed"
          {...props}
        />
        {isPwd ? (
          <button
            type="button"
            tabIndex={-1}
            data-no-sweep
            aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            onClick={() => setShowPwd((v) => !v)}
            className="shrink-0 text-fg-muted hover:text-fg-primary"
          >
            {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        ) : rightIcon ? (
          <span className="shrink-0 text-fg-muted">{rightIcon}</span>
        ) : null}
      </div>
    )
  }
)
Input.displayName = 'Input'
