import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TeacherStudentsImportPage from './TeacherStudentsImportPage'
import type { StudentAccountDto } from '@/types'

const mockImportStudents = vi.fn().mockResolvedValue({
  createdCount: 1,
  skippedCount: 0,
  students: [],
})

const EXISTING_STUDENTS: StudentAccountDto[] = [
  {
    id: 1,
    username: '20235760',
    fullName: 'Nguyễn Văn A',
    displayName: 'Nguyễn Văn A',
    email: 'a.nv235760@sis.hust.edu.vn',
    status: 'ACTIVE',
    tempPassword: '',
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 2,
    username: '20235761',
    fullName: 'Trần Thị B',
    displayName: 'Trần Thị B',
    email: 'b.tt235761@sis.hust.edu.vn',
    status: 'ACTIVE',
    tempPassword: '',
    createdAt: '2026-12-01T00:00:00Z',
  },
]

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useStudentsListQuery: () => ({ data: EXISTING_STUDENTS, isLoading: false }),
    useImportStudentsMutation: () => ({ mutateAsync: mockImportStudents, isPending: false }),
  }
})

describe('TeacherStudentsImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows registering a student via normal form inputs and validates empty fields', () => {
    render(
      <MemoryRouter>
        <TeacherStudentsImportPage />
      </MemoryRouter>
    )

    expect(screen.getByText(/Tài khoản hiện có \(2\)/i)).toBeInTheDocument()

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

    expect(mockImportStudents).toHaveBeenCalledWith([
      {
        username: '20239999',
        fullName: 'Nguyễn Minh Quân',
        email: 'quan.nm239999@sis.hust.edu.vn',
      },
    ])
  })

  it('still allows bulk CSV import alongside manual input', () => {
    render(
      <MemoryRouter>
        <TeacherStudentsImportPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /import tài khoản/i }))
    expect(mockImportStudents).toHaveBeenCalledWith([
      {
        username: '20236001',
        fullName: 'Lê Văn C',
        email: 'c.lv236001@sis.hust.edu.vn',
      },
      {
        username: '20236002',
        fullName: 'Phạm Thị D',
        email: 'd.pt236002@sis.hust.edu.vn',
      },
    ])
  })
})
