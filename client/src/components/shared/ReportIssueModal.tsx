/**
 * @file ReportIssueModal.tsx
 * @description Modal gửi báo cáo sự cố tại chỗ (gắn cứng ngữ cảnh `EXAM` hoặc `QUESTION`)
 * dùng trên trang Xem lại bài và trang Kết quả bài thi để sinh viên không rời trang.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { useCreateReportMutation } from '@/api'
import { REPORT_LIMITS } from '@/types'
import { toast } from '@/utils/toast'

export interface ReportIssueContext {
  category: 'EXAM' | 'QUESTION'
  roomId: number
  roomName?: string
  questionId?: number
  questionNumber?: number
}

export interface ReportIssueModalProps {
  context: ReportIssueContext | null
  onClose: () => void
}

function defaultTitle(ctx: ReportIssueContext): string {
  if (ctx.category === 'QUESTION') {
    const label = ctx.questionNumber ? `Câu ${ctx.questionNumber}` : `câu #${ctx.questionId}`
    return `Lỗi ${label} (phòng #${ctx.roomId})`
  }
  return `Lỗi bài thi phòng #${ctx.roomId}`
}

export function ReportIssueModal({ context, onClose }: Readonly<ReportIssueModalProps>) {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const createMut = useCreateReportMutation()

  useEffect(() => {
    if (!context) return
    setTitle(defaultTitle(context))
    setContent('')
  }, [context])

  useEffect(() => {
    if (!context) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !createMut.isPending) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [context, createMut.isPending, onClose])

  if (!context) return null
  const activeContext = context

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const cleanTitle = title.trim()
    const cleanContent = content.trim()
    if (!cleanTitle || !cleanContent) {
      return void toast.error('Vui lòng nhập đủ tên lỗi và miêu tả lỗi')
    }
    try {
      await createMut.mutateAsync({
        category: activeContext.category,
        roomId: activeContext.roomId,
        ...(activeContext.category === 'QUESTION' && activeContext.questionId
          ? { questionId: activeContext.questionId }
          : {}),
        title: cleanTitle,
        content: cleanContent,
      })
      toast.success('Đã gửi báo cáo sự cố')
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gửi báo cáo')
    }
  }

  const heading = activeContext.category === 'QUESTION' ? 'Báo cáo lỗi câu hỏi' : 'Báo cáo sự cố phòng thi'

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={() => !createMut.isPending && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="w-full max-w-lg rounded-2xl border border-line-subtle bg-surface-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-5 py-3.5">
          <h3 className="text-base font-bold text-fg-primary">{heading}</h3>
          <button
            type="button"
            onClick={onClose}
            disabled={createMut.isPending}
            aria-label="Đóng"
            data-no-sweep
            className="rounded-lg p-1 text-fg-muted hover:bg-surface-card-hover hover:text-fg-primary"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="accent" size="sm">
              {activeContext.category === 'QUESTION' ? 'Lỗi câu hỏi' : 'Lỗi phòng thi'}
            </Badge>
            <Badge tone="neutral" size="sm">
              Phòng #{activeContext.roomId}{activeContext.roomName ? ` · ${activeContext.roomName}` : ''}
            </Badge>
            {activeContext.category === 'QUESTION' && activeContext.questionId ? (
              <Badge tone="neutral" size="sm">Câu #{activeContext.questionId}</Badge>
            ) : null}
          </div>

          <Form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <FormField id="modal-rep-title" label={`Tên lỗi (${title.trim().length}/${REPORT_LIMITS.title})`} required>
              <Input
                id="modal-rep-title"
                value={title}
                maxLength={REPORT_LIMITS.title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>
            <FormField id="modal-rep-content" label={`Miêu tả lỗi (${content.trim().length}/${REPORT_LIMITS.content})`} required>
              <Textarea
                id="modal-rep-content"
                rows={4}
                value={content}
                maxLength={REPORT_LIMITS.content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Mô tả cụ thể lỗi gặp phải để giáo viên kiểm tra..."
              />
            </FormField>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={createMut.isPending}>
                Hủy
              </Button>
              <SubmitButton variant="primary" size="sm" loading={createMut.isPending}>
                Gửi báo cáo
              </SubmitButton>
            </div>
          </Form>
        </div>
      </div>
    </div>
  )
}
