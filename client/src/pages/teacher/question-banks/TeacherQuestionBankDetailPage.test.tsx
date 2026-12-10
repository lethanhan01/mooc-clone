import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TeacherQuestionBankDetailPage from './TeacherQuestionBankDetailPage'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'
import { MOCK_BANKS, MOCK_QUESTIONS, MOCK_SUBJECTS } from '@/mocks/teacher-workflow.fixtures'

describe('TeacherQuestionBankDetailPage', () => {
  beforeEach(() => {
    useMockTeacherStore.setState({
      subjects: MOCK_SUBJECTS.map((s) => ({ ...s })),
      banks: MOCK_BANKS.map((b) => ({ ...b })),
      questions: MOCK_QUESTIONS.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) })),
    })
  })

  it('displays and updates both bank name and subject name', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/bank-1']}>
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

    const state = useMockTeacherStore.getState()
    const updatedBank = state.banks.find((b) => b.id === 'bank-1')
    const updatedSubject = state.subjects.find((s) => s.id === 'sub-it4549')

    expect(updatedBank?.name).toBe('Ngân hàng IT4549 — Giữa kỳ')
    expect(updatedBank?.subjectName).toBe('Công nghệ phần mềm ITSS')
    expect(updatedSubject?.name).toBe('Công nghệ phần mềm ITSS')
  })

  it('shows inline validation error when subject name is empty', () => {
    render(
      <MemoryRouter initialEntries={['/teacher/question-banks/bank-1']}>
        <Routes>
          <Route path="/teacher/question-banks/:bankId" element={<TeacherQuestionBankDetailPage />} />
        </Routes>
      </MemoryRouter>
    )

    const subjectInput = screen.getByLabelText(/tên môn học/i)
    fireEvent.change(subjectInput, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu thay đổi/i }))

    expect(screen.getByText(/nhập tên môn học/i)).toBeInTheDocument()
  })
})
