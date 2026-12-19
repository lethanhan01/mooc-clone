import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { attemptService, gatewayClient } from '@/api'
import { useExamStore } from '@/store'
import type { SubmitAnswerRequest } from '@/types'
import { toast } from '@/utils/toast'

export function isOfflineConnectError(err: unknown): boolean {
  let raw = ''
  if (err instanceof Error) {
    raw = err.message
  } else if (typeof err === 'string') {
    raw = err
  }
  const msg = raw.toLowerCase()
  return msg.includes('kết nối') || msg.includes('timeout') || msg.includes('network')
}

interface SyncStepResult {
  ok: boolean
  syncedAny: boolean
}

async function checkAttemptStillInProgress(
  targetAttemptId: number,
  onFinished: (attemptId: number) => void
): Promise<boolean> {
  try {
    const latest = await attemptService.getResult(targetAttemptId)
    if (latest.status !== 'IN_PROGRESS') {
      useExamStore.getState().setPendingSubmit(null)
      onFinished(targetAttemptId)
      return false
    }
  } catch {
    /* ignore */
  }
  return true
}

async function syncPendingAnswers(
  targetAttemptId: number,
  pendingAnsList: SubmitAnswerRequest[],
  onAnswerSynced: ((questionId: number) => void) | undefined,
  onFinished: (attemptId: number) => void
): Promise<SyncStepResult> {
  let syncedAny = false
  for (const payload of pendingAnsList) {
    try {
      await attemptService.submitAnswer(targetAttemptId, payload)
      useExamStore.getState().clearPendingAnswer(payload.questionId)
      syncedAny = true
      onAnswerSynced?.(payload.questionId)
    } catch (err) {
      if (isOfflineConnectError(err)) return { ok: false, syncedAny }
      const stillInProgress = await checkAttemptStillInProgress(targetAttemptId, onFinished)
      if (!stillInProgress) return { ok: false, syncedAny }
    }
  }
  return { ok: true, syncedAny }
}

async function syncPendingFlags(
  targetAttemptId: number,
  pendingFlagEntries: [string, boolean][]
): Promise<SyncStepResult> {
  let syncedAny = false
  for (const [qidStr, flagVal] of pendingFlagEntries) {
    const qid = Number(qidStr)
    try {
      await attemptService.toggleFlag(targetAttemptId, qid, Boolean(flagVal))
      useExamStore.getState().clearPendingFlag(qid)
      syncedAny = true
    } catch (err) {
      if (isOfflineConnectError(err)) return { ok: false, syncedAny }
    }
  }
  return { ok: true, syncedAny }
}

async function syncPendingSubmit(
  targetAttemptId: number,
  notifyOnSync: boolean,
  syncedAny: boolean,
  onSubmitted: (attemptId: number) => void
): Promise<boolean> {
  if (useExamStore.getState().pendingSubmitAttemptId === targetAttemptId) {
    try {
      const res = await attemptService.submitExam(targetAttemptId)
      useExamStore.getState().setPendingSubmit(null)
      toast.success('Đã kết nối lại — hệ thống đã đồng bộ và chấm điểm bài làm của bạn')
      onSubmitted(res.attemptId)
      return true
    } catch (err) {
      if (isOfflineConnectError(err)) return false
    }
  } else if (notifyOnSync && syncedAny) {
    toast.success('Đã kết nối lại — đáp án lưu trên máy đã được đồng bộ lên server')
  }
  return true
}

export interface UseExamOfflineSyncOptions {
  attemptId: number | null
  resultUrlForAttempt: (attemptId: number) => string
  onAnswerSynced?: (questionId: number) => void
}

export function useExamOfflineSync({
  attemptId,
  resultUrlForAttempt,
  onAnswerSynced,
}: Readonly<UseExamOfflineSyncOptions>) {
  const navigate = useNavigate()
  const syncingRef = useRef(false)

  const flushPendingSync = useCallback(
    async (targetAttemptId: number, notifyOnSync = false): Promise<boolean> => {
      const curState = useExamStore.getState()
      if (curState.activeAttemptId !== targetAttemptId || syncingRef.current) return false

      const pendingAnsList = Object.values(curState.pendingSyncAnswers)
      const pendingFlagEntries = Object.entries(curState.pendingSyncFlags)
      const hasPendingSubmit = curState.pendingSubmitAttemptId === targetAttemptId
      if (pendingAnsList.length === 0 && pendingFlagEntries.length === 0 && !hasPendingSubmit) return true

      syncingRef.current = true
      try {
        const answerStep = await syncPendingAnswers(
          targetAttemptId,
          pendingAnsList,
          onAnswerSynced,
          (finishedId) => navigate(resultUrlForAttempt(finishedId), { replace: true })
        )
        if (!answerStep.ok) return false

        const flagStep = await syncPendingFlags(targetAttemptId, pendingFlagEntries)
        if (!flagStep.ok) return false

        return await syncPendingSubmit(
          targetAttemptId,
          notifyOnSync,
          answerStep.syncedAny || flagStep.syncedAny,
          (submittedId) => navigate(resultUrlForAttempt(submittedId))
        )
      } finally {
        syncingRef.current = false
      }
    },
    [navigate, resultUrlForAttempt, onAnswerSynced]
  )

  useEffect(() => {
    if (!attemptId) return
    void flushPendingSync(attemptId, false)
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string }
      if (ev.eventType === 'SERVER_RECONNECTED') {
        void flushPendingSync(attemptId, true)
      }
    })
  }, [attemptId, flushPendingSync])

  return { flushPendingSync }
}
