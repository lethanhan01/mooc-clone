// @vitest-environment jsdom
/**
 * @file student-exam-log.test.ts
 * @description Unit test cho tiện ích ghi/đọc/lọc log bài làm sinh viên tại client.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttemptQuestionResponse } from '@/types'
import {
  appendStudentExamLog,
  buildStudentExamLogKey,
  filterStudentLogLines,
  formatSelectedAnswerDetail,
  formatStudentExamLogLine,
  hasStudentExamLog,
  readStudentExamLogLines,
} from './student-exam-log'

function makeQuestion(id: number, optionIds: number[]): AttemptQuestionResponse {
  return {
    id,
    content: `Câu hỏi ${id}`,
    difficulty: 'EASY',
    questionType: 'SINGLE_CHOICE',
    topic: 'Mạng máy tính',
    status: 'ACTIVE',
    options: optionIds.map((oid, idx) => ({ id: oid, content: `Phương án ${idx + 1}`, position: idx })),
  }
}

describe('student-exam-log', () => {
  afterEach(() => {
    localStorage.clear()
    delete window.gatewayApi
    vi.restoreAllMocks()
  })

  it('sanitizes dangerous characters in buildStudentExamLogKey and rejects invalid inputs', () => {
    expect(buildStudentExamLogKey('sv01', 42)).toBe('sv01_attempt-42')
    expect(buildStudentExamLogKey('../sv 01/evil\\path', 9)).toBe('sv_01_evil_path_attempt-9')
    expect(buildStudentExamLogKey('', 10)).toBeNull()
    expect(buildStudentExamLogKey('sv01', 0)).toBeNull()
    expect(buildStudentExamLogKey('sv01', -5)).toBeNull()
  })

  it('formats log lines identically to teacher format and flattens newlines', () => {
    const fixedDate = new Date(2026, 11, 22, 15, 4, 9)
    const line = formatStudentExamLogLine({
      action: 'ANSWER_SUBMIT_ERROR',
      username: 'sv01\r\n',
      detail: 'Câu 3 (Q#12) | Từ chối:\nAttempt closed\r\nnow',
      now: fixedDate,
    })

    expect(line).toBe('[2026-12-22 15:04:09] [ANSWER_SUBMIT_ERROR] sv01 | CLIENT | Câu 3 (Q#12) | Từ chối: Attempt closed now')
    expect(line.includes('\n')).toBe(false)
    expect(line.includes('\r')).toBe(false)
  })

  it('formats selected answers for single-choice, multi-choice, and fallback without question', () => {
    const q = makeQuestion(12, [101, 102, 103])
    expect(formatSelectedAnswerDetail(q, { questionId: 12, selectedOptionId: 101 })).toBe('A (id=101)')
    expect(formatSelectedAnswerDetail(q, { questionId: 12, selectedOptionIds: [101, 103] })).toBe('A, C (ids=101,103)')
    expect(formatSelectedAnswerDetail(undefined, { questionId: 12, selectedOptionId: 102 })).toBe('optionId=102')
    expect(formatSelectedAnswerDetail(undefined, { questionId: 12, selectedOptionIds: [102, 103] })).toBe('optionIds=102,103')
  })

  it('appends and reads newest-first via Electron gatewayApi when available', () => {
    const files = new Map<string, string>()
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      appendExamLog: vi.fn((key: string, line: string) => {
        files.set(key, `${files.get(key) ?? ''}${line}\n`)
        return true
      }),
      readExamLog: vi.fn((key: string) => files.get(key) ?? null),
    }

    expect(hasStudentExamLog('sv01', 7)).toBe(false)

    const ok1 = appendStudentExamLog({
      username: 'sv01',
      attemptId: 7,
      action: 'SESSION_START',
      detail: 'roomId=5 attemptId=7 | Thi giữa kỳ',
      now: new Date(2026, 11, 22, 9, 0, 1),
    })
    const ok2 = appendStudentExamLog({
      username: 'sv01',
      attemptId: 7,
      action: 'ANSWER_SUBMIT_QUEUED',
      detail: 'Câu 1 (Q#10) | Đáp án: A (id=101) | Lỗi mạng: mất kết nối',
      now: new Date(2026, 11, 22, 9, 1, 2),
    })

    expect(ok1).toBe(true)
    expect(ok2).toBe(true)
    expect(hasStudentExamLog('sv01', 7)).toBe(true)
    expect(window.gatewayApi.appendExamLog).toHaveBeenCalledTimes(2)

    const lines = readStudentExamLogLines('sv01', 7)
    expect(lines).toEqual([
      '[2026-12-22 09:01:02] [ANSWER_SUBMIT_QUEUED] sv01 | CLIENT | Câu 1 (Q#10) | Đáp án: A (id=101) | Lỗi mạng: mất kết nối',
      '[2026-12-22 09:00:01] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=7 | Thi giữa kỳ',
    ])
  })

  it('falls back to localStorage when gatewayApi is unavailable', () => {
    appendStudentExamLog({
      username: 'sv02',
      attemptId: 15,
      action: 'NETWORK_DISCONNECTED',
      detail: 'Mất kết nối tới server',
      now: new Date(2026, 11, 22, 10, 0, 0),
    })
    appendStudentExamLog({
      username: 'sv02',
      attemptId: 15,
      action: 'NETWORK_RECONNECTED',
      detail: 'Đã khôi phục kết nối tới server',
      now: new Date(2026, 11, 22, 10, 0, 10),
    })

    expect(hasStudentExamLog('sv02', 15)).toBe(true)
    expect(readStudentExamLogLines('sv02', 15)).toEqual([
      '[2026-12-22 10:00:10] [NETWORK_RECONNECTED] sv02 | CLIENT | Đã khôi phục kết nối tới server',
      '[2026-12-22 10:00:00] [NETWORK_DISCONNECTED] sv02 | CLIENT | Mất kết nối tới server',
    ])
  })

  it('filters log lines accurately by action group tokens and case-insensitive query', () => {
    const lines = [
      '[2026-12-22 10:05:00] [EXAM_SUBMIT_OK] sv01 | CLIENT | mode=MANUAL | submitted=10/10',
      '[2026-12-22 10:04:00] [SYNC_ANSWER_OK] sv01 | CLIENT | Q#12 | Đáp án: optionId=101',
      '[2026-12-22 10:03:00] [NETWORK_RECONNECTED] sv01 | CLIENT | Đã khôi phục kết nối',
      '[2026-12-22 10:02:00] [ANSWER_SUBMIT_QUEUED] sv01 | CLIENT | Câu 3 (Q#12) | Đáp án: A (id=101) | Lỗi mạng',
      '[2026-12-22 10:01:00] [NETWORK_DISCONNECTED] sv01 | CLIENT | Mất kết nối [ANSWER_SUBMIT_OK]',
      '[2026-12-22 10:00:00] [ANSWER_SUBMIT_OK] sv01 | CLIENT | Câu 1 (Q#10) | Đáp án: B (id=99)',
    ]

    expect(filterStudentLogLines(lines, 'all', '')).toHaveLength(6)
    expect(filterStudentLogLines(lines, 'answer', '')).toHaveLength(2)
    expect(filterStudentLogLines(lines, 'error', '')).toHaveLength(2)
    expect(filterStudentLogLines(lines, 'sync', '')).toHaveLength(1)
    expect(filterStudentLogLines(lines, 'network', '')).toHaveLength(2)
    expect(filterStudentLogLines(lines, 'submit', '')).toHaveLength(1)
    expect(filterStudentLogLines(lines, 'error', 'câu 3')).toEqual([lines[3]])
  })
})
