import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { SearchFilterBar } from '@/components/shared/SearchFilterBar'
import { useAssignRoomStudentsMutation, useDeleteStudentMutation, useImportAssignRoomMutation, useRoomDetailQuery, useStudentsListQuery } from '@/api'
import { downloadStudentSampleExcel, parseStudentExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { StudentExcelRow } from '@/types'

export default function TeacherRoomAssignPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: students = [] } = useStudentsListQuery()
  const assignMutation = useAssignRoomStudentsMutation()
  const importAssignMutation = useImportAssignRoomMutation()
  const deleteStudentMutation = useDeleteStudentMutation()
  const [selected, setSelected] = useState<number[]>([])
  const [syncedRoomId, setSyncedRoomId] = useState<number | null>(null)
  const [excelRows, setExcelRows] = useState<StudentExcelRow[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)
  const [keyword, setKeyword] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [deleteId, setDeleteId] = useState<number | null>(null)

  useEffect(() => {
    if (room && room.id !== syncedRoomId) {
      setSelected(room.assignedStudentIds ?? [])
      setSyncedRoomId(room.id)
    }
  }, [room, syncedRoomId])

  if (isRoomLoading) return <PageStateCard message="Đang tải thông tin phòng thi..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi." backTo="/teacher/rooms" backLabel="Về phòng thi" />

  const query = appliedQuery.trim().toLowerCase()
  const visibleStudents = students.filter((s) => !query || s.fullName.toLowerCase().includes(query) || s.username.toLowerCase().includes(query))
  const studentToDelete = students.find((s) => s.id === deleteId) ?? null

  async function handleSaveAssign() {
    if (!room) return
    try {
      const res = await assignMutation.mutateAsync({ roomId: room.id, studentIds: selected })
      setSelected(res.assignedStudentIds)
      toast.success(`Đã lưu ${res.assignedCount} sinh viên vào phòng #${room.id}`)
      navigate('/teacher/rooms')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể phân sinh viên') }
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
    toast.success(`Đã đọc ${rows.length} thí sinh từ ${file.name}`)
  }

  async function handleImportExcel() {
    if (!room) return
    if (excelRows.length === 0) return void toast.error('Vui lòng chọn file Excel (.xlsx) hợp lệ')
    try {
      const res = await importAssignMutation.mutateAsync({ roomId: room.id, students: excelRows })
      setSelected((prev) => Array.from(new Set([...prev, ...res.assignedStudentIds])))
      setExcelRows([])
      setFileName('')
      toast.success(`Đã gắn ${res.assignedCount} SV (${res.createdCount} tài khoản mới)`)
      navigate('/teacher/rooms')
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Không thể nhập Excel sinh viên') }
  }

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">Phân sinh viên vào phòng · #{room.id}</Heading>
        <Text size="sm" tone="muted">{room.name} · {room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'} · chọn từ danh sách đã import hoặc nhập file Excel (.xlsx) cho phòng này</Text>
      </header>
      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="mb-3 text-sm font-bold">Danh sách đã có trong hệ thống ({students.length})</Heading>
        <SearchFilterBar id="assignee-search" ariaLabel="Tìm sinh viên theo tên hoặc MSSV" placeholder="Tên hoặc MSSV" value={keyword} appliedQuery={appliedQuery} onChange={setKeyword} onApply={() => setAppliedQuery(keyword)} onClear={() => { setKeyword(''); setAppliedQuery('') }} />
        <ul className="m-0 list-none space-y-2 p-0">
          {visibleStudents.map((stu) => {
            const checked = selected.includes(stu.id)
            return (
              <li key={stu.id}>
                <div className="flex min-h-11 items-center gap-3 rounded-lg border border-line-subtle px-3 py-2">
                  <label className="flex min-h-11 flex-1 items-center gap-3">
                    <input type="checkbox" checked={checked} onChange={() => setSelected((p) => (checked ? p.filter((id) => id !== stu.id) : [...p, stu.id]))} />
                    <span className="text-sm">{stu.fullName} · MSSV {stu.username} · {stu.email}</span>
                  </label>
                  <Button type="button" variant="danger" size="sm" className="min-h-11" onClick={() => setDeleteId(stu.id)}>Xóa</Button>
                </div>
              </li>
            )
          })}
        </ul>
        {visibleStudents.length === 0 && <Text size="sm" tone="muted">Không có sinh viên khớp tên hoặc MSSV.</Text>}
        <footer className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="primary" size="sm" disabled={assignMutation.isPending} onClick={() => void handleSaveAssign()}>Lưu danh sách đã chọn</Button>
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm">Về phòng thi</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.id}/logs`} variant="ghost" size="sm">Xem log phòng</ButtonLink>
        </footer>
      </Card>
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <Heading level={2} className="text-sm font-bold">Nhập nhanh sinh viên bằng Excel (.xlsx) riêng cho phòng</Heading>
        <ExcelFileUpload
          id="room-assignee-excel"
          label="Chọn file Excel (.xlsx)"
          hint="Cột: MSSV / Tên đăng nhập, Họ và tên, Email (không chấp nhận CSV). Tài khoản đã có sẽ gắn vào phòng; chưa có sẽ tạo mới."
          selectedFileName={fileName}
          fileError={fileError}
          onDownloadTemplate={() => downloadStudentSampleExcel('mau-phan-cong-sinh-vien.xlsx')}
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
      <ConfirmDialog open={Boolean(studentToDelete)} onClose={() => setDeleteId(null)} title="Xóa sinh viên?"
        description={studentToDelete ? `${studentToDelete.fullName} (MSSV ${studentToDelete.username}) sẽ bị xóa khỏi hệ thống SQLite.` : ''}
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
