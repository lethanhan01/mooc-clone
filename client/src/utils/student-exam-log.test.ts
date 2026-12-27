// @vitest-environment jsdom
/**
 * @file student-exam-log.test.ts
 * @description Kiểm thử ghi/đọc/lọc nhật ký cục bộ của sinh viên trên 1 tệp duy nhất `student.log`
 * (key `'student'`), định dạng ISO-8601 +07:00 có mili-giây, `[LEVEL]`, và lọc biên `(username + roomId + attemptId)`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appendStudentExamLog,
  filterStudentLogLines,
  formatStudentExamLogLine,
  hasExactLogToken,
  quoteLogValue,
  readStudentExamLogLines,
  STUDENT_LOG_FILE_KEY,
  STUDENT_LOG_STORAGE_KEY,
} from './student-exam-log'

describe('student-exam-log', () => {
  afterEach(() => {
    localStorage.clear()
    delete window.gatewayApi
  })

  it('formats lines in ISO-8601 +07:00 with ms, auto [LEVEL], roomId and attemptId tokens', () => {
    const t = new Date(Date.UTC(2026, 11, 27, 11, 6, 34, 123))
    expect(
      formatStudentExamLogLine({
        action: 'ANSWER_SUBMIT_OK',
        username: 'sv01',
        roomId: 12,
        attemptId: 99,
        detail: 'qId=31 ans=123',
        now: t,
      })
    ).toBe('[2026-12-27T18:06:34.123+07:00] [INFO] [ANSWER_SUBMIT_OK] sv01 | CLIENT | roomId=12 attemptId=99 qId=31 ans=123')

    expect(
      formatStudentExamLogLine({
        action: 'ANSWER_SUBMIT_ERROR',
        username: 'sv01',
        roomId: 12,
        attemptId: 99,
        detail: `qId=31 ans=123 err=${quoteLogValue('Mất\nkết "nối"')}`,
        now: t,
      })
    ).toBe(
      '[2026-12-27T18:06:34.123+07:00] [ERROR] [ANSWER_SUBMIT_ERROR] sv01 | CLIENT | roomId=12 attemptId=99 qId=31 ans=123 err="Mất kết \\"nối\\""'
    )

    expect(
      formatStudentExamLogLine({
        action: 'TAB_SWITCH',
        username: 'sv01',
        roomId: 12,
        attemptId: 99,
        now: t,
      })
    ).toBe('[2026-12-27T18:06:34.123+07:00] [WARN] [TAB_SWITCH] sv01 | CLIENT | roomId=12 attemptId=99')
  })

  it('appends all student events to a single Electron key "student" and reads back filtered by attempt', () => {
    let stored = ''
    const appendRoleLog = vi.fn((_role: 'student', _key: string, content: string) => {
      stored += `${content}\n`
      return true
    })
    const readRoleLog = vi.fn(() => stored)

    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      appendRoleLog,
      readRoleLog,
    }

    appendStudentExamLog({
      username: 'sv01',
      action: 'AUTH_LOGIN_OK',
      detail: 'role=STUDENT',
      now: new Date(Date.UTC(2026, 11, 27, 1, 0, 0, 0)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 7,
      action: 'SESSION_START',
      detail: 'title="Thi GK"',
      now: new Date(Date.UTC(2026, 11, 27, 1, 1, 0, 10)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 70,
      action: 'ANSWER_SUBMIT_OK',
      detail: 'qId=9 ans=90',
      now: new Date(Date.UTC(2026, 11, 27, 1, 2, 0, 20)),
    })
    appendStudentExamLog({
      username: 'sv02',
      roomId: 5,
      attemptId: 7,
      action: 'ANSWER_SUBMIT_OK',
      detail: 'qId=8 ans=80',
      now: new Date(Date.UTC(2026, 11, 27, 1, 3, 0, 30)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 7,
      action: 'ANSWER_SUBMIT_OK',
      detail: 'qId=1 ans=11',
      now: new Date(Date.UTC(2026, 11, 27, 1, 4, 0, 40)),
    })

    expect(appendRoleLog).toHaveBeenCalledTimes(5)
    for (let i = 1; i <= 5; i++) {
      expect(appendRoleLog).toHaveBeenNthCalledWith(i, 'student', STUDENT_LOG_FILE_KEY, expect.any(String))
    }

    const lines = readStudentExamLogLines('sv01', 5, 7)
    expect(lines).toEqual([
      '[2026-12-27T08:04:00.040+07:00] [INFO] [ANSWER_SUBMIT_OK] sv01 | CLIENT | roomId=5 attemptId=7 qId=1 ans=11',
      '[2026-12-27T08:01:00.010+07:00] [INFO] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=7 title="Thi GK"',
    ])
  })

  it('falls back to single localStorage key and matches exact token boundaries', () => {
    expect(hasExactLogToken('roomId=1 attemptId=10 qId=1', 'attemptId=1')).toBe(false)
    expect(hasExactLogToken('roomId=1 attemptId=1 qId=1', 'attemptId=1')).toBe(true)

    appendStudentExamLog({
      username: 'sv02',
      roomId: 8,
      attemptId: 15,
      action: 'FLAG_TOGGLE',
      detail: 'qId=4 flagged=true',
      now: new Date(Date.UTC(2026, 11, 27, 2, 0, 0, 0)),
    })
    expect(localStorage.getItem(STUDENT_LOG_STORAGE_KEY)).toContain('[FLAG_TOGGLE]')

    const lines = readStudentExamLogLines('sv02', 8, 15)
    expect(lines).toHaveLength(1)
    expect(filterStudentLogLines(lines, 'answer', '')).toEqual(lines)
    expect(filterStudentLogLines(lines, 'error', '')).toEqual([])
  })
})
