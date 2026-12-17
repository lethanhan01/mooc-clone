import { useMutation, useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { attemptService } from '@/services/attempt.service'
import { useAuthStore } from '@/stores/authStore'
import type { StartAttemptRequest, SubmitAnswerRequest } from '@/types'
import { useInvalidatingMutation } from './queryHelpers'

export function useStartAttemptMutation() {
  return useInvalidatingMutation(
    (payload: StartAttemptRequest) => attemptService.startAttempt(payload),
    [queryKeys.attempts.all]
  )
}

export function useSubmitAnswerMutation() {
  return useMutation({
    mutationFn: ({ attemptId, payload }: { attemptId: number; payload: SubmitAnswerRequest }) =>
      attemptService.submitAnswer(attemptId, payload),
  })
}

export function useSubmitExamMutation() {
  return useInvalidatingMutation(
    (attemptId: number) => attemptService.submitExam(attemptId),
    [queryKeys.attempts.all],
    (data, queryClient) => {
      queryClient.setQueryData(queryKeys.attempts.detail(String(data.attemptId)), data)
    }
  )
}

export function useAttemptResultQuery(attemptId: number | string | null | undefined) {
  const idNum = attemptId ? Number(attemptId) : null
  const username = useAuthStore((s) => s.user?.username || s.user?.studentId)
  return useQuery({
    queryKey: queryKeys.attempts.detail(String(attemptId)),
    queryFn: () => attemptService.getResult(idNum!, username),
    enabled: Boolean(idNum && !Number.isNaN(idNum)),
  })
}

export function useMyAttemptsQuery() {
  const userId = useAuthStore((s) => s.user?.userId)
  const username = useAuthStore((s) => s.user?.username || s.user?.studentId)
  return useQuery({
    queryKey: queryKeys.attempts.list({ userId: userId ?? 'anon' }),
    queryFn: () => attemptService.getMyAttempts(username),
    enabled: Boolean(userId),
  })
}
