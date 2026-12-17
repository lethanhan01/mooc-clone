import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TeacherQuestionEditPage from './TeacherQuestionEditPage'
import TeacherQuestionFormPage from './TeacherQuestionFormPage'
import type { QuestionBankDto, QuestionResponse } from '@/types'

const mockCreateQuestion = vi.fn().mockResolvedValue({})
const mockUpdateQuestion = vi.fn().mockResolvedValue({})

const SAMPLE_BANK: QuestionBankDto = {
  id: 1,
  name: 'Ngân hàng Mạng máy tính',
  subjectId: 1,
  subjectCode: 'IT4062',
  subjectName: 'Lập trình mạng',
  description: '',
  tags: [],
  updatedAt: '2026-12-01T00:00:00Z',
  questionCount: 1,
}

const SAMPLE_QUESTION: QuestionResponse = {
  id: 10,
  bankId: 1,
  topic: 'Quy trình',
  difficulty: 'MEDIUM',
  questionType: 'SINGLE',
  content: 'Câu hỏi kiểm tra đa đáp án',
  status: 'ACTIVE',
  options: [
    { id: 1, content: 'Phương án A', position: 1, isCorrect: false },
    { id: 2, content: 'Phương án B', position: 2, isCorrect: true },
    { id: 3, content: 'Phương án C', position: 3, isCorrect: false },
    { id: 4, content: 'Phương án D', position: 4, isCorrect: false },
  ],
}

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useBankDetailQuery: () => ({ data: SAMPLE_BANK, isLoading: false }),
    useQuestionDetailQuery: () => ({ data: SAMPLE_QUESTION, isLoading: false }),
    useQuestionsListQuery: () => ({ data: [SAMPLE_QUESTION], isLoading: false }),
    useCreateQuestionMutation: () => ({ mutateAsync: mockCreateQuestion, isPending: false }),
    useUpdateQuestionMutation: () => ({ mutateAsync: mockUpdateQuestion, isPending: false }),
  }
})

describe('Question Bank Multi-Answer & Multi-Topic Editors', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows selecting multiple correct answers and multiple topic checkboxes when editing a question', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/1/questions/10']}>
        <Routes>
          <Route
            path="/teacher/question-banks/:bankId/questions/:questionId"
            element={<TeacherQuestionEditPage />}
          />
          <Route path="/teacher/question-banks/:bankId" element={<div>Bank Detail Route</div>} />
        </Routes>
      </MemoryRouter>
    )

    expect(screen.queryAllByRole('radio')).toHaveLength(0)

    const quyTrinhBox = screen.getByRole('checkbox', { name: 'Quy trình' })
    const kiemThuBox = screen.getByRole('checkbox', { name: 'Kiểm thử' })
    expect(quyTrinhBox).toBeChecked()
    expect(kiemThuBox).not.toBeChecked()

    fireEvent.click(kiemThuBox)
    expect(quyTrinhBox).toBeChecked()
    expect(kiemThuBox).toBeChecked()

    const answerCheckboxes = screen.getAllByRole('checkbox', { name: 'Đúng' })
    expect(answerCheckboxes).toHaveLength(4)
    expect(answerCheckboxes[0]).not.toBeChecked()
    expect(answerCheckboxes[1]).toBeChecked()

    fireEvent.click(answerCheckboxes[0])
    expect(answerCheckboxes[0]).toBeChecked()
    expect(answerCheckboxes[1]).toBeChecked()
    expect(screen.getByText('MULTI')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /lưu chỉnh sửa/i }))

    expect(mockUpdateQuestion).toHaveBeenCalledWith({
      id: 10,
      payload: expect.objectContaining({
        bankId: 1,
        questionType: 'MULTI',
        topic: 'Quy trình, Kiểm thử',
      }),
    })
  })

  it('reverts auto-promoted MULTI back to SINGLE if deselected down to one answer and validates empty topics', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/1/questions/10']}>
        <Routes>
          <Route
            path="/teacher/question-banks/:bankId/questions/:questionId"
            element={<TeacherQuestionEditPage />}
          />
          <Route path="/teacher/question-banks/:bankId" element={<div>Bank Detail Route</div>} />
        </Routes>
      </MemoryRouter>
    )

    const answerCheckboxes = screen.getAllByRole('checkbox', { name: 'Đúng' })
    fireEvent.click(answerCheckboxes[0])
    expect(screen.getByText('MULTI')).toBeInTheDocument()
    fireEvent.click(answerCheckboxes[0])
    expect(screen.getByText('SINGLE')).toBeInTheDocument()

    const quyTrinhBox = screen.getByRole('checkbox', { name: 'Quy trình' })
    fireEvent.click(quyTrinhBox)
    expect(quyTrinhBox).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: /lưu chỉnh sửa/i }))
    expect(screen.getByText(/chọn ít nhất một chủ đề/i)).toBeInTheDocument()
    expect(mockUpdateQuestion).not.toHaveBeenCalled()

    fireEvent.click(quyTrinhBox)
    fireEvent.click(screen.getByRole('button', { name: /lưu chỉnh sửa/i }))
    expect(mockUpdateQuestion).toHaveBeenCalledWith({
      id: 10,
      payload: expect.objectContaining({
        questionType: 'SINGLE',
        topic: 'Quy trình',
      }),
    })
  })

  it('allows selecting topic checkboxes, adding a custom topic, and picking multiple answers when creating a question', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/1/questions/new']}>
        <Routes>
          <Route
            path="/teacher/question-banks/:bankId/questions/new"
            element={<TeacherQuestionFormPage />}
          />
          <Route path="/teacher/question-banks/:bankId" element={<div>Bank Detail Route</div>} />
        </Routes>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/nội dung câu hỏi/i), {
      target: { value: 'Câu hỏi chọn nhiều đáp án và chủ đề mới' },
    })

    fireEvent.click(screen.getByRole('checkbox', { name: 'Agile' }))
    fireEvent.change(screen.getByLabelText(/thêm chủ đề mới/i), {
      target: { value: 'Architecture' },
    })
    fireEvent.click(screen.getByRole('button', { name: /thêm chủ đề/i }))

    expect(screen.getByRole('checkbox', { name: 'Architecture' })).toBeChecked()

    fireEvent.change(screen.getByLabelText('Đáp án A'), { target: { value: 'Lựa chọn A' } })
    fireEvent.change(screen.getByLabelText('Đáp án B'), { target: { value: 'Lựa chọn B' } })
    fireEvent.change(screen.getByLabelText('Đáp án C'), { target: { value: 'Lựa chọn C' } })

    const answerCheckboxes = screen.getAllByRole('checkbox', { name: 'Đúng' })
    fireEvent.click(answerCheckboxes[0])
    fireEvent.click(screen.getByRole('button', { name: /lưu câu hỏi/i }))
    expect(screen.getByText(/chọn ít nhất một đáp án đúng/i)).toBeInTheDocument()

    fireEvent.click(answerCheckboxes[0])
    fireEvent.click(answerCheckboxes[2])
    fireEvent.click(screen.getByRole('button', { name: /lưu câu hỏi/i }))

    expect(mockCreateQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        bankId: 1,
        questionType: 'MULTI',
        topic: 'Agile, Architecture',
        content: 'Câu hỏi chọn nhiều đáp án và chủ đề mới',
      })
    )
  })
})
