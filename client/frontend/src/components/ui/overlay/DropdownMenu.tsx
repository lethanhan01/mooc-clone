import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { DropdownMenu as RadixDropdownMenu } from 'radix-ui'
import { cn } from '@/utils'

export const DropdownMenu = RadixDropdownMenu.Root
export const DropdownMenuTrigger = RadixDropdownMenu.Trigger

export const DropdownMenuContent = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Content>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content>
>(({ className, sideOffset = 6, align = 'end', ...props }, ref) => (
  <RadixDropdownMenu.Portal>
    <RadixDropdownMenu.Content
      ref={ref}
      sideOffset={sideOffset}
      align={align}
      className={cn(
        'z-dropdown min-w-[10rem] overflow-hidden rounded-xl border border-line-subtle bg-surface-card p-1.5 text-fg-primary shadow-card',
        className
      )}
      {...props}
    />
  </RadixDropdownMenu.Portal>
))
DropdownMenuContent.displayName = 'DropdownMenuContent'

export const DropdownMenuItem = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Item>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> & { destructive?: boolean }
>(({ className, destructive, ...props }, ref) => (
  <RadixDropdownMenu.Item
    ref={ref}
    className={cn(
      'relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-fg-secondary outline-hidden transition-colors focus:bg-surface-card-hover focus:text-fg-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
      destructive && 'text-status-danger-fg focus:bg-status-danger-bg focus:text-status-danger-fg',
      className
    )}
    {...props}
  />
))
DropdownMenuItem.displayName = 'DropdownMenuItem'

export const DropdownMenuSeparator = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Separator>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Separator>
>(({ className, ...props }, ref) => (
  <RadixDropdownMenu.Separator ref={ref} className={cn('-mx-1 my-1 h-px bg-line-subtle', className)} {...props} />
))
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator'
