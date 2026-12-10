import { gatewayClient, GATEWAY_OPCODES } from './gatewayClient'
import type {
  AttemptHistoryItem,
  AttemptResultResponse,
  StartAttemptRequest,
  SubmitAnswerRequest,
} from '@/types'

export const attemptService = {
  async startAttempt(payload: StartAttemptRequest): Promise<AttemptResultResponse> {
    return gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_START_REQ, payload)
  },

  async submitAnswer(attemptId: number, payload: SubmitAnswerRequest): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId, ...payload })
  },

  async submitExam(attemptId: number): Promise<AttemptResultResponse> {
    return gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId })
  },

  async getResult(attemptId: number, token?: string | null): Promise<AttemptResultResponse> {
    return gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, {
      attemptId,
      action: 'result',
      ...(token ? { token } : {}),
    })
  },

  async getMyAttempts(token?: string | null): Promise<AttemptHistoryItem[]> {
    return gatewayClient.request<AttemptHistoryItem[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, {
      type: 'my-attempts',
      ...(token ? { token } : {}),
    })
  },
}
