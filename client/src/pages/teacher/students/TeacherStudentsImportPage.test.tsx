import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TeacherStudentsImportPage from './TeacherStudentsImportPage'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'
import { MOCK_STUDENTS } from '@/mocks/teacher-workflow.fixtures'

describe('TeacherStudentsImportPage', () => {
  beforeEach(() => {
    useMockTeacherStore.setState({
      students: MOCK_STUDENTS.map((s) => ({ ...s })),
    })
  })

  it('allows registering a student via normal form inputs and validates empty fields', () => {
    render(
      <MemoryRouter>
        <TeacherStudentsImportPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /thêm sinh viên/i }))
    expect(screen.getByText(/nhập mã sinh viên hoặc tên đăng nhập/i)).toBeInTheDocument()
    expect(screen.getByText(/nhập họ và tên sinh viên/i)).toBeInTheDocument()
    expect(screen.getByText(/nhập địa chỉ email/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/mã sinh viên \/ tên đăng nhập/i), {
      target: { value: '20239999' },
    })
    fireEvent.change(screen.getByLabelText(/họ và tên/i), {
      target: { value: 'Nguyễn Minh Quân' },
    })
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: 'quan.nm239999@sis.hust.edu.vn' },
    })
    fireEvent.click(screen.getByRole('button', { name: /thêm sinh viên/i }))

    const students = useMockTeacherStore.getState().students
    expect(students).toHaveLength(3)
    expect(students[0].username).toBe('20239999')
    expect(students[0].fullName).toBe('Nguyễn Minh Quân')
    expect(students[0].email).toBe('quan.nm239999@sis.hust.edu.vn')
    expect(screen.getByText(/Tài khoản hiện có \(3\)/i)).toBeInTheDocument()
  })

  it('still allows bulk CSV import alongside manual input', () => {
    render(
      <MemoryRouter>
        <TeacherStudentsImportPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /import tài khoản/i }))
    expect(useMockTeacherStore.getState().students).toHaveLength(4)
    expect(screen.getByText(/Tài khoản hiện có \(4\)/i)).toBeInTheDocument()
  })
})
