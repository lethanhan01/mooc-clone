import type { AttemptHistoryItem } from '@/types'
import { formatDate, formatDateTime } from '@/utils/date'

export const ALL_SUBJECTS_VALUE = '__ALL__'

export interface FilteredHistoryRow {
  attempt: AttemptHistoryItem
  displaySubject: string
  effectiveScore10: number
  effectiveCorrectCount: number
  effectiveTotalQuestions: number
  effectivePercent: number
  isPartialSubjectScore: boolean
}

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

export interface SubjectAveragePoint {
  subject: string
  shortSubject: string
  averageScore10: number
  averageAccuracy: number
  attemptCount: number
  totalQuestions: number
}

export interface HistorySummaryStats {
  totalCount: number
  examCount: number
  practiceCount: number
  averageScore10: number
  highestScore10: number
  averageAccuracy: number
}

const GENERIC_SUBJECTS = new Set(['Tổng hợp', 'Tổng hợp nhiều môn'])

export function extractAvailableSubjects(attempts: AttemptHistoryItem[]): string[] {
  const seen = new Set<string>()
  for (const attempt of attempts) {
    for (const topic of attempt.topics ?? []) {
      const trimmed = topic.trim()
      if (trimmed && !GENERIC_SUBJECTS.has(trimmed)) {
        seen.add(trimmed)
      }
    }
    const subj = attempt.subject?.trim()
    if (subj && !GENERIC_SUBJECTS.has(subj)) {
      seen.add(subj)
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, 'vi'))
}

export function filterAttemptsBySubject(
  attempts: AttemptHistoryItem[],
  selectedSubject: string
): FilteredHistoryRow[] {
  if (!selectedSubject || selectedSubject === ALL_SUBJECTS_VALUE) {
    return attempts.map((attempt) => ({
      attempt,
      displaySubject: attempt.subject || attempt.topics[0] || 'Tổng hợp',
      effectiveScore10: Number(attempt.score10 ?? 0),
      effectiveCorrectCount: attempt.correctCount ?? 0,
      effectiveTotalQuestions: attempt.totalQuestions ?? 0,
      effectivePercent: Number(attempt.correctPercent ?? 0),
      isPartialSubjectScore: false,
    }))
  }

  const rows: FilteredHistoryRow[] = []
  for (const attempt of attempts) {
    const matchesTopic = attempt.topics?.includes(selectedSubject)
    const matchesSubject = attempt.subject === selectedSubject
    if (!matchesTopic && !matchesSubject) continue

    const breakdown = attempt.topicBreakdowns?.find((item) => item.topic === selectedSubject)
    const hasPartial = Boolean(breakdown && (attempt.topics?.length ?? 0) > 1)

    rows.push({
      attempt,
      displaySubject: selectedSubject,
      effectiveScore10: hasPartial && breakdown ? Number(breakdown.score10) : Number(attempt.score10 ?? 0),
      effectiveCorrectCount: hasPartial && breakdown ? breakdown.correctCount : attempt.correctCount ?? 0,
      effectiveTotalQuestions: hasPartial && breakdown ? breakdown.totalQuestions : attempt.totalQuestions ?? 0,
      effectivePercent: hasPartial && breakdown ? Number(breakdown.correctPercent) : Number(attempt.correctPercent ?? 0),
      isPartialSubjectScore: hasPartial,
    })
  }
  return rows
}

export function buildChronologicalChartData(rows: FilteredHistoryRow[]): ChronologicalPoint[] {
  const graded = rows.filter((row) => row.attempt.status !== 'IN_PROGRESS')
  const sorted = [...graded].sort((a, b) => {
    const tA = new Date(a.attempt.submittedAt ?? a.attempt.startedAt).getTime()
    const tB = new Date(b.attempt.submittedAt ?? b.attempt.startedAt).getTime()
    return tA - tB
  })

  return sorted.map((row, index) => {
    const dateSource = row.attempt.submittedAt ?? row.attempt.startedAt
    const shortDate = formatDate(dateSource)
    const label = row.attempt.roomCode
      ? `${row.attempt.roomCode}`
      : `Luyện #${index + 1}`
    return {
      key: `${row.attempt.attemptId}-${index}`,
      label: `${label} (${shortDate.slice(0, 5)})`,
      fullTitle: row.attempt.roomName,
      subject: row.displaySubject,
      modeLabel: row.attempt.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập',
      dateLabel: shortDate,
      submittedLabel: formatDateTime(dateSource),
      score10: Number(row.effectiveScore10.toFixed(2)),
      correctPercent: Number(row.effectivePercent.toFixed(1)),
      correctText: `${row.effectiveCorrectCount}/${row.effectiveTotalQuestions} câu đúng`,
    }
  })
}

