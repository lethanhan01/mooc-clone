/**
 * @file ReportsPage.tsx
 * @route `/student/reports` và `/teacher/reports`
 * @description Trang quản lý báo cáo sự cố sinh viên (ẩn hoàn toàn yêu cầu quên mật khẩu).
 *
 * - Sinh viên: chỉ gửi báo cáo lỗi hệ thống (`category: 'SYSTEM'`), không xem danh sách báo cáo.
 *   (Báo cáo lỗi phòng thi / câu hỏi được gửi trực tiếp qua `ReportIssueModal` tại trang Xem lại / Kết quả.)
 * - Giáo viên: lọc theo 3 trạng thái (`Chờ xử lý` / `Đã xử lý` / `Từ chối`) và loại (`SYSTEM` / `EXAM` / `QUESTION`),
 *   nhảy nhanh tới phòng thi hoặc câu hỏi liên quan, và cập nhật trạng thái kèm ghi chú phản hồi.
 */
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { Heading, Text } from '@/components/ui/Typography'
import { useCreateReportMutation, useReportsQuery, useUpdateReportMutation } from '@/api'
import { useAuthStore } from '@/store'
import { REPORT_LIMITS, type ReportCategory, type ReportStatus, type StudentReportDto } from '@/types'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'

type CategoryFilter = 'ALL' | ReportCategory

const CATEGORY_LABEL: Record<ReportCategory, string> = {
  SYSTEM: 'Hệ thống',
  EXAM: 'Phòng thi',
  QUESTION: 'Câu hỏi',
}

const STATUS_LABEL: Record<ReportStatus, string> = {
  OPEN: 'Chờ xử lý',
  RESOLVED: 'Đã xử lý',
  REJECTED: 'Từ chối',
}

const STATUS_TONE: Record<ReportStatus, 'warning' | 'accent' | 'danger'> = {
  OPEN: 'warning',
  RESOLVED: 'accent',
  REJECTED: 'danger',
}

