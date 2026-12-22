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
    expect(buildStudentExamLogKey('sv01', 5, 42, '2026-12-22T09:00:01Z')).toBe(
      'sv01_room-5_attempt-42_20261222T090001Z'
    )
    expect(buildStudentExamLogKey('../sv 01/evil\\path', 9, 12, '2026-12-22T09:00:01Z')).toBe(
      'sv_01_evil_path_room-9_attempt-12_20261222T090001Z'
    )
    expect(buildStudentExamLogKey('sv01', undefined, 42, '2026-12-22T09:00:01Z')).toBe(
      'sv01_room-0_attempt-42_20261222T090001Z'
    )
    expect(buildStudentExamLogKey('', 5, 10, '2026-12-22T09:00:01Z')).toBeNull()
    expect(buildStudentExamLogKey('sv01', 5, 0, '2026-12-22T09:00:01Z')).toBeNull()
    expect(buildStudentExamLogKey('sv01', 5, -5, '2026-12-22T09:00:01Z')).toBeNull()
    expect(buildStudentExamLogKey('sv01', 5, 42, '')).toBeNull()
    expect(buildStudentExamLogKey('sv01', 5, 42, undefined)).toBeNull()
  })

  it('isolates logs for two attempts sharing the same attemptId across DB resets via startedAt', () => {
    const oldStartedAt = '2026-12-22T09:49:08Z'
    const newStartedAt = '2026-12-22T12:10:03Z'

    appendStudentExamLog({
      username: 'student_alice',
      roomId: 1,
      attemptId: 1,
      startedAt: oldStartedAt,
      action: 'SESSION_START',
      detail: 'roomId=1 attemptId=1 | Lớp LTM thứ 2',
      now: new Date(Date.UTC(2026, 11, 22, 9, 49, 8)),
    })

    expect(hasStudentExamLog('student_alice', 1, 1, oldStartedAt)).toBe(true)
    expect(hasStudentExamLog('student_alice', 1, 1, newStartedAt)).toBe(false)

    appendStudentExamLog({
      username: 'student_alice',
      roomId: 1,
      attemptId: 1,
      startedAt: newStartedAt,
      action: 'SESSION_START',
      detail: 'roomId=1 attemptId=1 | thi cuối kì điện toán đám mây',
      now: new Date(Date.UTC(2026, 11, 22, 12, 10, 3)),
    })

    expect(readStudentExamLogLines('student_alice', 1, 1, newStartedAt)).toEqual([
      '[2026-12-22 19:10:03] [SESSION_START] student_alice | CLIENT | roomId=1 attemptId=1 | thi cuối kì điện toán đám mây',
    ])
    expect(readStudentExamLogLines('student_alice', 1, 1, oldStartedAt)).toEqual([
      '[2026-12-22 16:49:08] [SESSION_START] student_alice | CLIENT | roomId=1 attemptId=1 | Lớp LTM thứ 2',
    ])
  })

  it('formats log lines in ISO UTC on disk and flattens newlines', () => {
    const fixedDate = new Date(Date.UTC(2026, 11, 22, 8, 4, 9))
    const line = formatStudentExamLogLine({
      action: 'ANSWER_SUBMIT_ERROR',
      username: 'sv01\r\n',
      detail: 'Câu 3 (Q#12) | Từ chối:\nAttempt closed\r\nnow',
      now: fixedDate,
    })

    expect(line).toBe('[2026-12-22T08:04:09Z] [ANSWER_SUBMIT_ERROR] sv01 | CLIENT | Câu 3 (Q#12) | Từ chối: Attempt closed now')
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

  it('appends ISO UTC and reads newest-first in UTC+7 via Electron role-log gatewayApi', () => {
    const files = new Map<string, string>()
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      appendRoleLog: vi.fn((role: 'student' | 'teacher', key: string, line: string) => {
        const pathKey = `${role}/${key}`
        files.set(pathKey, `${files.get(pathKey) ?? ''}${line}\n`)
        return true
      }),
      writeRoleLog: vi.fn(() => true),
      readRoleLog: vi.fn((role: 'student' | 'teacher', key: string) => files.get(`${role}/${key}`) ?? null),
    }

    const startedAt = '2026-12-22T02:00:01Z'
    expect(hasStudentExamLog('sv01', 5, 7, startedAt)).toBe(false)

    const ok1 = appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 7,
      startedAt,
      action: 'SESSION_START',
      detail: 'roomId=5 attemptId=7 | Thi giữa kỳ',
      now: new Date(Date.UTC(2026, 11, 22, 2, 0, 1)),
    })
    const ok2 = appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 7,
      startedAt,
      action: 'ANSWER_SUBMIT_QUEUED',
      detail: 'Câu 1 (Q#10) | Đáp án: A (id=101) | Lỗi mạng: mất kết nối',
      now: new Date(Date.UTC(2026, 11, 22, 2, 1, 2)),
    })

    expect(ok1).toBe(true)
    expect(ok2).toBe(true)
    expect(hasStudentExamLog('sv01', 5, 7, startedAt)).toBe(true)
    expect(window.gatewayApi.appendRoleLog).toHaveBeenCalledTimes(2)
    expect(window.gatewayApi.appendRoleLog).toHaveBeenNthCalledWith(
      1,
      'student',
      'sv01_room-5_attempt-7_20261222T020001Z',
      '[2026-12-22T02:00:01Z] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=7 | Thi giữa kỳ'
    )

    const lines = readStudentExamLogLines('sv01', 5, 7, startedAt)
    expect(lines).toEqual([
      '[2026-12-22 09:01:02] [ANSWER_SUBMIT_QUEUED] sv01 | CLIENT | Câu 1 (Q#10) | Đáp án: A (id=101) | Lỗi mạng: mất kết nối',
      '[2026-12-22 09:00:01] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=7 | Thi giữa kỳ',
    ])
  })

  it('falls back to localStorage when gatewayApi is unavailable', () => {
    const startedAt = '2026-12-22T03:00:00Z'
    appendStudentExamLog({
      username: 'sv02',
      roomId: 8,
      attemptId: 15,
      startedAt,
      action: 'NETWORK_DISCONNECTED',
      detail: 'Mất kết nối tới server',
      now: new Date(Date.UTC(2026, 11, 22, 3, 0, 0)),
    })
    appendStudentExamLog({
      username: 'sv02',
      roomId: 8,
      attemptId: 15,
      startedAt,
      action: 'NETWORK_RECONNECTED',
      detail: 'Đã khôi phục kết nối tới server',
      now: new Date(Date.UTC(2026, 11, 22, 3, 0, 10)),
    })

    expect(hasStudentExamLog('sv02', 8, 15, startedAt)).toBe(true)
    expect(readStudentExamLogLines('sv02', 8, 15, startedAt)).toEqual([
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
