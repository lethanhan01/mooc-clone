import { useState } from 'react'
import { Card } from '@/components/ui/Card'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { useImportStudentsMutation, useStudentsListQuery } from '@/api'
import { downloadStudentSampleExcel, parseStudentExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { StudentExcelRow } from '@/types'

export default function TeacherStudentsImportPage() {
  const { data: students = [], isLoading } = useStudentsListQuery()
  const importStudentsMutation = useImportStudentsMutation()
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<{ username?: string; fullName?: string; email?: string }>({})
  const [excelRows, setExcelRows] = useState<StudentExcelRow[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)

  async function handleAddStudent(event: React.FormEvent) {
    event.preventDefault()
    const u = username.trim(), fn = fullName.trim(), em = email.trim()
    const next: { username?: string; fullName?: string; email?: string } = {}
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
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể thêm sinh viên') }
  }

  async function handleExcelFile(file: File) {
    const rows = await parseStudentExcelFile(file)
    if (rows.length === 0) {
      setExcelRows([])
      setFileName('')
      throw new Error('File Excel không có dòng sinh viên hợp lệ nào')
    }
    setExcelRows(rows)
    setFileName(file.name)
    toast.success(`Đã đọc ${rows.length} sinh viên từ ${file.name}`)
  }

  async function handleImport() {
    if (excelRows.length === 0) return void toast.error('Vui lòng chọn file Excel (.xlsx) chứa danh sách sinh viên')
    try {
      const res = await importStudentsMutation.mutateAsync(excelRows)
      toast.success(`Đã import ${res.createdCount} tài khoản mới${res.skippedCount > 0 ? ` (bỏ qua ${res.skippedCount} dòng trùng/lỗi)` : ''}`)
      setExcelRows([])
      setFileName('')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể import danh sách sinh viên') }
  }

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">Đăng ký sinh viên</Heading>
        <Text size="sm" tone="muted">Thêm từng sinh viên trực tiếp hoặc nhập hàng loạt bằng file Excel (.xlsx) — Server C11 sinh mật khẩu tạm và lưu vào SQLite</Text>
      </header>
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Thêm sinh viên thủ công</Heading>
        <Form onSubmit={(e) => void handleAddStudent(e)} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="stu-username" label="Mã sinh viên / Tên đăng nhập" error={errors.username} required>
              <Input id="stu-username" placeholder="Nhập MSSV / tên đăng nhập" autoCorrect="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => { setUsername(e.target.value); setErrors((p) => ({ ...p, username: undefined })) }} />
            </FormField>
            <FormField id="stu-fullname" label="Họ và tên" error={errors.fullName} required>
              <Input id="stu-fullname" placeholder="Nhập họ và tên" value={fullName} onChange={(e) => { setFullName(e.target.value); setErrors((p) => ({ ...p, fullName: undefined })) }} />
            </FormField>
            <FormField id="stu-email" label="Email" error={errors.email} required>
              <Input id="stu-email" type="email" placeholder="Nhập địa chỉ email" autoCorrect="off" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setErrors((p) => ({ ...p, email: undefined })) }} />
            </FormField>
          </div>
          <SubmitButton variant="primary" size="sm" loading={importStudentsMutation.isPending}>Thêm sinh viên</SubmitButton>
        </Form>
      </Card>
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <ExcelFileUpload
          id="stu-excel"
          label="Nhập nhanh hàng loạt bằng Excel (.xlsx)"
          hint="Chỉ nhận file Excel (.xlsx) gồm 3 cột: MSSV / Tên đăng nhập, Họ và tên, Email (không chấp nhận CSV)."
          selectedFileName={fileName}
          fileError={fileError}
          onDownloadTemplate={() => downloadStudentSampleExcel('mau-nhap-sinh-vien.xlsx')}
          onFileLoaded={handleExcelFile}
          onClearError={() => setFileError(null)}
          onError={(msg) => { setExcelRows([]); setFileName(''); setFileError(msg) }}
        />
        {excelRows.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>#</TableHead><TableHead>MSSV / Tài khoản</TableHead><TableHead>Họ và tên</TableHead><TableHead>Email</TableHead></TableRow></TableHeader>
              <TableBody>
                {excelRows.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell className="font-mono text-sm">{r.username || '—'}</TableCell>
                    <TableCell>{r.fullName || '—'}</TableCell>
                    <TableCell>{r.email || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Button type="button" variant="primary" size="sm" disabled={importStudentsMutation.isPending || excelRows.length === 0} onClick={() => void handleImport()}>
          Import tài khoản từ Excel ({excelRows.length})
        </Button>
      </Card>
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Tài khoản hiện có ({students.length})</Heading>
        {isLoading ? <Text size="sm" tone="muted">Đang tải danh sách sinh viên...</Text> : (
          <ul className="m-0 list-none space-y-2 p-0">
            {students.map((stu) => (
              <li key={stu.id} className="rounded-lg border border-line-subtle px-3 py-2 text-sm">
                {stu.fullName} · {stu.username} · {stu.email}{stu.tempPassword && <> · mk tạm: <code>{stu.tempPassword}</code></>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
