import type { AttemptHistoryItem } from '@/types'
import { formatDate, formatDateTime } from '@/utils/date'

export const ALL_SUBJECTS_VALUE = '__ALL__'

export interface ChronologicalPoint {
  key: string
  label: string
  fullTitle: string
  subject: string
  modeLabel: string
  dateLabel: string
  submittedLabel: string
  score10: number
  correctPercent: number
  correctText: string
}

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động nộp',
  TIMED_OUT: 'Hết giờ',
  IN_PROGRESS: 'Đang làm',
  ABANDONED: 'Đã thoát',
}

export function buildChronologicalChartData(rows: AttemptHistoryItem[]): ChronologicalPoint[] {
  return rows
    .filter((r) => r.status !== 'IN_PROGRESS')
    .sort((a, b) => Date.parse(a.submittedAt ?? a.startedAt) - Date.parse(b.submittedAt ?? b.startedAt))
    .map((row, index) => {
      const src = row.submittedAt ?? row.startedAt
      const shortDate = formatDate(src)
      return {
        key: `${row.attemptId}-${index}`,
        label: `${row.roomCode || `Luyện #${index + 1}`} (${shortDate.slice(0, 5)})`,
        fullTitle: row.roomName,
        subject: row.displaySubject || row.subject,
        modeLabel: row.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập',
        dateLabel: shortDate,
        submittedLabel: formatDateTime(src),
        score10: Number(row.effectiveScore10.toFixed(2)),
        correctPercent: Number(row.effectivePercent.toFixed(1)),
        correctText: `${row.effectiveCorrectCount}/${row.effectiveTotalQuestions} câu đúng`,
      }
    })
}

export const attemptStatusLabel = (status: string) => STATUS_LABELS[status.toUpperCase()] ?? status
