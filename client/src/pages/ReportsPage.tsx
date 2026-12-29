/**
 * @file ReportsPage.tsx
 * @route `/student/reports` và `/teacher/reports`
 * @description Trang quản lý báo cáo sự cố sinh viên (và hiển thị chung các yêu cầu
 * quên mật khẩu `title = 'Quên mật khẩu'`).
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useReportsQuery()` -> `ROOM_ADMIN_REQ` (`0x36`, `action: 'list-reports'`).
 * - Mutation tạo báo cáo (SV): `useCreateReportMutation()` -> `action: 'create-report'`.
 * - Mutation đổi trạng thái (GV): `useToggleReportMutation()` -> `action: 'toggle-report'`.
 * - Hỗ trợ điền sẵn tên lỗi qua query string `?title=...` (từ trang xem lại/kết quả bài thi).
 */
import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { Heading, Text } from '@/components/ui/Typography'
import { useCreateReportMutation, useReportsQuery, useToggleReportMutation } from '@/api'
import { useAuthStore } from '@/store'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'

/**
 * Component trang Báo cáo sự cố dùng chung cho Sinh viên và Giáo viên.
 *
 * @returns Biểu mẫu gửi báo cáo (chỉ hiển thị với Sinh viên) và danh sách báo cáo
 * (Giáo viên có checkbox tích chọn Đã xử lý / Chưa xử lý; Sinh viên xem nhãn trạng thái).
 */
export default function ReportsPage() {
  const isTeacher = useAuthStore((s) => s.user?.roles?.includes('teacher') ?? false)
  // Đọc tiêu đề lỗi điền sẵn từ liên kết báo cáo nhanh (`?title=...`).
  const [searchParams] = useSearchParams()
  const titleParam = searchParams.get('title') ?? ''
  const [title, setTitle] = useState(titleParam)
  const [content, setContent] = useState('')
  const { data: reports = [], isLoading, isError, refetch } = useReportsQuery()
  const createMut = useCreateReportMutation()
  const toggleMut = useToggleReportMutation()

  // Đồng bộ lại ô tên lỗi khi người dùng chuyển sang URL `?title=...` khác lúc component đang mount.
  useEffect(() => {
    if (titleParam) setTitle(titleParam)
  }, [titleParam])

  /**
   * Kiểm tra dữ liệu và gửi báo cáo sự cố mới lên máy chủ C11.
   *
   * @param e Sự kiện submit của biểu mẫu `<Form>`.
   * @returns Promise hoàn tất sau khi hiện thông báo toast và xóa trắng form (nếu thành công).
   */
  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !content.trim()) return void toast.error('Vui lòng nhập tên lỗi và miêu tả lỗi')
    try {
      await createMut.mutateAsync({ title: title.trim(), content: content.trim() })
      toast.success('Đã gửi báo cáo sự cố')
      setTitle('')
      setContent('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gửi báo cáo')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-2">
        <Heading level={1} className="text-lg font-bold">
          {isTeacher ? 'Danh sách báo cáo sự cố' : 'Báo cáo sự cố'}
        </Heading>
        <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>Làm mới</Button>
      </header>

      {/* Khối gửi báo cáo mới: chỉ hiển thị đối với tài khoản Sinh viên. */}
      {!isTeacher && (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <Form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <FormField id="rep-title" label="Tên lỗi" required>
              <Input id="rep-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Lỗi câu 3 phòng #1" />
            </FormField>
            <FormField id="rep-content" label="Miêu tả lỗi" required>
              <Textarea id="rep-content" rows={3} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Miêu tả ngắn gọn lỗi gặp phải..." />
            </FormField>
            <SubmitButton variant="primary" size="sm" loading={createMut.isPending}>Gửi báo cáo</SubmitButton>
          </Form>
        </Card>
      )}

      {/* Danh sách báo cáo (GV: chưa xử lý xếp trước, tích checkbox để cập nhật; SV: chỉ xem của mình). */}
      <section className="space-y-2">
        {isLoading ? (
          <Card className="p-6 text-center shadow-none"><Text size="sm" tone="muted">Đang tải...</Text></Card>
        ) : isError ? (
          <Card className="p-6 text-center shadow-none"><Text size="sm" tone="danger">Không thể tải danh sách báo cáo.</Text></Card>
        ) : reports.length === 0 ? (
          <Card className="p-6 text-center shadow-none"><Text size="sm" tone="muted">Chưa có báo cáo nào.</Text></Card>
        ) : (
          reports.map((r) => (
            <Card key={r.id} as="article" className="space-y-1.5 border border-line-subtle bg-surface-card p-4 shadow-none">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <strong>#{r.id} · {r.title}</strong>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-fg-muted">{r.displayName} ({r.username}) · {formatDateTime(r.createdAt)}</span>
                  {isTeacher ? (
                    <Checkbox
                      checked={r.isDone}
                      disabled={toggleMut.isPending}
                      label={r.isDone ? 'Đã xử lý' : 'Chưa xử lý'}
                      onCheckedChange={(checked) =>
                        toggleMut.mutate(
                          { reportId: r.id, isDone: checked === true },
                          { onError: (err) => toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái') },
                        )
                      }
                    />
                  ) : (
                    <Badge tone={r.isDone ? 'accent' : 'warning'} size="sm">
                      {r.isDone ? 'Đã xử lý' : 'Chưa xử lý'}
                    </Badge>
                  )}
                </div>
              </div>
              <p className="m-0 whitespace-pre-wrap text-sm text-fg-secondary">{r.content}</p>
            </Card>
          ))
        )}
      </section>
    </div>
  )
}
