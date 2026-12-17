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
const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động nộp',
  TIMED_OUT: 'Hết giờ',
  IN_PROGRESS: 'Đang làm',
  ABANDONED: 'Đã thoát',
}

export function extractAvailableSubjects(attempts: AttemptHistoryItem[]): string[] {
  const seen = new Set<string>()
  for (const a of attempts) {
    for (const raw of [...(a.topics ?? []), a.subject ?? '']) {
      const s = raw.trim()
      if (s && !GENERIC_SUBJECTS.has(s)) seen.add(s)
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, 'vi'))
}

export function filterAttemptsBySubject(attempts: AttemptHistoryItem[], selectedSubject: string): FilteredHistoryRow[] {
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
    if (!attempt.topics?.includes(selectedSubject) && attempt.subject !== selectedSubject) continue
    const bd = attempt.topicBreakdowns?.find((i) => i.topic === selectedSubject)
    const partial = Boolean(bd && (attempt.topics?.length ?? 0) > 1)
    rows.push({
      attempt,
      displaySubject: selectedSubject,
      effectiveScore10: Number((partial && bd ? bd.score10 : attempt.score10) ?? 0),
      effectiveCorrectCount: (partial && bd ? bd.correctCount : attempt.correctCount) ?? 0,
      effectiveTotalQuestions: (partial && bd ? bd.totalQuestions : attempt.totalQuestions) ?? 0,
      effectivePercent: Number((partial && bd ? bd.correctPercent : attempt.correctPercent) ?? 0),
      isPartialSubjectScore: partial,
    })
  }
  return rows
}

export function buildChronologicalChartData(rows: FilteredHistoryRow[]): ChronologicalPoint[] {
  return rows
    .filter((r) => r.attempt.status !== 'IN_PROGRESS')
    .sort((a, b) => Date.parse(a.attempt.submittedAt ?? a.attempt.startedAt) - Date.parse(b.attempt.submittedAt ?? b.attempt.startedAt))
    .map((row, index) => {
      const src = row.attempt.submittedAt ?? row.attempt.startedAt
      const shortDate = formatDate(src)
      return {
        key: `${row.attempt.attemptId}-${index}`,
        label: `${row.attempt.roomCode || `Luyện #${index + 1}`} (${shortDate.slice(0, 5)})`,
        fullTitle: row.attempt.roomName,
        subject: row.displaySubject,
        modeLabel: row.attempt.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập',
        dateLabel: shortDate,
        submittedLabel: formatDateTime(src),
        score10: Number(row.effectiveScore10.toFixed(2)),
        correctPercent: Number(row.effectivePercent.toFixed(1)),
        correctText: `${row.effectiveCorrectCount}/${row.effectiveTotalQuestions} câu đúng`,
      }
    })
}

export function buildSubjectAverageChartData(attempts: AttemptHistoryItem[]): SubjectAveragePoint[] {
  const statsMap = new Map<string, { sumScore10: number; count: number; totalQuestions: number; correctCount: number }>()
  const addStat = (key: string, score10: number, totalQ: number, correct: number) => {
    const e = statsMap.get(key) ?? { sumScore10: 0, count: 0, totalQuestions: 0, correctCount: 0 }
    e.sumScore10 += Number(score10)
    e.count += 1
    e.totalQuestions += totalQ
    e.correctCount += correct
    statsMap.set(key, e)
  }

  for (const a of attempts) {
    if (a.status === 'IN_PROGRESS') continue
    if (a.topicBreakdowns?.length) {
      for (const tb of a.topicBreakdowns) addStat(tb.topic, tb.score10, tb.totalQuestions, tb.correctCount)
    } else if (a.subject && !GENERIC_SUBJECTS.has(a.subject)) {
      addStat(a.subject, a.score10, a.totalQuestions, a.correctCount)
    }
  }

  return Array.from(statsMap.entries())
    .map(([subject, s]) => ({
      subject,
      shortSubject: subject.length > 16 ? `${subject.slice(0, 15)}…` : subject,
      averageScore10: Number((s.sumScore10 / s.count).toFixed(2)),
      averageAccuracy: s.totalQuestions > 0 ? Number(((s.correctCount * 100) / s.totalQuestions).toFixed(1)) : 0,
      attemptCount: s.count,
      totalQuestions: s.totalQuestions,
    }))
    .sort((a, b) => b.averageScore10 - a.averageScore10)
}

export function computeHistorySummary(rows: FilteredHistoryRow[]): HistorySummaryStats {
  const graded = rows.filter((r) => r.attempt.status !== 'IN_PROGRESS')
  const examCount = rows.filter((r) => r.attempt.mode === 'EXAM').length
  const practiceCount = rows.length - examCount
  if (graded.length === 0) {
    return { totalCount: rows.length, examCount, practiceCount, averageScore10: 0, highestScore10: 0, averageAccuracy: 0 }
  }
  const totalScore = graded.reduce((s, r) => s + r.effectiveScore10, 0)
  const highestScore10 = Math.max(...graded.map((r) => r.effectiveScore10))
  const totalCorrect = graded.reduce((s, r) => s + r.effectiveCorrectCount, 0)
  const totalQ = graded.reduce((s, r) => s + r.effectiveTotalQuestions, 0)
  return {
    totalCount: rows.length,
    examCount,
    practiceCount,
    averageScore10: Number((totalScore / graded.length).toFixed(2)),
    highestScore10: Number(highestScore10.toFixed(2)),
    averageAccuracy: totalQ > 0 ? Number(((totalCorrect * 100) / totalQ).toFixed(1)) : 0,
  }
}

export const attemptStatusLabel = (status: string) => STATUS_LABELS[status.toUpperCase()] ?? status