export default function ReportsPage() {
  const isTeacher = useAuthStore((s) => s.user?.roles?.includes('teacher') ?? false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [activeStatus, setActiveStatus] = useState<ReportStatus>('OPEN')
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL')

  const [editingId, setEditingId] = useState<number | null>(null)
  const [draftStatus, setDraftStatus] = useState<ReportStatus>('RESOLVED')
  const [draftNote, setDraftNote] = useState('')

  const { data: reports = [], isLoading, isError, refetch } = useReportsQuery({ enabled: isTeacher })
  const createMut = useCreateReportMutation()
  const updateMut = useUpdateReportMutation()

  const counts = {
    OPEN: reports.filter((r) => r.status === 'OPEN').length,
    RESOLVED: reports.filter((r) => r.status === 'RESOLVED').length,
    REJECTED: reports.filter((r) => r.status === 'REJECTED').length,
  }

  const visibleReports = reports.filter(
    (r) => r.status === activeStatus && (categoryFilter === 'ALL' || r.category === categoryFilter),
  )

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const cleanTitle = title.trim()
    const cleanContent = content.trim()
    if (!cleanTitle || !cleanContent) {
      return void toast.error('Vui lòng nhập đủ tên lỗi và miêu tả lỗi')
    }
    try {
      await createMut.mutateAsync({ category: 'SYSTEM', title: cleanTitle, content: cleanContent })
      toast.success('Đã gửi báo cáo sự cố hệ thống')
      setTitle('')
      setContent('')
      setActiveStatus('OPEN')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gửi báo cáo')
    }
  }

  function startEdit(r: StudentReportDto) {
    setEditingId(r.id)
    setDraftStatus(r.status === 'OPEN' ? 'RESOLVED' : r.status)
    setDraftNote(r.teacherNote ?? '')
  }

  async function handleSaveUpdate(e: FormEvent, reportId: number) {
    e.preventDefault()
    const cleanNote = draftNote.trim()
    if (draftStatus === 'REJECTED' && !cleanNote) {
      return void toast.error('Vui lòng nhập lý do từ chối')
    }
    try {
      await updateMut.mutateAsync({ reportId, status: draftStatus, teacherNote: cleanNote })
      toast.success(`Đã chuyển sang trạng thái ${STATUS_LABEL[draftStatus]}`)
      setEditingId(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật báo cáo')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-2">
        <Heading level={1} className="text-lg font-bold">
          {isTeacher ? 'Danh sách báo cáo sự cố' : 'Báo cáo sự cố'}
        </Heading>
        {isTeacher && (
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>Làm mới</Button>
        )}
      </header>

      {/* Khối gửi báo cáo lỗi hệ thống: chỉ hiển thị với Sinh viên. */}
      {!isTeacher && (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <div className="mb-3 space-y-0.5">
            <Heading level={2} className="text-sm font-bold">Báo cáo lỗi hệ thống</Heading>
            <Text size="xs" tone="muted">
              Để báo cáo lỗi phòng thi hoặc câu hỏi cụ thể, hãy bấm nút báo cáo trực tiếp tại trang Kết quả hoặc Xem lại bài.
            </Text>
          </div>
          <Form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <FormField id="rep-title" label={`Tên lỗi (${title.trim().length}/${REPORT_LIMITS.title})`} required>
              <Input
                id="rep-title"
                value={title}
                maxLength={REPORT_LIMITS.title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Không tải được danh sách phòng thi"
              />
            </FormField>
            <FormField id="rep-content" label={`Miêu tả lỗi (${content.trim().length}/${REPORT_LIMITS.content})`} required>
              <Textarea
                id="rep-content"
                rows={3}
                value={content}
                maxLength={REPORT_LIMITS.content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Miêu tả ngắn gọn lỗi hệ thống gặp phải..."
              />
            </FormField>
            <SubmitButton variant="primary" size="sm" loading={createMut.isPending}>Gửi báo cáo</SubmitButton>
          </Form>
        </Card>
      )}

      {/* Chỉ giáo viên mới xem bộ lọc và danh sách báo cáo sự cố. */}
      {isTeacher && (
        <>
          {/* 3 tab trạng thái xử lý */}
          <div role="tablist" aria-label="Lọc báo cáo sự cố theo trạng thái" className="flex flex-wrap gap-2 border-b border-line-subtle pb-3">
            {(['OPEN', 'RESOLVED', 'REJECTED'] as const).map((st) => (
              <Button
                key={st}
                type="button"
                role="tab"
                aria-selected={activeStatus === st}
                size="sm"
                variant={activeStatus === st ? 'primary' : 'outline'}
                onClick={() => setActiveStatus(st)}
              >
                {STATUS_LABEL[st]} ({counts[st]})
              </Button>
            ))}
          </div>

          {/* Bộ lọc theo phân loại báo cáo */}
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'SYSTEM', 'EXAM', 'QUESTION'] as const).map((cat) => (
              <Button
                key={cat}
                type="button"
                size="xs"
                variant={categoryFilter === cat ? 'secondary' : 'ghost'}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat === 'ALL' ? 'Tất cả' : CATEGORY_LABEL[cat]}
              </Button>
            ))}
          </div>

          {/* Danh sách báo cáo */}
          <section className="space-y-2.5">
            {isLoading ? (
              <Card className="p-6 text-center shadow-none"><Text size="sm" tone="muted">Đang tải...</Text></Card>
            ) : isError ? (
              <Card className="p-6 text-center shadow-none"><Text size="sm" tone="danger">Không thể tải danh sách báo cáo.</Text></Card>
            ) : visibleReports.length === 0 ? (
              <Card className="p-6 text-center shadow-none">
                <Text size="sm" tone="muted">Không có sự cố phù hợp.</Text>
              </Card>
            ) : (
              visibleReports.map((r) => (
                <Card key={r.id} as="article" className="space-y-2 border border-line-subtle bg-surface-card p-4 shadow-none">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>#{r.id} · {r.title}</strong>
                      <Badge tone="neutral" size="sm">{CATEGORY_LABEL[r.category]}</Badge>
                      <Badge tone={STATUS_TONE[r.status]} size="sm">{STATUS_LABEL[r.status]}</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-fg-muted">{r.displayName} ({r.username}) · {formatDateTime(r.createdAt)}</span>
                      {editingId !== r.id ? (
                        <Button type="button" size="xs" variant="outline" onClick={() => startEdit(r)}>
                          {r.status === 'OPEN' ? 'Xử lý' : 'Cập nhật'}
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {/* Ngữ cảnh phòng thi / câu hỏi kèm link nhảy nhanh cho giáo viên */}
                  {(r.roomId != null || r.questionId != null) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                      {r.roomId != null && (
                        <Link
                          to={`/teacher/rooms/${r.roomId}/monitor`}
                          className="font-medium text-action-primary underline-offset-2 hover:underline"
                        >
                          Phòng #{r.roomId}{r.roomName ? ` · ${r.roomName}` : ''}
                        </Link>
                      )}
                      {r.questionId != null && (
                        r.bankId != null ? (
                          <Link
                            to={`/teacher/question-banks/${r.bankId}/questions/${r.questionId}`}
                            className="font-medium text-action-primary underline-offset-2 hover:underline"
                          >
                            Câu #{r.questionId}
                          </Link>
                        ) : (
                          <span>Câu #{r.questionId}</span>
                        )
                      )}
                    </div>
                  )}

                  <p className="m-0 whitespace-pre-wrap text-sm text-fg-secondary">{r.content}</p>

                  {/* Phản hồi của giáo viên (nếu có) */}
                  {r.teacherNote ? (
                    <div className="rounded-lg border border-line-subtle bg-surface-sunken px-3 py-2 text-xs text-fg-secondary">
                      <span className="font-semibold text-fg-primary">Phản hồi giáo viên: </span>
                      <span className="whitespace-pre-wrap">{r.teacherNote}</span>
                      {r.resolvedAt ? (
                        <span className="ml-2 text-fg-muted">({formatDateTime(r.resolvedAt)})</span>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Khung cập nhật trạng thái + ghi chú inline của giáo viên */}
                  {editingId === r.id ? (
                    <Form onSubmit={(e) => void handleSaveUpdate(e, r.id)} className="space-y-2.5 border-t border-line-subtle pt-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chọn trạng thái xử lý">
                          <span className="text-xs font-medium text-fg-muted">Trạng thái:</span>
                          {(['OPEN', 'RESOLVED', 'REJECTED'] as const).map((st) => (
                            <Button
                              key={st}
                              type="button"
                              size="xs"
                              aria-pressed={draftStatus === st}
                              variant={draftStatus === st ? 'primary' : 'outline'}
                              onClick={() => setDraftStatus(st)}
                            >
                              {STATUS_LABEL[st]}
                            </Button>
                          ))}
                        </div>
                        <FormField
                          id={`rep-note-${r.id}`}
                          label={`Ghi chú phản hồi (${draftNote.trim().length}/${REPORT_LIMITS.teacherNote})`}
                          required={draftStatus === 'REJECTED'}
                        >
                          <Textarea
                            id={`rep-note-${r.id}`}
                            rows={2}
                            value={draftNote}
                            maxLength={REPORT_LIMITS.teacherNote}
                            onChange={(e) => setDraftNote(e.target.value)}
                            placeholder={draftStatus === 'REJECTED' ? 'Bắt buộc nhập lý do từ chối...' : 'Ghi chú kết quả xử lý (tùy chọn)...'}
                          />
                        </FormField>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="xs" variant="outline" onClick={() => setEditingId(null)} disabled={updateMut.isPending}>
                          Hủy
                        </Button>
                        <SubmitButton size="xs" variant="primary" loading={updateMut.isPending}>
                          Lưu
                        </SubmitButton>
                      </div>
                    </Form>
                  ) : null}
                </Card>
              ))
            )}
          </section>
        </>
      )}
    </div>
  )
}
