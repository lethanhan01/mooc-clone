import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { cn } from '@/utils/cn'

export interface ExamShellProps {
  title: string
  subtitle?: string
  badgeLabel?: string
  badgeTone?: 'accent' | 'info'
  timerLabel: string
  timerUrgent?: boolean
  onSubmitClick: () => void
  submitLabel?: string
  navigator: ReactNode
  children: ReactNode
  className?: string
}

export function ExamShell({
  title,
  subtitle,
  badgeLabel,
  badgeTone = 'accent',
  timerLabel,
  timerUrgent = false,
  onSubmitClick,
  submitLabel = 'Nộp bài',
  navigator,
  children,
  className,
}: Readonly<ExamShellProps>) {
  return (
    <div className={cn('min-h-screen bg-surface-base', className)}>
      <header className="sticky top-0 z-20 border-b border-line-subtle bg-surface-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Heading level={1} className="truncate text-base font-bold sm:text-lg">
                {title}
              </Heading>
              {badgeLabel ? (
                <Badge tone={badgeTone} size="sm">
                  {badgeLabel}
                </Badge>
              ) : null}
            </div>
            {subtitle ? (
              <Text size="xs" tone="muted">
                {subtitle}
              </Text>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <p
              className={cn(
                'm-0 font-mono text-xl font-extrabold tabular-nums',
                timerUrgent ? 'text-status-danger-fg' : 'text-action-primary'
              )}
              aria-live="polite"
            >
              {timerLabel}
            </p>
            <Button type="button" variant="danger" size="sm" onClick={onSubmitClick}>
              {submitLabel}
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-6 px-4 py-6 lg:grid-cols-[248px_1fr]">
        {navigator}
        <main className="min-w-0 rounded-xl border border-line-subtle bg-surface-card px-5 py-3 shadow-card sm:px-8">
          {children}
        </main>
      </div>
    </div>
  )
}
