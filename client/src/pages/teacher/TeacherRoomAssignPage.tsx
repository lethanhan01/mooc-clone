/**
 * @file TeacherRoomAssignPage.tsx
 * @route `/teacher/rooms/:roomId/assign`
 *
 * Vai trò nghiệp vụ:
 * - Phân công thí sinh vào một phòng thi cụ thể (`room.id`) theo 2 cách:
 *   1. Chọn thủ công bằng checkbox từ danh sách sinh viên đã tồn tại trong SQLite (có tìm kiếm theo tên/tên đăng nhập và xóa tài khoản).
 *   2. Nhập nhanh hàng loạt bằng file Excel (`.xlsx`) riêng cho phòng (tài khoản chưa có sẽ được Server C11 tạo mới kèm mật khẩu tạm).
 * - Hỗ trợ tải file Excel mẫu (`mau-phan-cong-sinh-vien.xlsx`) để đảm bảo đúng cấu trúc 3 cột.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomDetailQuery(roomId, { polling: false })` -> lấy thông tin phòng và `assignedStudentIds` (tắt polling vì trang cấu hình tĩnh).
 * - `useStudentsListQuery()` -> lấy toàn bộ tài khoản sinh viên từ `STUDENT_ADMIN_REQ` (`action: 'list'`).
 * - `useAssignRoomStudentsMutation()` -> `ROOM_ADMIN_REQ` (`action: 'assign'`) ghi đè danh sách SV được gán.
 * - `useImportAssignRoomMutation()` -> `ROOM_ADMIN_REQ` (`action: 'import-assign'`) vừa tạo tài khoản mới (nếu thiếu) vừa gán vào phòng.
 * - `useDeleteStudentMutation()` -> `STUDENT_ADMIN_REQ` (`action: 'delete'`) xóa tài khoản sinh viên khỏi SQLite.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký lắng nghe PUSH broadcast; dữ liệu đồng bộ lại qua invalidate query keys (`rooms.all`, `students.all`).
 */
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { SearchFilterBar } from '@/components/shared/SearchFilterBar'
import { useAssignRoomStudentsMutation, useDeleteStudentMutation, useImportAssignRoomMutation, useRoomDetailQuery, useStudentsListQuery } from '@/api'
import { downloadRoomAssignSampleExcel, parseStudentExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { StudentExcelRow } from '@/types'

/**
 * Trang phân công sinh viên vào phòng thi (thủ công hoặc import Excel `.xlsx`).
 *
 * @param Không nhận props (đọc `roomId` từ URL params thông qua `useParams()`).
 * @returns Giao diện gồm 2 thẻ chức năng (chọn từ danh sách hệ thống, nạp nhanh từ Excel) và hộp thoại xác nhận xóa sinh viên.
 *
 * Thuật toán:
 * 1. Tải chi tiết phòng (`assignedStudentIds`) và danh sách toàn bộ sinh viên.
 * 2. Dùng cờ `syncedRoomId` trong `useEffect` để chỉ đồng bộ `selected` đúng 1 lần khi mở phòng mới,
 *    tránh ghi đè lựa chọn chưa lưu của giáo viên khi query refetch.
 * 3. Lọc danh sách sinh viên theo `appliedQuery` (chỉ áp dụng khi người dùng bấm Tìm/Enter trên `SearchFilterBar`).
 * 4. Hỗ trợ đọc file `.xlsx` thành `StudentExcelRow[]`, xem trước số lượng, rồi gọi API `import-assign` và gộp ID (`Set`) không trùng.
 */
export default function TeacherRoomAssignPage() {
  // Đọc mã phòng từ đường dẫn `/teacher/rooms/:roomId/assign`.
  const { roomId = '' } = useParams()
  const navigate = useNavigate()
  // Tắt polling ở màn hình phân công để không ảnh hưởng thao tác tick chọn checkbox.
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: students = [] } = useStudentsListQuery()
  const assignMutation = useAssignRoomStudentsMutation()
  const importAssignMutation = useImportAssignRoomMutation()
  const deleteStudentMutation = useDeleteStudentMutation()
  // Mảng ID sinh viên đang được tick chọn để gán vào phòng thi.
  const [selected, setSelected] = useState<number[]>([])
  // Đánh dấu roomId đã đồng bộ checkbox lần đầu nhằm tránh bị refetch ghi đè state đang chỉnh.
  const [syncedRoomId, setSyncedRoomId] = useState<number | null>(null)
  // Dữ liệu các dòng sinh viên đã parse thành công từ file Excel (.xlsx).
  const [excelRows, setExcelRows] = useState<StudentExcelRow[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)
  // `keyword` là chuỗi đang gõ trong ô tìm kiếm; `appliedQuery` là từ khóa thực sự dùng để lọc sau khi bấm áp dụng.
  const [keyword, setKeyword] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  // Lưu ID sinh viên chờ xác nhận xóa trong ConfirmDialog.
  const [deleteId, setDeleteId] = useState<number | null>(null)

  // Khởi tạo danh sách checkbox đã phân công khi dữ liệu phòng tải xong hoặc khi chuyển sang phòng khác.
  useEffect(() => {
    if (room && room.id !== syncedRoomId) {
      // Đổ danh sách sinh viên đã gán từ server vào state local và khóa syncedRoomId.
      setSelected(room.assignedStudentIds ?? [])
      setSyncedRoomId(room.id)
    }
  }, [room, syncedRoomId])

  if (isRoomLoading) return <PageStateCard message="Đang tải thông tin phòng thi..." backTo="/teacher/rooms" backLabel="Về phòng thi" />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi." backTo="/teacher/rooms" backLabel="Về phòng thi" />

  // Lọc không phân biệt chữ hoa/thường theo Họ tên hoặc tên đăng nhập (username).
  const query = appliedQuery.trim().toLowerCase()
  const visibleStudents = students.filter((s) => !query || s.fullName.toLowerCase().includes(query) || s.username.toLowerCase().includes(query))
  const studentToDelete = students.find((s) => s.id === deleteId) ?? null

  /**
   * Lưu danh sách sinh viên được tick chọn thủ công vào phòng thi trên Server C11.
   *
   * @param Không có (sử dụng `room.id` và state `selected`).
   * @returns Promise hoàn tất sau khi gọi API `assign`, hiện toast và quay về `/teacher/rooms`.
   *
   * Thuật toán: Gửi toàn bộ mảng `selected` để backend cập nhật bảng liên kết phòng–thí sinh.
   */
  async function handleSaveAssign() {
    if (!room) return
    try {
      const res = await assignMutation.mutateAsync({ roomId: room.id, studentIds: selected })
      // Đồng bộ lại state bằng mảng ID chuẩn xác do server trả về rồi chuyển hướng về danh sách phòng.
      setSelected(res.assignedStudentIds)
      toast.success(`Đã lưu ${res.assignedCount} sinh viên vào phòng #${room.id}`)
      navigate('/teacher/rooms')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể phân sinh viên') }
  }

  /**
   * Đọc và kiểm tra file Excel (`.xlsx`) chứa danh sách thí sinh trước khi bấm nạp.
   *
   * @param file Đối tượng `File` người dùng chọn qua `ExcelFileUpload`.
   * @returns Promise lưu `excelRows` và `fileName`, hoặc ném `Error` nếu file không có dòng hợp lệ.
   *
   * Thuật toán: Ủy quyền parse workbook `.xlsx` cho `parseStudentExcelFile`; nếu mảng rỗng thì xóa state cũ và throw lỗi để `ExcelFileUpload` hiển thị.
   */
  async function handleExcelFile(file: File) {
    const rows = await parseStudentExcelFile(file)
    // Không chấp nhận file trống hoặc toàn dòng thiếu trường bắt buộc.
    if (rows.length === 0) {
      setExcelRows([])
      setFileName('')
      throw new Error('File Excel không có dòng sinh viên hợp lệ nào')
    }
    setExcelRows(rows)
    setFileName(file.name)
    toast.success(`Đã đọc ${rows.length} thí sinh từ ${file.name}`)
  }

  /**
   * Gửi danh sách sinh viên đọc từ Excel lên Server để tạo mới (nếu chưa có) và gán thẳng vào phòng.
   *
   * @param Không có (đọc từ `room.id` và `excelRows`).
   * @returns Promise hoàn tất sau khi gọi API `import-assign`, hợp nhất ID mới vào `selected` và quay về danh sách phòng.
   *
   * Thuật toán: Dùng `new Set([...prev, ...res.assignedStudentIds])` để loại bỏ ID trùng khi cập nhật state local.
   */
  async function handleImportExcel() {
    if (!room) return
    // Chặn gửi payload rỗng khi người dùng chưa chọn file hợp lệ.
    if (excelRows.length === 0) return void toast.error('Vui lòng chọn file Excel (.xlsx) hợp lệ')
    try {
      const res = await importAssignMutation.mutateAsync({ roomId: room.id, students: excelRows })
      // Gộp các ID mới được gắn vào tập ID đã chọn hiện tại (khử trùng lặp bằng Set).
      setSelected((prev) => Array.from(new Set([...prev, ...res.assignedStudentIds])))
      setExcelRows([])
      setFileName('')
      toast.success(`Đã gắn ${res.assignedCount} SV (${res.createdCount} tài khoản mới)`)
      navigate('/teacher/rooms')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể nhập Excel sinh viên') }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Heading level={1} className="text-lg font-bold">Phân sinh viên vào phòng · #{room.id}</Heading>
          <Text size="sm" tone="muted">{room.name} · {room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'} · chọn từ danh sách đã import hoặc nhập file Excel (.xlsx) cho phòng này</Text>
        </div>
        <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
          Quay lại
        </ButtonLink>
      </header>
      {/* Khối 1: Chọn thủ công từng sinh viên từ danh sách hiện có trong CSDL SQLite */}
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Danh sách đã có trong hệ thống ({students.length})</Heading>
        <SearchFilterBar id="assignee-search" ariaLabel="Tìm sinh viên theo tên hoặc tên đăng nhập" placeholder="Tên hoặc tên đăng nhập" value={keyword} appliedQuery={appliedQuery} onChange={setKeyword} onApply={() => setAppliedQuery(keyword)} onClear={() => { setKeyword(''); setAppliedQuery('') }} />
        <ul className="m-0 list-none space-y-2 p-0">
          {visibleStudents.map((stu) => {
            const checked = selected.includes(stu.id)
            return (
              <li key={stu.id}>
                <div className="flex min-h-11 items-center gap-3 rounded-lg border border-line-subtle px-3 py-2">
                  <label className="flex min-h-11 flex-1 items-center gap-3">
                    <input type="checkbox" checked={checked} onChange={() => setSelected((p) => (checked ? p.filter((id) => id !== stu.id) : [...p, stu.id]))} />
                    <span className="text-sm">{stu.fullName} · {stu.username} · {stu.email}</span>
                  </label>
                  <Button type="button" variant="danger" size="sm" className="min-h-11" onClick={() => setDeleteId(stu.id)}>Xóa</Button>
                </div>
              </li>
            )
          })}
        </ul>
        {visibleStudents.length === 0 && <Text size="sm" tone="muted">Không có sinh viên khớp tên hoặc tên đăng nhập.</Text>}
        <footer className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="primary" size="sm" disabled={assignMutation.isPending} onClick={() => void handleSaveAssign()}>Lưu danh sách đã chọn</Button>
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm">Về phòng thi</ButtonLink>
          {String(room.mode || '').toUpperCase() !== 'PRACTICE' ? (
            <ButtonLink to={`/teacher/rooms/${room.id}/monitor?tab=logs`} variant="ghost" size="sm">Xem log phòng</ButtonLink>
          ) : null}
        </footer>
      </Card>
      {/* Khối 2: Tải file mẫu Excel và import nhanh sinh viên trực tiếp vào phòng này */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="text-sm font-bold">Nhập nhanh sinh viên bằng Excel (.xlsx) riêng cho phòng</Heading>
        <ExcelFileUpload
          id="room-assignee-excel"
          label="Chọn file Excel (.xlsx)"
          hint="Cột: Tên đăng nhập, Họ và tên, Email (không chấp nhận CSV). Tài khoản đã có sẽ gắn vào phòng; chưa có sẽ tạo mới."
          selectedFileName={fileName}
          fileError={fileError}
          onDownloadTemplate={() => downloadRoomAssignSampleExcel()}
          onFileLoaded={handleExcelFile}
          onClearError={() => setFileError(null)}
          onError={(msg) => { setExcelRows([]); setFileName(''); setFileError(msg) }}
        />
        {excelRows.length > 0 && (
          <Text size="xs" tone="muted">
            Sẵn sàng gắn {excelRows.length} thí sinh: {excelRows.slice(0, 3).map((r) => r.username).join(', ')}{excelRows.length > 3 ? ` và ${excelRows.length - 3} SV khác` : ''}
          </Text>
        )}
        <Button type="button" variant="primary" size="sm" disabled={importAssignMutation.isPending || excelRows.length === 0} onClick={() => void handleImportExcel()}>
          Gắn từ Excel vào phòng ({excelRows.length})
        </Button>
      </Card>
      {/* Hộp thoại xác nhận xóa vĩnh viễn tài khoản sinh viên khỏi hệ thống SQLite */}
      <ConfirmDialog open={Boolean(studentToDelete)} onClose={() => setDeleteId(null)} title="Xóa sinh viên?"
        description={studentToDelete ? `${studentToDelete.fullName} (${studentToDelete.username}) sẽ bị xóa khỏi hệ thống SQLite.` : ''}
        confirmLabel="Xóa sinh viên" cancelLabel="Hủy" variant="danger"
        onConfirm={async () => {
          if (!studentToDelete) return
          try { await deleteStudentMutation.mutateAsync(studentToDelete.id); setSelected((p) => p.filter((id) => id !== studentToDelete.id)); setDeleteId(null); toast.success('Đã xóa sinh viên') }
          catch { toast.error('Không thể xóa sinh viên') }
        }}
      />
    </div>
  )
}
