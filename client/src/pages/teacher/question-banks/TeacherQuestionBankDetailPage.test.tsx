import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TeacherQuestionBankDetailPage from './TeacherQuestionBankDetailPage'
import type { QuestionBankDto, QuestionResponse } from '@/types'

const mockUpdateBank = vi.fn().mockResolvedValue({})
const mockUpdateSubject = vi.fn().mockResolvedValue({})
const mockDeleteQuestion = vi.fn().mockResolvedValue({})

const SAMPLE_QUESTION: QuestionResponse = {
  id: 1,
  bankId: 1,
  topic: 'Quy trình',
  difficulty: 'EASY',
  questionType: 'SINGLE',
  content: 'Câu hỏi mẫu trong SQLite?',
  status: 'ACTIVE',
  options: [
    { id: 1, content: 'Đáp án A', position: 1, isCorrect: false },
    { id: 2, content: 'Đáp án B', position: 2, isCorrect: true },
  ],
}

const SAMPLE_BANK: QuestionBankDto = {
  id: 1,
  name: 'Ngân hàng IT4549 — Cuối kỳ',
  subjectId: 1,
  subjectCode: 'IT4549',
  subjectName: 'Phát triển phần mềm theo chuẩn kỹ năng ITSS',
  description: 'Bộ đề chuẩn SQLite',
  tags: ['ITSS', 'Cuối kỳ'],
  updatedAt: '2026-12-01T00:00:00Z',
  questionCount: 1,
  questions: [SAMPLE_QUESTION],
}

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useBankDetailQuery: () => ({ data: SAMPLE_BANK, isLoading: false }),
    useQuestionsByBankQuery: () => ({ data: [SAMPLE_QUESTION], isLoading: false }),
    useUpdateBankMutation: () => ({ mutateAsync: mockUpdateBank, isPending: false }),
    useUpdateSubjectMutation: () => ({ mutateAsync: mockUpdateSubject, isPending: false }),
    useDeleteQuestionMutation: () => ({ mutateAsync: mockDeleteQuestion, isPending: false }),
  }
})

describe('TeacherQuestionBankDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('displays and updates both bank name and subject name', async () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/1']}>
        <Routes>
          <Route path="/teacher/question-banks/:bankId" element={<TeacherQuestionBankDetailPage />} />
        </Routes>
      </MemoryRouter>
    )

    const bankInput = screen.getByLabelText(/tên bộ đề/i)
    const subjectInput = screen.getByLabelText(/tên môn học/i)

    expect(bankInput).toHaveValue('Ngân hàng IT4549 — Cuối kỳ')
    expect(subjectInput).toHaveValue('Phát triển phần mềm theo chuẩn kỹ năng ITSS')

    fireEvent.change(bankInput, { target: { value: 'Ngân hàng IT4549 — Giữa kỳ' } })
    fireEvent.change(subjectInput, { target: { value: 'Công nghệ phần mềm ITSS' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu thay đổi/i }))

    expect(mockUpdateBank).toHaveBeenCalledWith({
      id: 1,
      name: 'Ngân hàng IT4549 — Giữa kỳ',
      subjectName: 'Công nghệ phần mềm ITSS',
    })
  })

  it('shows inline validation error when subject name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/1']}>
        <Routes>
          <Route path="/teacher/question-banks/:bankId" element={<TeacherQuestionBankDetailPage />} />
        </Routes>
      </MemoryRouter>
    )

    const subjectInput = screen.getByLabelText(/tên môn học/i)
    fireEvent.change(subjectInput, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu thay đổi/i }))

    expect(screen.getByText(/nhập tên môn học/i)).toBeInTheDocument()
    expect(mockUpdateBank).not.toHaveBeenCalled()
  })
})
