import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { questionService } from '@/services/question.service'
import type { CreateQuestionRequest } from '@/types'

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
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateQuestionRequest) => questionService.createQuestion(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}

export function useUpdateQuestionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: CreateQuestionRequest }) =>
      questionService.updateQuestion(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}

export function useDeleteQuestionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => questionService.deleteQuestion(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}
