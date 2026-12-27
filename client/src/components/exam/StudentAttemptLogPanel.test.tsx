// @vitest-environment jsdom
/**
 * @file StudentAttemptLogPanel.test.tsx
 * @description Kiểm thử panel hiển thị nhật ký bài làm sinh viên lọc từ `student.log` chung.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { appendStudentExamLog } from '@/utils/student-exam-log'
import { StudentAttemptLogPanel } from './StudentAttemptLogPanel'

describe('StudentAttemptLogPanel', () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  it('filters single student.log by (username + roomId + attemptId), renders newest-first and supports search', () => {
    appendStudentExamLog({
      username: 'sv01',
      action: 'AUTH_LOGIN_OK',
      detail: 'role=STUDENT',
      now: new Date(Date.UTC(2026, 11, 22, 0, 59, 0, 0)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 210,
      action: 'SESSION_START',
      detail: 'title="Other Attempt"',
      now: new Date(Date.UTC(2026, 11, 22, 0, 59, 30, 0)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      action: 'SESSION_START',
      detail: 'title="Thi cuối kỳ"',
      now: new Date(Date.UTC(2026, 11, 22, 1, 0, 0, 100)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      action: 'ANSWER_SUBMIT_OK',
      detail: 'qId=10 ans=101',
      now: new Date(Date.UTC(2026, 11, 22, 1, 1, 0, 200)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      action: 'ANSWER_SUBMIT_ERROR',
      detail: 'qId=12 ans=102 err="Mất kết nối"',
      now: new Date(Date.UTC(2026, 11, 22, 1, 2, 0, 300)),
    })

    render(<StudentAttemptLogPanel username="sv01" roomId={5} attemptId={21} />)

    const pre = screen.getByTestId('student-logs-pre')
    expect(pre.textContent).toBe(
      [
        '[2026-12-22T08:02:00.300+07:00] [ERROR] [ANSWER_SUBMIT_ERROR] sv01 | CLIENT | roomId=5 attemptId=21 qId=12 ans=102 err="Mất kết nối"',
        '[2026-12-22T08:01:00.200+07:00] [INFO] [ANSWER_SUBMIT_OK] sv01 | CLIENT | roomId=5 attemptId=21 qId=10 ans=101',
        '[2026-12-22T08:00:00.100+07:00] [INFO] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=21 title="Thi cuối kỳ"',
      ].join('\n')
    )
    expect(screen.getByText('3/3 dòng')).toBeTruthy()

    const searchInput = screen.getByLabelText('Lọc nhanh log theo từ khóa')
    fireEvent.change(searchInput, { target: { value: 'qId=12' } })
    expect(screen.getByText('1/3 dòng')).toBeTruthy()
    expect(screen.getByTestId('student-logs-pre').textContent).toContain('[ANSWER_SUBMIT_ERROR]')
  })

  it('shows clear empty message and disables download button when no local log exists', () => {
    render(<StudentAttemptLogPanel username="sv01" roomId={5} attemptId={999} />)

    expect(screen.queryByTestId('student-logs-pre')).toBeNull()
    const emptyEl = screen.getByText(/Chưa có tệp nhật ký cục bộ trên máy này/i)
    expect(emptyEl.tagName).toBe('P')
    const helperEl = screen.getByText(/Nhật ký được lưu trực tiếp trên máy tính này/i)
    expect(helperEl.tagName).toBe('P')
    const downloadBtn = screen.getByRole('button', { name: /Tải \.txt/i }) as HTMLButtonElement
    expect(downloadBtn.disabled).toBe(true)
  })
})
