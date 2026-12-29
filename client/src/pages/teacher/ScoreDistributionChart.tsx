/**
 * @file ScoreDistributionChart.tsx
 * @description Biểu đồ cột liền nhau (histogram - Recharts BarChart) hiển thị phổ bài thi
 * theo **số câu đúng** từ `0` đến tổng số câu của đề, tự đồng bộ theme sáng/tối.
 */
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Label,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Card } from '@/components/ui/Card'
import { Heading, Text } from '@/components/ui/Typography'
import {
  buildCorrectCountBuckets,
  isGradedMonitorRow,
  type UnifiedMonitorRow,
} from './room-monitor.utils'

function getBarColor(correctCount: number, maxQ: number): string {
  const ratio = maxQ > 0 ? correctCount / maxQ : 0
  if (ratio < 0.5) return 'var(--color-status-danger-solid)'
  if (ratio < 0.8) return 'var(--color-status-info-solid)'
  return 'var(--color-status-success-solid)'
}

export function ScoreDistributionChart({
  rows,
  totalQuestions,
}: {
  rows: UnifiedMonitorRow[]
  totalQuestions: number
}) {
  const graded = rows.filter(isGradedMonitorRow)
  const total = graded.length
  const buckets = buildCorrectCountBuckets(rows, totalQuestions)
  const maxQ = buckets.length > 0 ? buckets[buckets.length - 1].max : 0

  const below5 = graded.filter((r) => r.score10 < 5).length
  const from5to8 = graded.filter((r) => r.score10 >= 5 && r.score10 < 8).length
  const from8to10 = graded.filter((r) => r.score10 >= 8).length

  return (
    <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <Heading level={2} className="text-base font-bold">
          Phổ điểm theo số câu đúng
        </Heading>
        <Text size="xs" tone="muted">
          Đã chấm: {total} bài · Số câu đúng (0–{maxQ}, {buckets.length} cột)
        </Text>
      </div>

      {total === 0 ? (
        <Text size="sm" tone="muted">
          Chưa có bài thi đã chấm để hiển thị phổ điểm.
        </Text>
      ) : (
        <>
          <div className="h-60 w-full" aria-label="Biểu đồ phổ điểm theo số câu đúng">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={buckets}
                barCategoryGap={0}
                margin={{ top: 20, right: 16, left: -12, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-chart-grid)" />
                <XAxis
                  dataKey="label"
                  minTickGap={6}
                  tick={{ fill: 'var(--color-chart-axis)', fontSize: 12 }}
                  axisLine={{ stroke: 'var(--color-chart-grid)' }}
                  tickLine={false}
                >
                  <Label
                    value="Số câu đúng"
                    position="insideBottom"
                    offset={-12}
                    fill="var(--color-chart-axis)"
                    fontSize={12}
                  />
                </XAxis>
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: 'var(--color-chart-axis)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'var(--color-chart-grid)' }}
                  formatter={(value) => {
                    const count = Number(value ?? 0)
                    const pct = total > 0 ? Math.round((count / total) * 100) : 0
                    return [`${count} thí sinh (${pct}%)`, 'Số lượng']
                  }}
                  labelFormatter={(label) => `Đúng ${label}/${maxQ} câu`}
                  contentStyle={{
                    backgroundColor: 'var(--color-chart-tooltip-bg)',
                    borderColor: 'var(--color-line-default)',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: 'var(--color-fg-primary)',
                  }}
                />
                <Bar
                  dataKey="count"
                  stroke="var(--color-surface-card)"
                  strokeWidth={1}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                >
                  {buckets.map((b) => (
                    <Cell key={b.label} fill={getBarColor((b.min + b.max) / 2, maxQ)} />
                  ))}
                  <LabelList
                    dataKey="count"
                    position="top"
                    offset={6}
                    fill="var(--color-fg-primary)"
                    fontSize={12}
                    fontWeight={600}
                    formatter={(v: unknown) => (Number(v) > 0 ? String(v) : '')}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-line-subtle pt-3 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-status-danger-fg">
              <span className="h-2.5 w-2.5 rounded-sm bg-status-danger-solid" aria-hidden="true" />
              Dưới 5đ: {below5} thí sinh
            </span>
            <span className="inline-flex items-center gap-1.5 text-status-info-fg">
              <span className="h-2.5 w-2.5 rounded-sm bg-status-info-solid" aria-hidden="true" />
              Từ 5–&lt;8đ: {from5to8} thí sinh
            </span>
            <span className="inline-flex items-center gap-1.5 text-status-success-fg">
              <span className="h-2.5 w-2.5 rounded-sm bg-status-success-solid" aria-hidden="true" />
              Từ 8–10đ: {from8to10} thí sinh
            </span>
          </div>
        </>
      )}
    </Card>
  )
}
