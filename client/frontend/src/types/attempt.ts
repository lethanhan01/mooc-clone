/**
 * attempt.ts - Kiểu dữ liệu Lượt thi và Chấm điểm trực tuyến đồng bộ với Server DTOs.
 */

import type { QuestionResponse } from './question'

export type AttemptMode = 'EXAM' | 'PRACTICE'
export type AttemptStatus = 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'ABANDONED'

export interface StartAttemptRequest {
  roomCode?: string
  mode: AttemptMode
  topic?: string
  difficulty?: string
  questionCount?: number
  bankId?: number
  durationSeconds?: number
}

export interface SubmitAnswerRequest {
  questionId: number
  selectedOptionId?: number | null
  selectedOptionIds?: number[]
  answerText?: string
}

export interface AttemptAnswerResponse {
  questionId: number
  position: number
  selectedOptionId?: number | null
  selectedOptionIds?: number[]
  answerText?: string
  answeredAt?: string | null
  isCorrect?: boolean
  isFlagged?: boolean
}

export interface ServerStatsDto {
  status: string
  onlineSockets: number
  activeSessions: number
  totalAuditLogs: number
}

export interface AttemptTopicBreakdown {
  topic: string
  totalQuestions: number
  correctCount: number
  score10: number
  correctPercent: number
}

export interface AttemptHistoryItem {
  attemptId: number
  roomId?: number | null
  roomCode?: string | null
  roomName: string
  subject: string
  topics: string[]
  mode: AttemptMode | string
  status: AttemptStatus | string
  totalQuestions: number
  answeredCount: number
  correctCount: number
  wrongCount: number
  score10: number
  correctPercent: number
  startedAt: string
  submittedAt?: string | null
  topicBreakdowns: AttemptTopicBreakdown[]
}

export interface AttemptQuestionResponse extends QuestionResponse {
  position?: number
}

export interface AttemptResultResponse {
  attemptId: number
  userId: number
  username: string
  displayName: string
  roomId?: number | null
  roomCode?: string | null
  roomName?: string | null
  mode: AttemptMode
  status: AttemptStatus
  startedAt: string
  deadlineAt?: string | null
  serverNow?: string | null
  submittedAt?: string | null
  durationSeconds?: number
  totalQuestions: number
  answeredCount: number
  correctCount: number
  wrongCount: number
  unansweredCount: number
  score10: number
  correctPercent: number
  answers: AttemptAnswerResponse[]
  questions?: AttemptQuestionResponse[]
  topicBreakdowns?: AttemptTopicBreakdown[]
}
