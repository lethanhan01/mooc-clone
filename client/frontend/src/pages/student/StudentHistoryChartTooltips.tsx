import { Card } from '@/components/ui/Card'
import { Text } from '@/components/ui/Typography'
import type { SubjectAveragePoint } from '@/types'
import type { ChronologicalPoint } from './student-history.utils'

export function ScoreTimelineTooltip({ active, payload }: Readonly<{ active?: boolean; payload?: ReadonlyArray<{ payload?: ChronologicalPoint }> }>) {
  const p = payload?.[0]?.payload
  if (!active || !p) return null
  return (
    <Card variant="compact" padding="sm" className="max-w-xs border-line-default bg-surface-elevated shadow-md">
      <Text as="p" size="sm" className="font-semibold text-fg-primary">{p.fullTitle}</Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">{p.subject} · {p.modeLabel}</Text>
      <Text as="p" size="sm" className="mt-1.5 font-bold text-action-accent">{p.score10.toFixed(2)} / 10 điểm</Text>
      <Text as="p" size="xs" className="text-fg-secondary">{p.correctText} ({p.correctPercent.toFixed(1)}%)</Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">{p.submittedLabel}</Text>
    </Card>
  )
}

export function SubjectAverageTooltip({ active, payload }: Readonly<{ active?: boolean; payload?: ReadonlyArray<{ payload?: SubjectAveragePoint }> }>) {
  const p = payload?.[0]?.payload
  if (!active || !p) return null
  return (
    <Card variant="compact" padding="sm" className="max-w-xs border-line-default bg-surface-elevated shadow-md">
      <Text as="p" size="sm" className="font-semibold text-fg-primary">{p.subject}</Text>
      <Text as="p" size="sm" className="mt-1 font-bold text-action-accent">{p.averageScore10.toFixed(2)} / 10 điểm TB</Text>
      <Text as="p" size="xs" className="text-fg-secondary">Tỷ lệ đúng: {p.averageAccuracy.toFixed(1)}%</Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">{p.attemptCount} lượt làm · {p.totalQuestions} câu hỏi</Text>
    </Card>
  )
}
