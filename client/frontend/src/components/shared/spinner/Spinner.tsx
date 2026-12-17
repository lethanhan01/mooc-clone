import { cn } from '@/utils/cn'

export interface SpinnerProps {
  size?: number
  className?: string
}

export interface PageLoaderProps {
  className?: string
  minHeight?: string
  size?: number
}

export function Spinner({ size = 24, className }: Readonly<SpinnerProps>) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent', className)}
      style={{ width: size, height: size }}
    />
  )
}

export function PageLoader({ className, minHeight = '60vh', size = 36 }: Readonly<PageLoaderProps>) {
  return (
    <output aria-label="Đang tải..." className={cn('flex w-full items-center justify-center text-action-primary', className)} style={{ minHeight }}>
      <Spinner size={size} />
    </output>
  )
}

export function FullScreenLoader() {
  return (
    <output aria-label="Đang tải..." className="flex min-h-screen w-full items-center justify-center bg-surface-base text-action-primary">
      <Spinner size={44} />
    </output>
  )
}
