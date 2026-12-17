import { Select as RadixSelect } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/utils'
import { useFormField } from './FormField'

const EMPTY_VAL = '__empty__'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps {
  id?: string
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  options?: SelectOption[]
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
  required?: boolean
  clearable?: boolean
  error?: boolean | string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const SIZE_CLS = { sm: 'h-9 px-2.5 text-xs', md: 'h-11 px-3.5 text-sm', lg: 'h-12 px-4 text-base' }

export function Select({
  id, value, defaultValue, onValueChange, options = [], placeholder = 'Chọn một tùy chọn...',
  ariaLabel, disabled, required, error, size = 'md', className,
}: Readonly<SelectProps>) {
  const field = useFormField()
  const hasErr = Boolean(error ?? field?.hasError)
  const isDis = disabled ?? field?.disabled ?? false
  const encode = (v: string) => (v === '' ? EMPTY_VAL : v)
  const decode = (v: string) => (v === EMPTY_VAL ? '' : v)

  return (
    <RadixSelect.Root
      value={value !== undefined ? encode(value) : undefined}
      defaultValue={defaultValue !== undefined ? encode(defaultValue) : undefined}
      onValueChange={(v) => onValueChange?.(decode(v))}
      disabled={isDis}
      required={required ?? field?.required}
    >
      <RadixSelect.Trigger
        id={id ?? field?.id}
        aria-label={ariaLabel}
        data-no-sweep
        className={cn(
          'inline-flex w-full items-center justify-between gap-2 rounded-xl border bg-surface-card text-left text-fg-primary outline-hidden transition-all focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50',
          hasErr ? 'border-status-danger-border focus:ring-status-danger-border' : 'border-line-subtle focus:border-action-primary focus:ring-focus-ring',
          SIZE_CLS[size],
          className
        )}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon><ChevronDown size={15} className="shrink-0 text-fg-muted" /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-modal max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-line-subtle bg-surface-card p-1 text-fg-primary shadow-card"
        >
          <RadixSelect.Viewport className="p-0.5">
            {options.map((opt) => (
              <RadixSelect.Item
                key={opt.value || EMPTY_VAL}
                value={encode(opt.value)}
                disabled={opt.disabled}
                className="relative flex cursor-pointer select-none items-center rounded-lg py-2 pl-8 pr-3 text-sm text-fg-primary outline-hidden data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-surface-card-hover"
              >
                <span className="absolute left-2.5 flex h-4 w-4 items-center justify-center">
                  <RadixSelect.ItemIndicator><Check size={14} className="text-action-primary" /></RadixSelect.ItemIndicator>
                </span>
                <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  )
}
