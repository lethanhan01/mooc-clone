/**
 * @file TeacherAcademicPage.tsx
 * @route `/teacher/academic`
 *
 * Vai trò nghiệp vụ:
 * - Trang quản trị danh mục học vụ theo mô hình dữ liệu schema v2:
 *   `Học kỳ (Semester)` 1 — N `Môn học (Subject)` 1 — 1 `Ngân hàng câu hỏi (QuestionBank)`.
 * - Giáo viên chọn một học kỳ để xem, thêm, sửa, xóa các môn học trong kỳ đó.
 * - Khi thêm mới một môn học, Server C11 tự động khởi tạo kèm duy nhất 1 ngân hàng câu hỏi (`bankId`)
 *   để dùng khi tạo phòng thi (`TeacherRoomCreatePage`) và soạn câu hỏi.
 *
 * API / TanStack Query / Mutation sử dụng (qua TCP `GATEWAY_OPCODES.BANK_LIST_REQ` / `BANK_MUTATE_REQ`):
 * - `useAcademicCatalogQuery()` -> lấy danh sách `{ semesters, subjects }`.
 * - `useCreateSemesterMutation()`, `useUpdateSemesterMutation()`, `useDeleteSemesterMutation()`.
 * - `useCreateSubjectMutation()`, `useUpdateSubjectMutation()`, `useDeleteSubjectMutation()`.
 * - Các mutation trên tự động invalidate `queryKeys.academic.all` và `queryKeys.banks.all` (khi xóa môn có cả `questions.all`).
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký lắng nghe broadcast PUSH trực tiếp; dữ liệu tự cập nhật qua cơ chế invalidate cache của TanStack Query.
 */
import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useAcademicCatalogQuery,
  useCreateSemesterMutation,
  useCreateSubjectMutation,
  useDeleteSemesterMutation,
  useDeleteSubjectMutation,
  useUpdateSemesterMutation,
  useUpdateSubjectMutation,
} from '@/api'
import { toast } from '@/utils/toast'
import type { SemesterDto, SubjectDto } from '@/types'

/**
 * Component trang quản lý Kỳ học và Môn học cho vai trò giáo viên (`teacher`).
 *
 * @param Không nhận props (đọc dữ liệu trực tiếp từ TanStack Query cache / Server C11).
 * @returns Giao diện gồm 2 khối chính: (1) danh sách & form kỳ học, (2) bảng & form môn học theo kỳ đang chọn,
 *          kèm 2 hộp thoại `ConfirmDialog` xác nhận xóa an toàn.
 *
 * Thuật toán:
 * 1. Tải toàn bộ catalog (`semesters`, `subjects`) bằng `useAcademicCatalogQuery()`.
 * 2. Duy trì `selectedSemesterId` hợp lệ qua `useEffect` (ưu tiên kỳ hiện tại `isCurrent`, nếu không có thì lấy phần tử đầu).
 * 3. Lọc danh sách môn thuộc kỳ đang chọn (`semesterSubjects`) ở phía client để phản hồi tức thì khi đổi thẻ kỳ học.
 * 4. Dùng state form inline (`showSemForm`/`showSubForm` + `editingSemester`/`editingSubject`) để tái sử dụng 1 form cho cả tạo mới và chỉnh sửa.
 * 5. Chặn xóa trực tiếp bằng `ConfirmDialog`, giao Server C11 kiểm tra ràng buộc khóa ngoại (kỳ không còn môn; môn chưa gắn phòng thi).
 */
