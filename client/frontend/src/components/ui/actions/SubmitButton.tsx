import { forwardRef } from 'react'
import { Button, type ButtonProps } from './Button'

export interface SubmitButtonProps extends Omit<ButtonProps, 'type'> {}

export const SubmitButton = forwardRef<HTMLButtonElement, SubmitButtonProps>(
  ({ loading = false, loadingText, disabled, children, ...props }, ref) => (
    <Button ref={ref} type="submit" loading={loading} loadingText={loadingText} disabled={disabled || loading} {...props}>
      {children}
    </Button>
  )
)
SubmitButton.displayName = 'SubmitButton'
