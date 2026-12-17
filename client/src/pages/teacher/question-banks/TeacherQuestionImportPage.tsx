import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { useBankDetailQuery, useImportBankQuestionsMutation } from '@/api'
import { parseQuestionCsvRows } from '@/utils/csv'
import { toast } from '@/utils/toast'

const SAMPLE = `content,A,B,C,D,answer,difficulty,topic
"Giao thức HTTP hoạt động ở tầng nào, và mặc định dùng cổng 80?",Tầng ứng dụng (Application),Tầng mạng (Network),Tầng liên kết dữ liệu,Tầng vật lý,A,EASY,Mạng máy tính
"Chọn các hàm C11 dùng cho đa luồng và đồng bộ",pthread_create,pthread_mutex_lock,printf,strlen,"A,B",MEDIUM,Lập trình hệ thống`

export default function TeacherQuestionImportPage() {
  const { bankId = '' } = useParams()
  const navigate = useNavigate()
  const { data: bank, isLoading } = useBankDetailQuery(bankId)
  const importMutation = useImportBankQuestionsMutation()
  const [raw, setRaw] = useState(SAMPLE)

  const preview = useMemo(
    () => parseQuestionCsvRows(raw, Number(bankId) || 0),
    [raw, bankId]
  )

  if (isLoading) {
    return (
      <Card as="section" className="p-6 text-center shadow-none">
        <Text tone="muted">Đang tải bộ câu hỏi...</Text>
      </Card>
    )
  }

  if (!bank) {
    return <Text tone="muted">Không tìm thấy bộ câu hỏi.</Text>
  }

  async function handleConfirmImport() {
    if (preview.length === 0) {
      toast.error('Không có câu hỏi hợp lệ trong CSV')
      return
    }
    try {
      const res = await importMutation.mutateAsync({
        bankId: bank!.id,
        questions: preview,
      })
      toast.success(`Đã nạp ${res.importedCount} câu hỏi vào SQLite`)
      navigate(`/teacher/question-banks/${bank!.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể nạp CSV câu hỏi')
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">
          Nạp câu hỏi CSV
        </Heading>
        <Text size="sm" tone="muted">
          Bộ: {bank.name} · Hỗ trợ dấu phẩy trong ngoặc kép & tiếng Việt có dấu
        </Text>
      </header>

      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <Text size="sm">
          Cột gợi ý: <code>content,A,B,C,D,answer,difficulty,topic</code> (hỗ trợ nhiều đáp án đúng dạng <code>&quot;A,B&quot;</code>)
        </Text>
        <label className="block text-sm font-medium" htmlFor="csv-raw">
          Nội dung CSV
        </label>
        <textarea
          id="csv-raw"
          className="min-h-40 w-full rounded-lg border border-line-subtle bg-action-accent-soft p-3 font-mono text-sm"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
        />
        <Text size="xs" tone="muted">
          Xem trước: {preview.length} câu hợp lệ sẽ được nạp vào bộ đề
        </Text>

        {preview.length > 0 ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Nội dung</TableHead>
                  <TableHead>Chủ đề</TableHead>
                  <TableHead>Loại</TableHead>
                  <TableHead>Độ khó</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.map((q, idx) => (
                  <TableRow key={idx}>
                    <TableCell>{idx + 1}</TableCell>
                    <TableCell className="max-w-md">{q.content}</TableCell>
                    <TableCell>{q.topic}</TableCell>
                    <TableCell>
                      <Badge tone="info" size="sm">
                        {q.questionType}
                      </Badge>
                    </TableCell>
                    <TableCell>{q.difficulty}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}

        <footer className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={importMutation.isPending}
            onClick={() => void handleConfirmImport()}
          >
            Xác nhận nạp ({preview.length} câu)
          </Button>
          <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="sm">
            Hủy
          </ButtonLink>
        </footer>
      </Card>
    </div>
  )
}
