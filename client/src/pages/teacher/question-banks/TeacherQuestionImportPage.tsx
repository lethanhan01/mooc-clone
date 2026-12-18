import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { useBankDetailQuery, useImportBankQuestionsMutation } from '@/api'
import { downloadQuestionSampleExcel, parseQuestionExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { CreateQuestionRequest } from '@/types'

export default function TeacherQuestionImportPage() {
  const { bankId = '' } = useParams()
  const navigate = useNavigate()
  const { data: bank, isLoading } = useBankDetailQuery(bankId)
  const importMutation = useImportBankQuestionsMutation()
  const [preview, setPreview] = useState<CreateQuestionRequest[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)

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

  async function handleExcelFile(file: File) {
    const parsed = await parseQuestionExcelFile(file, Number(bankId) || 0)
    if (parsed.length === 0) {
      setPreview([])
      setFileName('')
      throw new Error('Không có câu hỏi hợp lệ trong file Excel')
    }
    setPreview(parsed)
    setFileName(file.name)
    toast.success(`Đã đọc ${parsed.length} câu hỏi từ ${file.name}`)
  }

  async function handleConfirmImport() {
    if (preview.length === 0) {
      toast.error('Vui lòng chọn file Excel (.xlsx) chứa câu hỏi hợp lệ')
      return
    }
    try {
      const res = await importMutation.mutateAsync({
        bankId: bank!.id,
        questions: preview,
      })
      toast.success(`Đã nạp ${res.importedCount} câu hỏi từ Excel vào SQLite`)
      navigate(`/teacher/question-banks/${bank!.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể nạp câu hỏi từ Excel')
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">
          Nhập nhanh câu hỏi từ Excel (.xlsx)
        </Heading>
        <Text size="sm" tone="muted">
          Bộ: {bank.name} · Chỉ hỗ trợ file Excel (.xlsx), không chấp nhận file CSV
        </Text>
      </header>

      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <ExcelFileUpload
          id="question-excel"
          label="Chọn file Excel (.xlsx)"
          hint="Các cột trong file Excel: Nội dung câu hỏi, Đáp án A, Đáp án B, Đáp án C, Đáp án D, Đáp án đúng (A hoặc A,B), Độ khó (EASY/MEDIUM/HARD), Chủ đề."
          selectedFileName={fileName}
          fileError={fileError}
          onDownloadTemplate={() => downloadQuestionSampleExcel('mau-nhap-cau-hoi.xlsx')}
          onFileLoaded={handleExcelFile}
          onClearError={() => setFileError(null)}
          onError={(msg) => { setPreview([]); setFileName(''); setFileError(msg) }}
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
            disabled={importMutation.isPending || preview.length === 0}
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
