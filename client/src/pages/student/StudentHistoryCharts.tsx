import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts'
import { Card } from '@/components/ui/data-display'
import { Grid, VStack } from '@/components/ui/layout'
import { Heading, Text } from '@/components/ui/typography'
import { SEMANTIC_TOKEN_COLORS } from '@/styles/token-values'
import { ScoreTimelineTooltip, SubjectAverageTooltip } from './StudentHistoryChartTooltips'
import {
  ALL_SUBJECTS_VALUE,
  type ChronologicalPoint,
  type SubjectAveragePoint,
} from './student-history.utils'

export interface StudentHistoryChartsProps {
  chronologicalData: ChronologicalPoint[]
  subjectAverages: SubjectAveragePoint[]
  selectedSubject: string
  onSelectSubject?: (subject: string) => void
}

export function StudentHistoryCharts({
  chronologicalData,
  subjectAverages,
  selectedSubject,
  onSelectSubject,
}: Readonly<StudentHistoryChartsProps>) {
  const isAllSubjects = selectedSubject === ALL_SUBJECTS_VALUE

  const handleBarSelect = (entry: unknown) => {
    if (!onSelectSubject || !entry || typeof entry !== 'object') return
    const record = entry as { subject?: unknown; payload?: { subject?: unknown } }
    const subjectName =
      typeof record.subject === 'string'
        ? record.subject
        : typeof record.payload?.subject === 'string'
          ? record.payload.subject
          : null

    if (subjectName) {
      onSelectSubject(selectedSubject === subjectName ? ALL_SUBJECTS_VALUE : subjectName)
    }
  }

  return (
    <Grid cols={1} lgCols={2} gap={4}>
      <Card as="section">
        <VStack gap={1}>
          <Heading level={2} size="sm">
            Biểu đồ tiến trình điểm số (thang 10)
          </Heading>
          <Text tone="muted" size="sm">
            {isAllSubjects
              ? 'Xu hướng điểm số qua tất cả các bài thi và luyện tập'
              : `Xu hướng điểm môn: ${selectedSubject}`}
          </Text>
        </VStack>

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Recharts ResponsiveContainer requires a sized div wrapper] */}
        <div className="mt-4 h-72 w-full" data-testid="score-timeline-chart">
          {chronologicalData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chronologicalData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                <defs>
                  <linearGradient id="studentScoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={SEMANTIC_TOKEN_COLORS.actionAccent} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={SEMANTIC_TOKEN_COLORS.actionAccent} stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={SEMANTIC_TOKEN_COLORS.chartGrid} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: SEMANTIC_TOKEN_COLORS.chartAxis, fontSize: 12 }}
                  axisLine={{ stroke: SEMANTIC_TOKEN_COLORS.chartGrid }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 10]}
                  ticks={[0, 2, 4, 6, 8, 10]}
                  tick={{ fill: SEMANTIC_TOKEN_COLORS.chartAxis, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ScoreTimelineTooltip />} />
                <Area
                  type="monotone"
                  dataKey="score10"
                  name="Điểm (thang 10)"
                  stroke={SEMANTIC_TOKEN_COLORS.actionAccent}
                  strokeWidth={2.5}
                  fill="url(#studentScoreAreaGrad)"
                  dot={{
                    r: 4,
                    fill: SEMANTIC_TOKEN_COLORS.actionAccent,
                    stroke: SEMANTIC_TOKEN_COLORS.surfaceCard,
                    strokeWidth: 2,
                  }}
                  activeDot={{
                    r: 6,
                    fill: SEMANTIC_TOKEN_COLORS.chart1,
                    stroke: SEMANTIC_TOKEN_COLORS.surfaceCard,
                    strokeWidth: 2,
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <VStack align="center" justify="center" className="h-full">
              <Text tone="muted" size="sm">
                Chưa có bài đã chấm điểm cho môn học này.
              </Text>
            </VStack>
          )}
        </div>
      </Card>

      <Card as="section">
        <VStack gap={1}>
          <Heading level={2} size="sm">
            Điểm trung bình theo từng môn
          </Heading>
          <Text tone="muted" size="sm">
            Nhấn vào cột môn học để lọc bảng kết quả bên dưới
          </Text>
        </VStack>

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Recharts ResponsiveContainer requires a sized div wrapper] */}
        <div className="mt-4 h-72 w-full" data-testid="subject-average-chart">
          {subjectAverages.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={subjectAverages} margin={{ top: 10, right: 16, left: -12, bottom: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={SEMANTIC_TOKEN_COLORS.chartGrid} vertical={false} />
                <XAxis
                  dataKey="shortSubject"
                  tick={{ fill: SEMANTIC_TOKEN_COLORS.chartAxis, fontSize: 11 }}
                  axisLine={{ stroke: SEMANTIC_TOKEN_COLORS.chartGrid }}
                  tickLine={false}
                  interval={0}
                />
                <YAxis
                  domain={[0, 10]}
                  ticks={[0, 2, 4, 6, 8, 10]}
                  tick={{ fill: SEMANTIC_TOKEN_COLORS.chartAxis, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={<SubjectAverageTooltip />}
                  cursor={{ fill: SEMANTIC_TOKEN_COLORS.chartGrid, opacity: 0.25 }}
                />
                <Bar
                  dataKey="averageScore10"
                  name="Điểm trung bình"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={48}
                  className="cursor-pointer"
                  onClick={handleBarSelect}
                >
                  {subjectAverages.map((item) => {
                    const fillColor =
                      selectedSubject === item.subject
                        ? SEMANTIC_TOKEN_COLORS.actionAccent
                        : isAllSubjects
                          ? SEMANTIC_TOKEN_COLORS.chart2
                          : SEMANTIC_TOKEN_COLORS.chartGrid
                    return <Cell key={item.subject} fill={fillColor} />
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <VStack align="center" justify="center" className="h-full">
              <Text tone="muted" size="sm">
                Chưa đủ dữ liệu tổng hợp theo môn học.
              </Text>
            </VStack>
          )}
        </div>
      </Card>
    </Grid>
  )
}
