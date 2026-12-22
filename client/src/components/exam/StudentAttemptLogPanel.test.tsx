// @vitest-environment jsdom
/**
 * @file StudentAttemptLogPanel.test.tsx
 * @description Kiểm thử panel hiển thị nhật ký bài làm sinh viên lưu tại client.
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

  it('renders client logs newest-first in UTC+7 and filters by error group and search query', () => {
    const startedAt = '2026-12-22T01:00:00Z'
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      startedAt,
      action: 'SESSION_START',
      detail: 'roomId=5 attemptId=21 | Thi cuối kỳ',
      now: new Date(Date.UTC(2026, 11, 22, 1, 0, 0)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      startedAt,
      action: 'ANSWER_SUBMIT_OK',
      detail: 'Câu 1 (Q#10) | Đáp án: A (id=101)',
      now: new Date(Date.UTC(2026, 11, 22, 1, 1, 0)),
    })
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 21,
      startedAt,
      action: 'ANSWER_SUBMIT_QUEUED',
      detail: 'Câu 3 (Q#12) | Đáp án: B (id=102) | Lỗi mạng: mất kết nối',
      now: new Date(Date.UTC(2026, 11, 22, 1, 2, 0)),
    })

    render(<StudentAttemptLogPanel username="sv01" roomId={5} attemptId={21} startedAt={startedAt} />)

    const pre = screen.getByTestId('student-logs-pre')
    expect(pre.textContent).toBe(
      [
        '[2026-12-22 08:02:00] [ANSWER_SUBMIT_QUEUED] sv01 | CLIENT | Câu 3 (Q#12) | Đáp án: B (id=102) | Lỗi mạng: mất kết nối',
        '[2026-12-22 08:01:00] [ANSWER_SUBMIT_OK] sv01 | CLIENT | Câu 1 (Q#10) | Đáp án: A (id=101)',
        '[2026-12-22 08:00:00] [SESSION_START] sv01 | CLIENT | roomId=5 attemptId=21 | Thi cuối kỳ',
      ].join('\n')
    )
    expect(screen.getByText('3/3 dòng')).toBeTruthy()

    const searchInput = screen.getByLabelText('Lọc nhanh log theo từ khóa')
    fireEvent.change(searchInput, { target: { value: 'Câu 3' } })
    expect(screen.getByText('1/3 dòng')).toBeTruthy()
    expect(screen.getByTestId('student-logs-pre').textContent).toContain('[ANSWER_SUBMIT_QUEUED]')
  })

  it('shows clear empty message and disables download button when no local log exists', () => {
    render(<StudentAttemptLogPanel username="sv01" roomId={5} attemptId={999} startedAt="2026-12-22T01:00:00Z" />)

    expect(screen.queryByTestId('student-logs-pre')).toBeNull()
    const emptyEl = screen.getByText(/Chưa có tệp nhật ký cục bộ trên máy này/i)
    expect(emptyEl.tagName).toBe('P')
    const helperEl = screen.getByText(/Nhật ký được lưu trực tiếp trên máy tính này/i)
    expect(helperEl.tagName).toBe('P')
    const downloadBtn = screen.getByRole('button', { name: /Tải \.txt/i }) as HTMLButtonElement
    expect(downloadBtn.disabled).toBe(true)
  })
})