function truncateLabel(text: string, maxLength = 18): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

export function buildSubjectAverageChartData(attempts: AttemptHistoryItem[]): SubjectAveragePoint[] {
  const graded = attempts.filter((attempt) => attempt.status !== 'IN_PROGRESS')
  const statsMap = new Map<
    string,
    { sumScore10: number; count: number; totalQuestions: number; correctCount: number }
  >()

  for (const attempt of graded) {
    if (attempt.topicBreakdowns && attempt.topicBreakdowns.length > 0) {
      for (const tb of attempt.topicBreakdowns) {
        const entry = statsMap.get(tb.topic) ?? {
          sumScore10: 0,
          count: 0,
          totalQuestions: 0,
          correctCount: 0,
        }
        entry.sumScore10 += Number(tb.score10)
        entry.count += 1
        entry.totalQuestions += tb.totalQuestions
        entry.correctCount += tb.correctCount
        statsMap.set(tb.topic, entry)
      }
    } else if (attempt.subject && !GENERIC_SUBJECTS.has(attempt.subject)) {
      const entry = statsMap.get(attempt.subject) ?? {
        sumScore10: 0,
        count: 0,
        totalQuestions: 0,
        correctCount: 0,
      }
      entry.sumScore10 += Number(attempt.score10)
      entry.count += 1
      entry.totalQuestions += attempt.totalQuestions
      entry.correctCount += attempt.correctCount
      statsMap.set(attempt.subject, entry)
    }
  }

  return Array.from(statsMap.entries())
    .map(([subject, stat]) => ({
      subject,
      shortSubject: truncateLabel(subject, 16),
      averageScore10: Number((stat.sumScore10 / stat.count).toFixed(2)),
      averageAccuracy:
        stat.totalQuestions > 0
          ? Number(((stat.correctCount * 100) / stat.totalQuestions).toFixed(1))
          : 0,
      attemptCount: stat.count,
      totalQuestions: stat.totalQuestions,
    }))
    .sort((a, b) => b.averageScore10 - a.averageScore10)
}

export function computeHistorySummary(rows: FilteredHistoryRow[]): HistorySummaryStats {
  const graded = rows.filter((row) => row.attempt.status !== 'IN_PROGRESS')
  const examCount = rows.filter((row) => row.attempt.mode === 'EXAM').length
  const practiceCount = rows.filter((row) => row.attempt.mode !== 'EXAM').length

  if (graded.length === 0) {
    return {
      totalCount: rows.length,
      examCount,
      practiceCount,
      averageScore10: 0,
      highestScore10: 0,
      averageAccuracy: 0,
    }
  }

  const totalScore = graded.reduce((sum, row) => sum + row.effectiveScore10, 0)
  const highestScore10 = Math.max(...graded.map((row) => row.effectiveScore10))
  const totalCorrect = graded.reduce((sum, row) => sum + row.effectiveCorrectCount, 0)
  const totalQ = graded.reduce((sum, row) => sum + row.effectiveTotalQuestions, 0)

  return {
    totalCount: rows.length,
    examCount,
    practiceCount,
    averageScore10: Number((totalScore / graded.length).toFixed(2)),
    highestScore10: Number(highestScore10.toFixed(2)),
    averageAccuracy: totalQ > 0 ? Number(((totalCorrect * 100) / totalQ).toFixed(1)) : 0,
  }
}

export function attemptStatusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case 'SUBMITTED':
      return 'Đã nộp'
    case 'AUTO_SUBMITTED':
      return 'Tự động nộp'
    case 'TIMED_OUT':
      return 'Hết giờ'
    case 'IN_PROGRESS':
      return 'Đang làm'
    case 'ABANDONED':
      return 'Đã thoát'
    default:
      return status
  }
}
