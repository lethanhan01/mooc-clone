import { Card } from '@/components/ui/data-display'
import { Text } from '@/components/ui/typography'
import type { ChronologicalPoint, SubjectAveragePoint } from './student-history.utils'

export interface TimelineTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: ChronologicalPoint }>
}

export interface SubjectTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: SubjectAveragePoint }>
}

export function ScoreTimelineTooltip({ active, payload }: Readonly<TimelineTooltipProps>) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null

  return (
    <Card variant="compact" padding="sm" className="max-w-xs border-line-default bg-surface-elevated shadow-md">
      <Text as="p" size="sm" className="font-semibold text-fg-primary">
        {point.fullTitle}
      </Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">
        {point.subject} · {point.modeLabel}
      </Text>
      <Text as="p" size="sm" className="mt-1.5 font-bold text-action-accent">
        {point.score10.toFixed(2)} / 10 điểm
      </Text>
      <Text as="p" size="xs" className="text-fg-secondary">
        {point.correctText} ({point.correctPercent.toFixed(1)}%)
      </Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">
        {point.submittedLabel}
      </Text>
    </Card>
  )
}

export function SubjectAverageTooltip({ active, payload }: Readonly<SubjectTooltipProps>) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null

  return (
    <Card variant="compact" padding="sm" className="max-w-xs border-line-default bg-surface-elevated shadow-md">
      <Text as="p" size="sm" className="font-semibold text-fg-primary">
        {point.subject}
      </Text>
      <Text as="p" size="sm" className="mt-1 font-bold text-action-accent">
        {point.averageScore10.toFixed(2)} / 10 điểm TB
      </Text>
      <Text as="p" size="xs" className="text-fg-secondary">
        Tỷ lệ đúng: {point.averageAccuracy.toFixed(1)}%
      </Text>
      <Text as="p" size="xs" tone="muted" className="mt-0.5">
        {point.attemptCount} lượt làm · {point.totalQuestions} câu hỏi
      </Text>
    </Card>
  )
}
