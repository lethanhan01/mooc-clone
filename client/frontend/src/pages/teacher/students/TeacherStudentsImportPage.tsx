import { useState } from 'react'
import { Card } from '@/components/ui/data-display'
import { Button, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Input, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { useImportStudentsMutation, useStudentsListQuery } from '@/hooks/queries'
import { parseStudentCsvRows } from '@/utils/csv'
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
    const u = username.trim()
    const fn = fullName.trim()
    const em = email.trim()
    const next: StudentFormErrors = {}

    if (!u) next.username = 'Nhập mã sinh viên hoặc tên đăng nhập'
    else if (students.some((s) => s.username.toLowerCase() === u.toLowerCase())) next.username = 'Mã sinh viên / tên đăng nhập đã tồn tại'
    if (!fn) next.fullName = 'Nhập họ và tên sinh viên'
    if (!em) next.email = 'Nhập địa chỉ email'
    else if (!em.includes('@')) next.email = 'Email chưa đúng định dạng'
    else if (students.some((s) => s.email.toLowerCase() === em.toLowerCase())) next.email = 'Email đã tồn tại trong danh sách'

    setErrors(next)
    if (Object.keys(next).length > 0) return

    try {
      const res = await importStudentsMutation.mutateAsync([{ username: u, fullName: fn, email: em }])
      if (res.createdCount === 0) return void toast.error('Tài khoản hoặc email đã tồn tại trên máy chủ')
      toast.success(`Đã thêm tài khoản ${fn}`)
      setUsername(''); setFullName(''); setEmail('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thêm sinh viên')
    }
  }

  async function handleImport() {
    const rows = parseStudentCsvRows(raw)
    if (rows.length === 0) return void toast.error('CSV không có dòng dữ liệu hợp lệ')
    try {
      const res = await importStudentsMutation.mutateAsync(rows)
      toast.success(`Đã import ${res.createdCount} tài khoản mới${res.skippedCount > 0 ? ` (bỏ qua ${res.skippedCount} dòng trùng/lỗi)` : ''}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể import danh sách sinh viên')
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">Đăng ký sinh viên</Heading>
        <Text size="sm" tone="muted">
          Thêm từng sinh viên trực tiếp hoặc nhập hàng loạt bằng CSV — Server C11 + OpenSSL sinh mật khẩu tạm và lưu vào SQLite
        </Text>
      </header>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Thêm sinh viên thủ công</Heading>
        <Form onSubmit={(e) => void handleAddStudent(e)} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="stu-username" label="Mã sinh viên / Tên đăng nhập" error={errors.username} required>
              <Input
                id="stu-username"
                placeholder="20236001"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => { setUsername(e.target.value); setErrors((p) => ({ ...p, username: undefined })) }}
              />
            </FormField>
            <FormField id="stu-fullname" label="Họ và tên" error={errors.fullName} required>
              <Input
                id="stu-fullname"
                placeholder="Lê Văn C"
                value={fullName}
                onChange={(e) => { setFullName(e.target.value); setErrors((p) => ({ ...p, fullName: undefined })) }}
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
                onChange={(e) => { setEmail(e.target.value); setErrors((p) => ({ ...p, email: undefined })) }}
              />
            </FormField>
          </div>
          <SubmitButton variant="primary" size="sm" loading={importStudentsMutation.isPending}>Thêm sinh viên</SubmitButton>
        </Form>
      </Card>

      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <FormField id="stu-csv" label="Nhập hàng loạt bằng CSV (username,fullName,email)">
          <Textarea id="stu-csv" rows={4} className="font-mono text-sm" value={raw} onChange={(e) => setRaw(e.target.value)} />
        </FormField>
        <Button type="button" variant="outline" size="sm" disabled={importStudentsMutation.isPending} onClick={() => void handleImport()}>
          Import tài khoản
        </Button>
      </Card>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Tài khoản hiện có ({students.length})</Heading>
        {isLoading ? (
          <Text size="sm" tone="muted">Đang tải danh sách sinh viên...</Text>
        ) : (
          <ul className="m-0 list-none space-y-2 p-0">
            {students.map((stu) => (
              <li key={stu.id} className="rounded-lg border border-line-subtle px-3 py-2 text-sm">
                {stu.fullName} · {stu.username} · {stu.email}
                {stu.tempPassword && <> · mk tạm: <code>{stu.tempPassword}</code></>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