export default function TeacherAcademicPage() {
  // Lấy toàn bộ danh mục học vụ từ Server C11 qua opcode BANK_LIST_REQ (type: 'semesters-subjects').
  const { data: catalog, isLoading } = useAcademicCatalogQuery()
  // Khởi tạo 6 mutation CRUD cho kỳ học và môn học (mỗi mutation tự invalidate cache liên quan khi thành công).
  const createSemesterMutation = useCreateSemesterMutation()
  const updateSemesterMutation = useUpdateSemesterMutation()
  const deleteSemesterMutation = useDeleteSemesterMutation()
  const createSubjectMutation = useCreateSubjectMutation()
  const updateSubjectMutation = useUpdateSubjectMutation()
  const deleteSubjectMutation = useDeleteSubjectMutation()

  // Chuẩn hóa về mảng rỗng khi dữ liệu chưa tải xong để tránh lỗi undefined ở render đầu.
  const semesters = catalog?.semesters ?? []
  const subjects = catalog?.subjects ?? []

  // Lưu ID kỳ học đang được giáo viên chọn để lọc bảng môn học bên dưới (0 nghĩa là chưa có kỳ nào).
  const [selectedSemesterId, setSelectedSemesterId] = useState<number>(0)

  // Trạng thái form tạo/sửa Kỳ học và mục tiêu đang chờ xác nhận xóa.
  const [showSemForm, setShowSemForm] = useState(false)
  // Khác null nghĩa là đang ở chế độ cập nhật kỳ học đó; null nghĩa là thêm kỳ học mới.
  const [editingSemester, setEditingSemester] = useState<SemesterDto | null>(null)
  const [semCode, setSemCode] = useState('')
  const [semIsCurrent, setSemIsCurrent] = useState(false)
  // Lưu kỳ học tạm để ConfirmDialog hiển thị thông tin và thực thi xóa khi người dùng bấm xác nhận.
  const [deleteSemTarget, setDeleteSemTarget] = useState<SemesterDto | null>(null)

  // Trạng thái form tạo/sửa Môn học và mục tiêu đang chờ xác nhận xóa.
  const [showSubForm, setShowSubForm] = useState(false)
  // Khác null nghĩa là đang chỉnh sửa môn học đó; null nghĩa là tạo môn học mới trong kỳ đang chọn.
  const [editingSubject, setEditingSubject] = useState<SubjectDto | null>(null)
  const [subCode, setSubCode] = useState('')
  const [subName, setSubName] = useState('')
  const [subDept, setSubDept] = useState('CNTT')
  const [subDesc, setSubDesc] = useState('')
  const [deleteSubTarget, setDeleteSubTarget] = useState<SubjectDto | null>(null)

  // Đồng bộ kỳ học đang chọn mỗi khi danh sách semesters thay đổi (tải lần đầu, thêm mới hoặc xóa kỳ đang chọn).
  useEffect(() => {
    // Trường hợp hệ thống chưa có kỳ học nào -> đưa về 0 để vô hiệu hóa nút "Thêm môn học".
    if (semesters.length === 0) {
      setSelectedSemesterId(0)
      return
    }
    // Kiểm tra xem kỳ đang chọn còn tồn tại sau khi refetch/xóa hay không.
    const stillExists = semesters.some((s) => s.id === selectedSemesterId)
    if (!stillExists) {
      // Nếu không còn hợp lệ, ưu tiên chọn kỳ được đánh dấu `isCurrent`; nếu không có thì rơi về kỳ đầu tiên.
      const current = semesters.find((s) => s.isCurrent) ?? semesters[0]
      setSelectedSemesterId(current.id)
    }
  }, [semesters, selectedSemesterId])

  // Suy diễn đối tượng kỳ học đang chọn và tập môn học trực thuộc kỳ đó (dẫn xuất trực tiếp, không nhân bản state).
  const activeSemester = semesters.find((s) => s.id === selectedSemesterId) ?? null
  const semesterSubjects = subjects.filter((s) => s.semesterId === selectedSemesterId)

  /**
   * Mở form thêm mới kỳ học và reset các trường nhập liệu về giá trị mặc định.
   *
   * @param Không có.
   * @returns Side-effect: cập nhật state `editingSemester`, `semCode`, `semIsCurrent`, `showSemForm`.
   *
   * Thuật toán:
   * - Đặt `editingSemester = null` để handler lưu hiểu là nhánh CREATE.
   * - Nếu danh sách chưa có kỳ nào (`semesters.length === 0`), tự tick `semIsCurrent = true` cho kỳ đầu tiên.
   */
  function openCreateSemester() {
    setEditingSemester(null)
    setSemCode('')
    setSemIsCurrent(semesters.length === 0)
    setShowSemForm(true)
  }

  /**
   * Mở form chỉnh sửa kỳ học và nạp sẵn dữ liệu hiện tại của kỳ vào ô nhập.
   *
   * @param sem Bản ghi kỳ học (`SemesterDto`) cần sửa.
   * @returns Side-effect: đồng bộ các state form kỳ học và bật `showSemForm = true`.
   *
   * Thuật toán: Gán `editingSemester = sem`, copy `code` và cờ `isCurrent` vào state điều khiển input.
   */
  function openEditSemester(sem: SemesterDto) {
    setEditingSemester(sem)
    setSemCode(sem.code)
    setSemIsCurrent(sem.isCurrent)
    setShowSemForm(true)
  }

  /**
   * Xử lý submit form tạo mới hoặc cập nhật kỳ học gửi lên Server C11.
   *
   * @param e Sự kiện submit của thẻ `<Form>`.
   * @returns Promise hoàn tất sau khi gọi mutation và đóng form (hiển thị toast kết quả).
   *
   * Thuật toán:
   * 1. Chặn reload trang bằng `e.preventDefault()`.
   * 2. Validate phía client: bắt buộc nhập mã kỳ (`semCode.trim()`).
   * 3. Chuẩn hóa mã kỳ về chữ hoa (`toUpperCase()`) để đồng nhất dữ liệu trong SQLite.
   * 4. Nếu có `editingSemester` -> gọi `updateSemesterMutation`; ngược lại -> gọi `createSemesterMutation`
   *    và tự động chuyển `selectedSemesterId` sang kỳ vừa tạo.
   * 5. Bắt lỗi từ server (ví dụ trùng mã kỳ) và thông báo qua `toast.error`.
   */
  async function handleSaveSemester(e: React.FormEvent) {
    e.preventDefault()
    // Bước 1: Kiểm tra không được để trống mã kỳ học (chỉ khoảng trắng cũng không hợp lệ).
    if (!semCode.trim()) {
      toast.error('Vui lòng nhập mã kỳ học')
      return
    }
    try {
      if (editingSemester) {
        // Nhánh CẬP NHẬT: gửi semesterId kèm mã kỳ viết hoa và cờ isCurrent.
        const updated = await updateSemesterMutation.mutateAsync({
          semesterId: editingSemester.id,
          code: semCode.trim().toUpperCase(),
          isCurrent: semIsCurrent,
        })
        toast.success(`Đã cập nhật Học kỳ ${updated.code}`)
      } else {
        // Nhánh TẠO MỚI: sau khi tạo thành công, chọn ngay kỳ mới để giáo viên thêm môn học tiếp theo.
        const created = await createSemesterMutation.mutateAsync({
          code: semCode.trim().toUpperCase(),
          isCurrent: semIsCurrent,
        })
        setSelectedSemesterId(created.id)
        toast.success(`Đã thêm Học kỳ ${created.code}`)
      }
      // Đóng form và xóa trạng thái chỉnh sửa để tránh nhầm lẫn ở lần mở sau.
      setShowSemForm(false)
      setEditingSemester(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu kỳ học')
    }
  }

  /**
   * Mở form thêm mới môn học vào kỳ đang chọn và reset giá trị mặc định.
   *
   * @param Không có.
   * @returns Side-effect: đặt `editingSubject = null`, khoa mặc định `'CNTT'`, xóa mô tả và bật `showSubForm = true`.
   *
   * Thuật toán: Xóa dữ liệu cũ của form môn học để tránh giữ sót thông tin của môn vừa sửa trước đó.
   */
  function openCreateSubject() {
    setEditingSubject(null)
    setSubCode('')
    setSubName('')
    setSubDept('CNTT')
    setSubDesc('')
    setShowSubForm(true)
  }

  /**
   * Mở form chỉnh sửa môn học với dữ liệu hiện tại của môn được chọn.
   *
   * @param sub Bản ghi môn học (`SubjectDto`) cần chỉnh sửa.
   * @returns Side-effect: nạp mã môn, tên môn, khoa/bộ môn vào form và mở `showSubForm`.
   *
   * Thuật toán: Sao chép thông tin sẵn có; trường `subDesc` chỉ dùng khi tạo mới ngân hàng 1-1 nên reset rỗng.
   */
  function openEditSubject(sub: SubjectDto) {
    setEditingSubject(sub)
    setSubCode(sub.code)
    setSubName(sub.name)
    setSubDept(sub.department || 'CNTT')
    setSubDesc('')
    setShowSubForm(true)
  }

  /**
   * Xử lý submit form tạo mới hoặc cập nhật môn học (khi tạo mới Server tự tạo ngân hàng câu hỏi 1-1).
   *
   * @param e Sự kiện submit của thẻ `<Form>`.
   * @returns Promise hoàn tất sau khi mutation thành công và đóng form.
   *
   * Thuật toán:
   * 1. Chặn hành vi submit mặc định của trình duyệt.
   * 2. Đảm bảo đã có `selectedSemesterId` hợp lệ (khóa ngoại bắt buộc của bảng `subjects`).
   * 3. Validate bắt buộc mã môn (`subCode`) và tên môn (`subName`).
   * 4. Chuẩn hóa mã môn thành chữ hoa; khoa/bộ môn mặc định `'CNTT'` nếu bỏ trống.
   * 5. Nhánh sửa gọi `updateSubjectMutation` (không gửi `semesterId` hay `description` ngân hàng);
   *    nhánh tạo gọi `createSubjectMutation` kèm `semesterId` và `description` cho ngân hàng mới.
   */
  async function handleSaveSubject(e: React.FormEvent) {
    e.preventDefault()
    // Bước 1: Kiểm tra kỳ học cha vì môn học phải thuộc đúng 1 kỳ học trong schema v2.
    if (!selectedSemesterId) {
      toast.error('Vui lòng tạo hoặc chọn một kỳ học trước')
      return
    }
    // Bước 2: Kiểm tra hai trường bắt buộc của môn học.
    if (!subCode.trim() || !subName.trim()) {
      toast.error('Vui lòng nhập đầy đủ mã môn và tên môn học')
      return
    }
    try {
      if (editingSubject) {
        // Nhánh CẬP NHẬT môn học hiện có (không đổi quan hệ 1-1 với ngân hàng câu hỏi đã tạo).
        const updated = await updateSubjectMutation.mutateAsync({
          subjectId: editingSubject.id,
          code: subCode.trim().toUpperCase(),
          name: subName.trim(),
          department: subDept.trim() || 'CNTT',
        })
        toast.success(`Đã cập nhật môn ${updated.code} — ${updated.name}`)
      } else {
        // Nhánh TẠO MỚI: backend C11 tạo đồng thời bản ghi `subjects` và `question_banks` tương ứng 1-1.
        const created = await createSubjectMutation.mutateAsync({
          code: subCode.trim().toUpperCase(),
          name: subName.trim(),
          department: subDept.trim() || 'CNTT',
          semesterId: selectedSemesterId,
          description: subDesc.trim(),
        })
        toast.success(`Đã thêm môn ${created.code} và tự động khởi tạo ngân hàng câu hỏi`)
      }
      // Reset và ẩn form sau khi lưu thành công.
      setShowSubForm(false)
      setEditingSubject(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu môn học')
    }
  }

  // Hiển thị trạng thái chờ khi chưa tải xong catalog học vụ từ Server.
  if (isLoading) return <PageStateCard message="Đang tải danh mục kỳ học và môn học..." />

  return (
    <div className="space-y-6">
      <header>
        <Heading level={1} className="text-lg font-bold">Kỳ học &amp; Môn học</Heading>
        <Text size="xs" tone="muted">
          Quản lý kỳ học và danh sách môn học trong từng kỳ — mỗi môn học tương ứng duy nhất 1 ngân hàng câu hỏi
        </Text>
      </header>

      {/* Khối 1: Quản lý Kỳ học */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading level={2} className="text-base font-bold">Danh sách kỳ học ({semesters.length})</Heading>
            <Text size="xs" tone="muted">Chọn một kỳ học để xem và quản lý toàn bộ môn học trong kỳ đó</Text>
          </div>
          <Button type="button" variant="primary" size="sm" leftIcon={<Plus size={14} />} onClick={openCreateSemester}>
            Thêm kỳ học
          </Button>
        </div>

        {showSemForm && (
          <Form onSubmit={(e) => void handleSaveSemester(e)} noValidate className="rounded-lg border border-line-subtle p-3">
            <Heading level={3} className="mb-2 text-sm font-semibold">
              {editingSemester ? `Chỉnh sửa Học kỳ ${editingSemester.code}` : 'Thêm kỳ học mới'}
            </Heading>
            <div className="max-w-sm">
              <FormField id="sem-code" label="Mã kỳ học" required>
                <Input id="sem-code" value={semCode} onChange={(e) => setSemCode(e.target.value)} placeholder="VD: 2025-2" />
              </FormField>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                id="sem-is-current"
                label="Đặt làm kỳ học hiện tại"
                checked={semIsCurrent}
                onCheckedChange={(checked) => setSemIsCurrent(Boolean(checked))}
              />
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => { setShowSemForm(false); setEditingSemester(null) }}>
                  Hủy
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={createSemesterMutation.isPending || updateSemesterMutation.isPending}>
                  {editingSemester ? 'Cập nhật kỳ học' : 'Lưu kỳ học'}
                </Button>
              </div>
            </div>
          </Form>
        )}

        {semesters.length === 0 ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Chưa có kỳ học nào. Hãy bấm “Thêm kỳ học” để bắt đầu.</Text>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {semesters.map((sem) => {
              // Đếm số lượng môn học đang thuộc kỳ này để hiển thị trên huy hiệu (badge).
              const count = subjects.filter((s) => s.semesterId === sem.id).length
              // Đánh dấu nổi bật thẻ kỳ học trùng với `selectedSemesterId`.
              const isSelected = sem.id === selectedSemesterId
              return (
                <div
                  key={sem.id}
                  className={`flex flex-col justify-between rounded-lg border p-3 transition-colors ${
                    isSelected ? 'border-action-accent bg-action-accent-soft/30' : 'border-line-subtle bg-surface-card'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedSemesterId(sem.id)}
                    className="mb-2 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-fg-primary">Học kỳ {sem.code}</span>
                      {sem.isCurrent && <Badge tone="success" size="sm">Hiện tại</Badge>}
                      <Badge tone="neutral" size="sm">{count} môn</Badge>
                    </div>
                  </button>
                  <div className="flex flex-wrap gap-1.5">
                    <Button type="button" variant="outline" size="sm" leftIcon={<Pencil size={12} />} onClick={() => openEditSemester(sem)}>
                      Sửa
                    </Button>
                    <Button type="button" variant="danger" size="sm" leftIcon={<Trash2 size={12} />} onClick={() => setDeleteSemTarget(sem)}>
                      Xóa
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Khối 2: Quản lý Môn học trong kỳ đang chọn */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading level={2} className="text-base font-bold">
              Môn học {activeSemester ? `— Học kỳ ${activeSemester.code}` : ''} ({semesterSubjects.length})
            </Heading>
            <Text size="xs" tone="muted">
              Thêm môn học mới sẽ tự động khởi tạo ngân hàng câu hỏi tương ứng (1-1)
            </Text>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Plus size={14} />}
            disabled={!activeSemester}
            onClick={openCreateSubject}
          >
            Thêm môn học
          </Button>
        </div>

        {showSubForm && activeSemester && (
          <Form onSubmit={(e) => void handleSaveSubject(e)} noValidate className="rounded-lg border border-line-subtle p-3">
            <Heading level={3} className="mb-2 text-sm font-semibold">
              {editingSubject ? `Chỉnh sửa môn ${editingSubject.code}` : `Thêm môn học vào kỳ ${activeSemester.code}`}
            </Heading>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField id="sub-code" label="Mã môn" required>
                <Input id="sub-code" value={subCode} onChange={(e) => setSubCode(e.target.value)} placeholder="VD: IT4062" />
              </FormField>
              <FormField id="sub-name" label="Tên môn học" required>
                <Input id="sub-name" value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="VD: Lập trình mạng" />
              </FormField>
              <FormField id="sub-dept" label="Khoa / Bộ môn">
                <Input id="sub-dept" value={subDept} onChange={(e) => setSubDept(e.target.value)} placeholder="CNTT" />
              </FormField>
            </div>
            {!editingSubject && (
              <div className="mt-3">
                <FormField id="sub-desc" label="Mô tả ngân hàng câu hỏi (tùy chọn)">
                  <Input id="sub-desc" value={subDesc} onChange={(e) => setSubDesc(e.target.value)} placeholder="Mô tả ngắn gọn cho ngân hàng môn học" />
                </FormField>
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => { setShowSubForm(false); setEditingSubject(null) }}>
                Hủy
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={createSubjectMutation.isPending || updateSubjectMutation.isPending}>
                {editingSubject ? 'Cập nhật môn học' : 'Lưu môn học'}
              </Button>
            </div>
          </Form>
        )}

        {!activeSemester ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Hãy tạo và chọn một kỳ học ở phía trên.</Text>
        ) : semesterSubjects.length === 0 ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Kỳ {activeSemester.code} chưa có môn học nào.</Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mã môn</TableHead>
                  <TableHead>Tên môn học</TableHead>
                  <TableHead>Khoa / Bộ môn</TableHead>
                  <TableHead>Ngân hàng câu hỏi</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {semesterSubjects.map((sub) => (
                  <TableRow key={sub.id}>
                    <TableCell className="font-medium">{sub.code}</TableCell>
                    <TableCell>{sub.name}</TableCell>
                    <TableCell>{sub.department}</TableCell>
                    <TableCell>
                      {sub.bankId ? (
                        <ButtonLink to={`/teacher/question-banks/${sub.bankId}`} variant="outline" size="sm">
                          Mở ngân hàng ({sub.questionCount ?? 0} câu)
                        </ButtonLink>
                      ) : (
                        <Badge tone="neutral" size="sm">Chưa có</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => openEditSubject(sub)}>
                          Sửa
                        </Button>
                        <Button type="button" variant="danger" size="sm" onClick={() => setDeleteSubTarget(sub)}>
                          Xóa
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      {/* Hộp thoại xác nhận xóa Kỳ học — backend sẽ từ chối nếu kỳ vẫn còn môn học trực thuộc */}
      <ConfirmDialog
        open={Boolean(deleteSemTarget)}
        onClose={() => setDeleteSemTarget(null)}
        title="Xóa kỳ học?"
        description={`Xác nhận xóa Học kỳ “${deleteSemTarget?.code ?? ''}”. Chỉ xóa được khi kỳ không còn môn học nào.`}
        confirmLabel="Xóa kỳ học"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteSemTarget) return
          try {
            await deleteSemesterMutation.mutateAsync(deleteSemTarget.id)
            setDeleteSemTarget(null)
            toast.success('Đã xóa kỳ học')
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Không thể xóa kỳ học')
          }
        }}
      />

      {/* Hộp thoại xác nhận xóa Môn học — đồng thời gỡ bỏ ngân hàng câu hỏi 1-1 nếu chưa gắn với phòng thi nào */}
      <ConfirmDialog
        open={Boolean(deleteSubTarget)}
        onClose={() => setDeleteSubTarget(null)}
        title="Xóa môn học và ngân hàng câu hỏi?"
        description={`Xóa môn “${deleteSubTarget?.code ?? ''} — ${deleteSubTarget?.name ?? ''}” sẽ đồng thời gỡ bỏ ngân hàng câu hỏi tương ứng (chỉ thực hiện được khi chưa gắn với phòng thi nào).`}
        confirmLabel="Xóa môn học"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteSubTarget) return
          try {
            await deleteSubjectMutation.mutateAsync(deleteSubTarget.id)
            setDeleteSubTarget(null)
            toast.success('Đã xóa môn học và ngân hàng câu hỏi')
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Không thể xóa môn học')
          }
        }}
      />
    </div>
  )
}
