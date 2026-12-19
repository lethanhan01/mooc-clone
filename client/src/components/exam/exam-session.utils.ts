import type { AttemptResultResponse, QuestionType } from '@/types'

export function normalizeQuestionType(qtype?: QuestionType | string | null): 'SINGLE' | 'MULTI' | 'FILL' {
  const upper = (qtype ?? 'SINGLE_CHOICE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  if (upper === 'FILL') return 'FILL'
  return 'SINGLE'
}

export function answerSignature(
  qtype: QuestionType | string | undefined,
  singleId?: number,
  multiIds?: number[],
  text?: string
): string {
  const kind = normalizeQuestionType(qtype)
  if (kind === 'MULTI') {
    return [...(multiIds ?? [])]
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b)
      .join(',')
  }
  if (kind === 'FILL') return (text ?? '').trim()
  return singleId && singleId > 0 ? String(singleId) : ''
}

export function extractInitialAnswersFromAttempt(attempt: AttemptResultResponse): {
  initialAnswers: Record<number, number>
  initialMultiAnswers: Record<number, number[]>
  initialTextAnswers: Record<number, string>
  initialSubmitted: Record<number, string>
  initialFlags: number[]
} {
  const initialAnswers: Record<number, number> = {}
  const initialMultiAnswers: Record<number, number[]> = {}
  const initialTextAnswers: Record<number, string> = {}
  const initialSubmitted: Record<number, string> = {}
  const initialFlags: number[] = []

  const qMap = new Map<number, string>()
  attempt.questions?.forEach((q) => {
    qMap.set(q.id, normalizeQuestionType(q.questionType))
  })

  for (const ans of attempt.answers ?? []) {
    if (ans.isFlagged) initialFlags.push(ans.questionId)
    const qtype = qMap.get(ans.questionId) ?? 'SINGLE'
    if (qtype === 'MULTI') {
      if (ans.selectedOptionIds && ans.selectedOptionIds.length > 0) {
        initialMultiAnswers[ans.questionId] = ans.selectedOptionIds
      } else if (ans.answerText) {
        const ids = ans.answerText
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
        if (ids.length > 0) initialMultiAnswers[ans.questionId] = ids
      } else if (ans.selectedOptionId) {
        initialMultiAnswers[ans.questionId] = [ans.selectedOptionId]
      }
    } else if (qtype === 'FILL') {
      if (ans.answerText && ans.answerText.trim()) {
        initialTextAnswers[ans.questionId] = ans.answerText
      }
    } else if (ans.selectedOptionId) {
      initialAnswers[ans.questionId] = ans.selectedOptionId
    }

    if (ans.answeredAt) {
      const sig = answerSignature(
        qtype,
        initialAnswers[ans.questionId],
        initialMultiAnswers[ans.questionId],
        initialTextAnswers[ans.questionId]
      )
      if (sig) initialSubmitted[ans.questionId] = sig
    }
  }

  return { initialAnswers, initialMultiAnswers, initialTextAnswers, initialSubmitted, initialFlags }
}
