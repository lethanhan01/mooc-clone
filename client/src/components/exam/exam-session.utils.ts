import type { AttemptResultResponse, QuestionType } from '@/types'

export function normalizeQuestionType(qtype?: QuestionType | string | null): 'SINGLE' | 'MULTI' {
  const upper = (qtype ?? 'SINGLE_CHOICE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  return 'SINGLE'
}

export function answerSignature(
  qtype: QuestionType | string | undefined,
  singleId?: number,
  multiIds?: number[]
): string {
  const kind = normalizeQuestionType(qtype)
  if (kind === 'MULTI') {
    return [...(multiIds ?? [])]
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b)
      .join(',')
  }
  return singleId && singleId > 0 ? String(singleId) : ''
}

export function extractInitialAnswersFromAttempt(attempt: AttemptResultResponse): {
  initialAnswers: Record<number, number>
  initialMultiAnswers: Record<number, number[]>
  initialSubmitted: Record<number, string>
  initialFlags: number[]
} {
  const initialAnswers: Record<number, number> = {}
  const initialMultiAnswers: Record<number, number[]> = {}
  const initialSubmitted: Record<number, string> = {}
  const initialFlags: number[] = []

  const qMap = new Map<number, 'SINGLE' | 'MULTI'>()
  attempt.questions?.forEach((q) => {
    qMap.set(q.id, normalizeQuestionType(q.questionType))
  })

  for (const ans of attempt.answers ?? []) {
    if (ans.isFlagged) initialFlags.push(ans.questionId)
    const qtype = qMap.get(ans.questionId) ?? 'SINGLE'
    if (qtype === 'MULTI') {
      if (ans.selectedOptionIds && ans.selectedOptionIds.length > 0) {
        initialMultiAnswers[ans.questionId] = ans.selectedOptionIds
      } else if (ans.selectedOptionId) {
        initialMultiAnswers[ans.questionId] = [ans.selectedOptionId]
      }
    } else if (ans.selectedOptionId) {
      initialAnswers[ans.questionId] = ans.selectedOptionId
    }

    if (ans.answeredAt) {
      const sig = answerSignature(
        qtype,
        initialAnswers[ans.questionId],
        initialMultiAnswers[ans.questionId]
      )
      if (sig) initialSubmitted[ans.questionId] = sig
    }
  }

  return { initialAnswers, initialMultiAnswers, initialSubmitted, initialFlags }
}
