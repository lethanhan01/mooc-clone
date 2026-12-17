import { TopbarAvatarDropdown } from './TopbarAvatarDropdown'
import type { TopbarProps } from './topbar.types'
import { cn } from '@/utils/cn'

export function Topbar({ className }: Readonly<TopbarProps> = {}) {
  return (
    <header
      className={cn(
        'sticky top-0 z-30 flex h-12 shrink-0 items-center justify-end gap-2 border-b border-line-subtle bg-surface-card px-3 sm:px-4',
        className
      )}
    >
      <TopbarAvatarDropdown />
    </header>
  )
}

export type { TopbarProps } from './topbar.types'
