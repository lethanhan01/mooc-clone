/**
 * @file TeacherStudentsImportPage.tsx
 * @route `/teacher/students/import`
 *
 * Vai trò nghiệp vụ:
 * - Quản lý đăng ký tài khoản sinh viên toàn hệ thống theo 2 phương thức:
 *   1. Thêm lẻ từng sinh viên thủ công (Tên đăng nhập, Họ tên, Email).
 *   2. Nhập hàng loạt từ file Excel `.xlsx` (hỗ trợ tải file mẫu `mau-nhap-sinh-vien.xlsx` và xem trước bảng dòng đọc được).
 * - Server C11 đặt mật khẩu mặc định cố định (`password123`) cho tài khoản mới và lưu vào SQLite.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useStudentsListQuery()` -> gọi `STUDENT_ADMIN_REQ` (`action: 'list'`) lấy danh sách tài khoản hiện có.
 * - `useImportStudentsMutation()` -> gọi `STUDENT_ADMIN_REQ` (`action: 'import'`) cho cả thêm 1 sinh viên và import nhiều sinh viên.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH; sau khi import thành công, mutation tự invalidate `queryKeys.students.all`.
 */
import { useState } from 'react'
import { Search } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { useImportStudentsMutation, useResetStudentPasswordMutation, useStudentsListQuery } from '@/api'
import { downloadStudentSampleExcel, parseStudentExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { StudentExcelRow } from '@/types'

/**
 * Trang đăng ký thêm mới và import hàng loạt tài khoản sinh viên từ file Excel `.xlsx`.
 *
 * @param Không nhận props (đọc danh sách sinh viên từ TanStack Query).
 * @returns Giao diện gồm 3 khối `<Card>`: (1) Form thêm thủ công, (2) Khối upload/xem trước/import Excel, (3) Danh sách tài khoản hiện có kèm mật khẩu tạm.
 *
 * Thuật toán:
 * 1. Tải danh sách tài khoản `students` để vừa hiển thị vừa kiểm tra trùng username/email phía client.
 * 2. Form thủ công gọi `importStudentsMutation` với mảng 1 phần tử `[{ username, fullName, email }]`.
 * 3. Khối Excel parse file qua `parseStudentExcelFile`, lưu bản xem trước vào `excelRows`, sau đó bấm xác nhận mới gửi lên Server.
 */
export default function TeacherStudentsImportPage() {
  const { data: students = [], isLoading } = useStudentsListQuery()
  const importStudentsMutation = useImportStudentsMutation()
  // Mutation đặt lại mật khẩu cố định `password123` và tự tải lại danh sách sinh viên.
  const resetPasswordMutation = useResetStudentPasswordMutation()
  // State điều khiển 3 ô nhập liệu và map thông báo lỗi của form thêm thủ công.
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<{ username?: string; fullName?: string; email?: string }>({})
  // State lưu danh sách dòng Excel đã parse thành công, tên file và lỗi đọc file (nếu có).
  const [excelRows, setExcelRows] = useState<StudentExcelRow[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyPendingReset, setOnlyPendingReset] = useState(false)

  const pendingResetCount = students.filter((s) => s.resetPending).length
  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredStudents = students.filter((stu) => {
    if (onlyPendingReset && !stu.resetPending) return false
    if (!normalizedQuery) return true
    return (
      stu.fullName.toLowerCase().includes(normalizedQuery) ||
      stu.username.toLowerCase().includes(normalizedQuery) ||
      stu.email.toLowerCase().includes(normalizedQuery)
    )
  })

  /**
   * Kiểm tra dữ liệu và thêm mới 1 tài khoản sinh viên thủ công thông qua API `import`.
   *
   * @param event Sự kiện submit của thẻ `<Form>`.
   * @returns Promise hoàn tất sau khi hiển thị toast và xóa trắng 3 ô input (nếu thành công).
   *
   * Thuật toán:
   * 1. Trim 3 trường `username`, `fullName`, `email`.
   * 2. Validate bắt buộc nhập, định dạng email chứa `'@'`, và kiểm tra trùng không phân biệt hoa/thường với mảng `students`.
   * 3. Gọi `importStudentsMutation` với mảng 1 phần tử; nếu `createdCount === 0` thì báo trùng trên máy chủ.
   */
  async function handleAddStudent(event: React.FormEvent) {
    event.preventDefault()
    const u = username.trim(), fn = fullName.trim(), em = email.trim()
    const next: { username?: string; fullName?: string; email?: string } = {}
    // Kiểm tra tên đăng nhập không rỗng và chưa trùng tài khoản đã tải về.
    if (!u) next.username = 'Nhập tên đăng nhập'
    else if (students.some((s) => s.username.toLowerCase() === u.toLowerCase())) next.username = 'Tên đăng nhập đã tồn tại'
    if (!fn) next.fullName = 'Nhập họ và tên sinh viên'
    // Kiểm tra email không rỗng, có ký tự '@' và không trùng email hiện có.
    if (!em) next.email = 'Nhập địa chỉ email'
    else if (!em.includes('@')) next.email = 'Email chưa đúng định dạng'
    else if (students.some((s) => s.email.toLowerCase() === em.toLowerCase())) next.email = 'Email đã tồn tại trong danh sách'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    try {
      // Tái sử dụng endpoint batch import với mảng 1 phần tử để đồng nhất logic sinh mật khẩu tạm ở Server C11.
      const res = await importStudentsMutation.mutateAsync([{ username: u, fullName: fn, email: em }])
      if (res.createdCount === 0) return void toast.error('Tài khoản hoặc email đã tồn tại trên máy chủ')
      toast.success(`Đã thêm tài khoản ${fn}`)
      setUsername(''); setFullName(''); setEmail('')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể thêm sinh viên') }
  }

  /**
   * Đọc file Excel `.xlsx` người dùng tải lên và nạp dữ liệu xem trước vào bảng `excelRows`.
   *
   * @param file Đối tượng `File` nhận từ `ExcelFileUpload`.
   * @returns Promise cập nhật `excelRows`/`fileName`, hoặc throw `Error` khi không có dòng sinh viên hợp lệ nào.
   *
   * Thuật toán: Gọi `parseStudentExcelFile(file)`; nếu kết quả rỗng thì dọn state cũ và ném lỗi cho UI hiển thị.
   */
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

  /**
   * Gửi toàn bộ danh sách sinh viên trong `excelRows` lên Server C11 để tạo tài khoản hàng loạt.
   *
   * @param Không có (sử dụng state `excelRows`).
   * @returns Promise hoàn tất sau khi hiển thị thống kê `createdCount`/`skippedCount` và dọn bản xem trước.
   *
   * Thuật toán: Chặn gửi mảng rỗng; gọi `importStudentsMutation` và thông báo rõ số tài khoản tạo mới vs số dòng bị bỏ qua do trùng/lỗi.
   */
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
        <Text size="sm" tone="muted">Thêm từng sinh viên trực tiếp hoặc nhập hàng loạt bằng file Excel (.xlsx) — mật khẩu mặc định/reset cố định là <code>password123</code> (sinh viên tự vào hồ sơ đổi lại)</Text>
      </header>
      {/* Khối 1: Form thêm lẻ 1 sinh viên trực tiếp vào SQLite */}
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Thêm sinh viên thủ công</Heading>
        <Form onSubmit={(e) => void handleAddStudent(e)} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="stu-username" label="Tên đăng nhập" error={errors.username} required>
              <Input id="stu-username" placeholder="Nhập tên đăng nhập" autoCorrect="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => { setUsername(e.target.value); setErrors((p) => ({ ...p, username: undefined })) }} />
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
      {/* Khối 2: Tải file mẫu Excel (.xlsx), đọc xem trước dữ liệu và bấm Import hàng loạt */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <ExcelFileUpload
          id="stu-excel"
          label="Nhập nhanh hàng loạt bằng Excel (.xlsx)"
          hint="Chỉ nhận file Excel (.xlsx) gồm 3 cột: Tên đăng nhập, Họ và tên, Email (không chấp nhận CSV)."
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
              <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Tên đăng nhập</TableHead><TableHead>Họ và tên</TableHead><TableHead>Email</TableHead></TableRow></TableHeader>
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
      {/* Khối 3: Danh sách tài khoản sinh viên hiện có (kèm ô tra cứu tài khoản và lọc chờ reset MK) */}
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Heading level={2} className="text-sm font-bold">
            Tài khoản hiện có ({normalizedQuery || onlyPendingReset ? `${filteredStudents.length}/${students.length}` : students.length})
          </Heading>
          <div className="flex flex-wrap items-center gap-2">
            {(pendingResetCount > 0 || onlyPendingReset) && (
              <Button
                type="button"
                size="sm"
                variant={onlyPendingReset ? 'primary' : 'outline'}
                onClick={() => setOnlyPendingReset((v) => !v)}
              >
                Chờ reset MK ({pendingResetCount})
              </Button>
            )}
            <div className="w-full sm:w-72">
              <Input
                id="stu-search"
                aria-label="Tra tài khoản sinh viên"
                placeholder="Tra theo tên, tài khoản, email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                leftIcon={<Search size={14} />}
                className="h-9"
              />
            </div>
            {searchQuery && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setSearchQuery('')}>
                Xóa
              </Button>
            )}
          </div>
        </div>
        {isLoading ? (
          <Text size="sm" tone="muted">Đang tải danh sách sinh viên...</Text>
        ) : filteredStudents.length === 0 ? (
          <Text size="sm" tone="muted">Không tìm thấy tài khoản phù hợp.</Text>
        ) : (
          <ul className="m-0 list-none space-y-2 p-0">
            {filteredStudents.map((stu) => (
              <li key={stu.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-subtle px-3 py-2 text-sm">
                <span>
                  {stu.fullName} · {stu.username} · {stu.email}
                </span>
                {/* Hiển thị nhãn nhắc khi có yêu cầu quên mật khẩu đang mở và nút reset về password123. */}
                <div className="flex flex-wrap items-center gap-2">
                  {stu.resetPending && <Badge tone="warning" size="sm">Chờ reset MK</Badge>}
                  <Button
                    type="button"
                    variant={stu.resetPending ? 'primary' : 'outline'}
                    size="xs"
                    disabled={resetPasswordMutation.isPending}
                    onClick={() => {
                      resetPasswordMutation.mutate(stu.id, {
                        onSuccess: (res) => toast.success(`Đã reset MK cho ${stu.username}: ${res.tempPassword}`),
                        onError: (err) => toast.error(err instanceof Error ? err.message : 'Không thể reset mật khẩu'),
                      })
                    }}
                  >
                    Reset MK
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
