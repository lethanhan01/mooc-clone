import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { questionService } from '@/services/question.service'
import type { CreateQuestionRequest } from '@/types'
import { useInvalidatingMutation } from './queryHelpers'

export function useQuestionsListQuery() {
  return useQuery({
    queryKey: queryKeys.questions.list(),
    queryFn: () => questionService.getQuestions(),
  })
}

export function useQuestionsByBankQuery(bankId: number | string) {
  const idNum = Number(bankId)
  return useQuery({
    queryKey: queryKeys.questions.byBank(bankId),
    queryFn: () => questionService.getQuestionsByBank(idNum),
    enabled: Boolean(bankId) && Number.isFinite(idNum) && idNum > 0,
  })
}

export function useQuestionsByTopicQuery(topic: string) {
  return useQuery({
    queryKey: queryKeys.questions.byTopic(topic),
    queryFn: () => questionService.getQuestionsByTopic(topic),
    enabled: Boolean(topic),
  })
}

export function useQuestionDetailQuery(questionId: number | string) {
  const idNum = Number(questionId)
  return useQuery({
    queryKey: queryKeys.questions.detail(String(questionId)),
    queryFn: () => questionService.getQuestionById(idNum),
    enabled: Boolean(questionId) && Number.isFinite(idNum) && idNum > 0,
  })
}

export function useCreateQuestionMutation() {
  return useInvalidatingMutation(
    (payload: CreateQuestionRequest) => questionService.createQuestion(payload),
    [queryKeys.questions.all, queryKeys.banks.all]
  )
}

export function useUpdateQuestionMutation() {
  return useInvalidatingMutation(
    ({ id, payload }: { id: number; payload: CreateQuestionRequest }) => questionService.updateQuestion(id, payload),
    [queryKeys.questions.all, queryKeys.banks.all]
  )
}

export function useDeleteQuestionMutation() {
  return useInvalidatingMutation(
    (id: number) => questionService.deleteQuestion(id),
    [queryKeys.questions.all, queryKeys.banks.all]
  )
}
