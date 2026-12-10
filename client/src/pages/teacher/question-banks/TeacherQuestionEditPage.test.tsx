import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TeacherQuestionEditPage from './TeacherQuestionEditPage'
import TeacherQuestionFormPage from './TeacherQuestionFormPage'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'
import { MOCK_BANKS, MOCK_QUESTIONS } from '@/mocks/teacher-workflow.fixtures'

describe('Question Bank Multi-Answer & Multi-Topic Editors', () => {
  beforeEach(() => {
    useMockTeacherStore.setState({
      banks: [...MOCK_BANKS],
      questions: MOCK_QUESTIONS.map((q) => ({
        ...q,
        options: q.options.map((o) => ({ ...o })),
      })),
    })
  })

  it('allows selecting multiple correct answers and multiple topic checkboxes when editing a question', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/bank-1/questions/q1']}>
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

    const updated = useMockTeacherStore.getState().questions.find((q) => q.id === 'q1')
    expect(updated?.type).toBe('MULTI')
    expect(updated?.topic).toBe('Quy trình, Kiểm thử')
    expect(updated?.options.map((o) => o.isCorrect)).toEqual([true, true, false, false])
  })

  it('reverts auto-promoted MULTI back to SINGLE if deselected down to one answer and validates empty topics', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/bank-1/questions/q1']}>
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

    fireEvent.click(quyTrinhBox)
    fireEvent.click(screen.getByRole('button', { name: /lưu chỉnh sửa/i }))
    const updated = useMockTeacherStore.getState().questions.find((q) => q.id === 'q1')
    expect(updated?.type).toBe('SINGLE')
    expect(updated?.topic).toBe('Quy trình')
  })

  it('allows selecting topic checkboxes, adding a custom topic, and picking multiple answers when creating a question', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/bank-1/questions/new']}>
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

    const created = useMockTeacherStore
      .getState()
      .questions.find((q) => q.content === 'Câu hỏi chọn nhiều đáp án và chủ đề mới')
    expect(created?.type).toBe('MULTI')
    expect(created?.topic).toBe('Agile, Architecture')
    expect(created?.options.map((o) => o.isCorrect)).toEqual([true, false, true])
  })
})
