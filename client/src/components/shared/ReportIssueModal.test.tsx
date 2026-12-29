// @vitest-environment jsdom
/**
 * @file ReportIssueModal.test.tsx
 * @description Kiểm thử modal báo cáo tại chỗ cho lỗi câu hỏi (QUESTION) và phòng thi (EXAM).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReportIssueModal } from './ReportIssueModal'

const mockMutateAsync = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastError = vi.fn()

vi.mock('@/api', () => ({
  useCreateReportMutation: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
}))

vi.mock('@/utils/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

describe('ReportIssueModal', () => {
  beforeEach(() => {
    mockMutateAsync.mockReset()
    mockToastSuccess.mockReset()
    mockToastError.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders nothing when context is null', () => {
    const { container } = render(<ReportIssueModal context={null} onClose={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })

  it('submits QUESTION report with locked roomId/questionId and closes on success', async () => {
    mockMutateAsync.mockResolvedValue({ id: 9 })
    const onClose = vi.fn()

    render(
      <ReportIssueModal
        context={{ category: 'QUESTION', roomId: 4, roomName: 'Thi GK', questionId: 501, questionNumber: 3 }}
        onClose={onClose}
      />,
    )

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/Câu #501/)).toBeTruthy()
    expect(screen.getByText(/Phòng #4/)).toBeTruthy()

    const titleInput = screen.getByLabelText(/Tên lỗi/) as HTMLInputElement
    expect(titleInput.value).toContain('Câu 3')

    fireEvent.change(screen.getByLabelText(/Miêu tả lỗi/), { target: { value: '  Đáp án B bị trùng với C  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi báo cáo' }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        category: 'QUESTION',
        roomId: 4,
        questionId: 501,
        title: titleInput.value.trim(),
        content: 'Đáp án B bị trùng với C',
      })
    })
    expect(mockToastSuccess).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('blocks blank content and submits EXAM report without questionId', async () => {
    mockMutateAsync.mockResolvedValue({ id: 10 })
    const onClose = vi.fn()

    render(
      <ReportIssueModal
        context={{ category: 'EXAM', roomId: 7, roomName: 'Thi CK' }}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByLabelText(/Miêu tả lỗi/), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi báo cáo' }))
    expect(mockMutateAsync).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Miêu tả lỗi/), { target: { value: 'Đồng hồ đếm ngược bị giật' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi báo cáo' }))

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        category: 'EXAM',
        roomId: 7,
        title: 'Lỗi bài thi phòng #7',
        content: 'Đồng hồ đếm ngược bị giật',
      })
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape key', () => {
    const onClose = vi.fn()
    render(<ReportIssueModal context={{ category: 'EXAM', roomId: 2 }} onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
