import { createContext, forwardRef, useContext, useId, useMemo, type FormHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/utils/cn'

export interface FormFieldContextValue {
  id: string; errorId: string; hintId: string; hasError: boolean; error?: string | null; required?: boolean; disabled?: boolean
}
const FormFieldContext = createContext<FormFieldContextValue | null>(null)
export const useFormField = () => useContext(FormFieldContext)

export interface FormProps extends FormHTMLAttributes<HTMLFormElement> { preventEnterSubmit?: boolean }
export const Form = forwardRef<HTMLFormElement, FormProps>(
  ({ children, className, noValidate = true, preventEnterSubmit = false, role, onKeyDown, onSubmit, ...props }, ref) => (
    <form
      ref={ref}
      className={cn(className)}
      noValidate={noValidate}
      role={role ?? (props['aria-label'] || props['aria-labelledby'] ? 'form' : undefined)}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (preventEnterSubmit && e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
          const t = (e.target as HTMLInputElement).type?.toLowerCase()
          if (!['button', 'submit', 'reset', 'checkbox', 'radio'].includes(t)) e.preventDefault()
        }
      }}
      onSubmit={(e) => { e.preventDefault(); onSubmit?.(e) }}
      {...props}
    >{children}</form>
  )
)
Form.displayName = 'Form'

export interface FormFieldProps extends HTMLAttributes<HTMLDivElement> {
  label?: ReactNode; required?: boolean; hint?: ReactNode; error?: string | null
  id?: string; htmlFor?: string; fullWidth?: boolean; disabled?: boolean; children: ReactNode
}
export const FormField = forwardRef<HTMLDivElement, FormFieldProps>(
  ({ label, required, hint, error, id: customId, htmlFor, fullWidth = true, disabled = false, className, children, ...props }, ref) => {
    const genId = useId()
    const id = customId ?? htmlFor ?? genId
    const errorId = `${id}-error`
    const hintId = `${id}-hint`
    const hasError = Boolean(error)
    const ctx = useMemo(() => ({ id, errorId, hintId, hasError, error, required, disabled }), [id, errorId, hintId, hasError, error, required, disabled])

    return (
      <FormFieldContext.Provider value={ctx}>
        <div ref={ref} className={cn('flex flex-col gap-1.5', fullWidth && 'w-full', className)} {...props}>
          {label ? (
            <label htmlFor={id} className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-fg-secondary select-none">
              <span>{label}</span>
              {required ? <span className="font-bold text-status-danger-fg" aria-hidden="true">*</span> : null}
            </label>
          ) : null}
          {children}
          {error ? <p id={errorId} role="alert" className="text-xs font-medium text-status-danger-fg">{error}</p>
            : hint ? <p id={hintId} className="text-xs text-fg-dim">{hint}</p> : null}
        </div>
      </FormFieldContext.Provider>
    )
  }
)
FormField.displayName = 'FormField'
