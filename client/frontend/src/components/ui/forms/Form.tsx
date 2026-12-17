import { forwardRef, type FormHTMLAttributes } from 'react'
import { cn } from '@/utils'

export interface FormProps extends FormHTMLAttributes<HTMLFormElement> {
  preventEnterSubmit?: boolean
}

export const Form = forwardRef<HTMLFormElement, FormProps>(
  ({ children, className, noValidate = true, preventEnterSubmit = false, role, onKeyDown, onSubmit, ...props }, ref) => {
    const resolvedRole = role ?? (props['aria-label'] || props['aria-labelledby'] ? 'form' : undefined)
    return (
      <form
        ref={ref}
        className={cn(className)}
        noValidate={noValidate}
        role={resolvedRole}
        onKeyDown={(e) => {
          onKeyDown?.(e)
          if (preventEnterSubmit && e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
            const t = (e.target as HTMLInputElement).type?.toLowerCase()
            if (!['button', 'submit', 'reset', 'checkbox', 'radio'].includes(t)) e.preventDefault()
          }
        }}
        onSubmit={(e) => { e.preventDefault(); onSubmit?.(e) }}
        {...props}
      >
        {children}
      </form>
    )
  }
)
Form.displayName = 'Form'
