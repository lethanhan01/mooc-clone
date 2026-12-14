import { useState } from 'react'
import { Card } from '@/components/ui/data-display'
import { Button, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Input, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { useImportStudentsMutation, useStudentsListQuery } from '@/hooks/queries'
import { parseCsvMatrix } from '@/utils/csv'
import { toast } from '@/lib/toast'

const SAMPLE = `username,fullName,email
20236001,Lê Văn C,c.lv236001@sis.hust.edu.vn
20236002,Phạm Thị D,d.pt236002@sis.hust.edu.vn`

interface StudentFormErrors {
  username?: string
  fullName?: string
  email?: string
}

export default function TeacherStudentsImportPage() {
  const { data: students = [], isLoading } = useStudentsListQuery()
  const importStudentsMutation = useImportStudentsMutation()

  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<StudentFormErrors>({})
  const [raw, setRaw] = useState(SAMPLE)

  async function handleAddStudent(event: React.FormEvent) {
    event.preventDefault()
    const nextUsername = username.trim()
    const nextFullName = fullName.trim()
    const nextEmail = email.trim()
    const nextErrors: StudentFormErrors = {}

    if (!nextUsername) nextErrors.username = 'Nhập mã sinh viên hoặc tên đăng nhập'
    if (!nextFullName) nextErrors.fullName = 'Nhập họ và tên sinh viên'
    if (!nextEmail) {
      nextErrors.email = 'Nhập địa chỉ email'
    } else if (!nextEmail.includes('@')) {
      nextErrors.email = 'Email chưa đúng định dạng'
    }

    if (
      nextUsername &&
      students.some((stu) => stu.username.toLowerCase() === nextUsername.toLowerCase())
    ) {
      nextErrors.username = 'Mã sinh viên / tên đăng nhập đã tồn tại'
    }
    if (
      nextEmail &&
      students.some((stu) => stu.email.toLowerCase() === nextEmail.toLowerCase())
    ) {
      nextErrors.email = 'Email đã tồn tại trong danh sách'
    }

    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    try {
      const res = await importStudentsMutation.mutateAsync([
        { username: nextUsername, fullName: nextFullName, email: nextEmail },
      ])
      if (res.createdCount === 0) {
        toast.error('Tài khoản hoặc email đã tồn tại trên máy chủ')
        return
      }
      toast.success(`Đã thêm tài khoản ${nextFullName}`)
      setUsername('')
      setFullName('')
      setEmail('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thêm sinh viên')
    }
  }

  async function handleImport() {
    const matrix = parseCsvMatrix(raw)
    if (matrix.length <= 1) {
      toast.error('CSV không có dòng dữ liệu hợp lệ')
      return
    }
    const rows = matrix
      .slice(1)
      .map((cols) => ({
        username: cols[0] ?? '',
        fullName: cols[1] ?? '',
        email: cols[2] ?? '',
      }))
      .filter((row) => row.username || row.email)

    if (rows.length === 0) {
      toast.error('CSV không có dòng dữ liệu hợp lệ')
      return
    }
    try {
      const res = await importStudentsMutation.mutateAsync(rows)
      toast.success(
        `Đã import ${res.createdCount} tài khoản mới${res.skippedCount > 0 ? ` (bỏ qua ${res.skippedCount} dòng trùng/lỗi)` : ''}`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể import danh sách sinh viên')
    }
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">
          Đăng ký sinh viên
        </Heading>
        <Text size="sm" tone="muted">
          Thêm từng sinh viên trực tiếp hoặc nhập hàng loạt bằng CSV — Server C11 + OpenSSL sinh mật khẩu tạm và lưu vào SQLite
        </Text>
      </header>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">
          Thêm sinh viên thủ công
        </Heading>
        <Form onSubmit={(e) => void handleAddStudent(e)} noValidate className="space-y-3">
          {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Three-column student fields] */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField
              id="stu-username"
              label="Mã sinh viên / Tên đăng nhập"
              error={errors.username}
              required
            >
              <Input
                id="stu-username"
                placeholder="20236001"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  setErrors((prev) => ({ ...prev, username: undefined }))
                }}
              />
            </FormField>
            <FormField id="stu-fullname" label="Họ và tên" error={errors.fullName} required>
              <Input
                id="stu-fullname"
                placeholder="Lê Văn C"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value)
                  setErrors((prev) => ({ ...prev, fullName: undefined }))
                }}
              />
            </FormField>
            <FormField id="stu-email" label="Email" error={errors.email} required>
              <Input
                id="stu-email"
                type="email"
                placeholder="c.lv236001@sis.hust.edu.vn"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setErrors((prev) => ({ ...prev, email: undefined }))
                }}
              />
            </FormField>
          </div>
          <SubmitButton variant="primary" size="sm" loading={importStudentsMutation.isPending}>
            Thêm sinh viên
          </SubmitButton>
        </Form>
      </Card>

      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <FormField id="stu-csv" label="Nhập hàng loạt bằng CSV (username,fullName,email)">
          <Textarea
            id="stu-csv"
            rows={4}
            className="font-mono text-sm"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
          />
        </FormField>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={importStudentsMutation.isPending}
          onClick={() => void handleImport()}
        >
          Import tài khoản
        </Button>
      </Card>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">
          Tài khoản hiện có ({students.length})
        </Heading>
        {isLoading ? (
          <Text size="sm" tone="muted">
            Đang tải danh sách sinh viên...
          </Text>
        ) : (
          <ul className="m-0 list-none space-y-2 p-0">
            {students.map((stu) => (
              <li key={stu.id} className="rounded-lg border border-line-subtle px-3 py-2 text-sm">
                {stu.fullName} · {stu.username} · {stu.email}
                {stu.tempPassword ? (
                  <>
                    {' '}
                    · mk tạm: <code>{stu.tempPassword}</code>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
