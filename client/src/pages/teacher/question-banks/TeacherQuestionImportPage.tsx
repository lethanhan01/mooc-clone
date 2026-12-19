import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { useBankDetailQuery, useImportBankQuestionsMutation } from '@/api'
import { downloadQuestionSampleExcel, parseQuestionExcelFileDetailed } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { CreateQuestionRequest, ExcelRowError } from '@/types'

function formatCorrectSummary(options: CreateQuestionRequest['options']): string {
  const letters = options
    .map((o, idx) => (o.isCorrect ? String.fromCodePoint(65 + idx) : null))
    .filter(Boolean)
    .join(', ')
  return `${options.length} PA · Đúng: ${letters}`
}

export default function TeacherQuestionImportPage() {
  const { bankId = '' } = useParams()
  const navigate = useNavigate()
  const { data: bank, isLoading } = useBankDetailQuery(bankId)
  const importMutation = useImportBankQuestionsMutation()
  const [preview, setPreview] = useState<CreateQuestionRequest[]>([])
  const [rowErrors, setRowErrors] = useState<ExcelRowError[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)

  if (isLoading) {
    return (
      <Card as="section" className="p-6 text-center shadow-none">
        <Text tone="muted">Đang tải ngân hàng câu hỏi...</Text>
      </Card>
    )
  }

  if (!bank) {
    return <Text tone="muted">Không tìm thấy ngân hàng câu hỏi.</Text>
  }

  async function handleExcelFile(file: File) {
    const result = await parseQuestionExcelFileDetailed(file, Number(bankId) || 0)
    setPreview(result.questions)
    setRowErrors(result.errors)
    setFileName(file.name)
    setFileError(null)
    if (result.errors.length > 0) {
      toast.error(`Phát hiện ${result.errors.length} dòng lỗi trong ${file.name}. Vui lòng sửa sạch trước khi nạp.`)
    } else if (result.questions.length === 0) {
      toast.error('Không có câu hỏi hợp lệ trong file Excel')
    } else {
      toast.success(`Đã kiểm tra ${result.questions.length} câu hỏi hợp lệ từ ${file.name}`)
    }
  }

  async function handleConfirmImport() {
    if (rowErrors.length > 0) {
      toast.error('File Excel vẫn còn dòng lỗi. Hãy sửa sạch toàn bộ lỗi rồi tải lại.')
      return
    }
    if (preview.length === 0) {
      toast.error('Vui lòng chọn file Excel (.xlsx) chứa câu hỏi hợp lệ')
      return
    }
    try {
      const res = await importMutation.mutateAsync({
        bankId: bank!.id,
        questions: preview,
      })
      toast.success(`Đã nạp ${res.importedCount} câu hỏi từ Excel vào ngân hàng môn ${bank!.subjectCode}`)
      navigate(`/teacher/question-banks/${bank!.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể nạp câu hỏi từ Excel')
    }
  }

  const canImport = rowErrors.length === 0 && preview.length > 0 && !importMutation.isPending

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">
          Nhập nhanh câu hỏi từ Excel (.xlsx)
        </Heading>
        <Text size="sm" tone="muted">
          Môn: {bank.subjectCode} — {bank.subjectName} · Chỉ hỗ trợ file Excel (.xlsx), kiểm tra toàn bộ file (all-or-nothing)
        </Text>
      </header>

      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <ExcelFileUpload
          id="question-excel"
          label="Chọn file Excel (.xlsx)"
          hint="Cột chuẩn: Nội dung câu hỏi, Đáp án A..D (hỗ trợ tự đọc thêm Đáp án E..H nếu có), Đáp án đúng (A hoặc A,B), Độ khó (EASY/MEDIUM/HARD hoặc Dễ/Trung bình/Khó), Chủ đề."
          selectedFileName={fileName}
          fileError={fileError}
          onDownloadTemplate={() => downloadQuestionSampleExcel('mau-nhap-cau-hoi.xlsx')}
          onFileLoaded={handleExcelFile}
          onClearError={() => setFileError(null)}
          onError={(msg) => { setPreview([]); setRowErrors([]); setFileName(''); setFileError(msg) }}
        />

        {rowErrors.length > 0 && (
          <div role="alert" className="space-y-1.5 rounded-lg border border-status-danger-border bg-status-danger-bg p-3">
            <Text size="sm" className="font-semibold text-status-danger-fg">
              Phát hiện {rowErrors.length} dòng lỗi — đã khóa nút Lưu cho đến khi file hợp lệ 100%:
            </Text>
            <ul className="m-0 list-disc space-y-0.5 pl-5 text-xs text-status-danger-fg">
              {rowErrors.map((err, i) => (
                <li key={`${err.rowNumber}-${i}`}>{err.message}</li>
              ))}
            </ul>
          </div>
        )}

        <Text size="xs" tone="muted">
          Kết quả kiểm tra: {preview.length} câu hợp lệ · {rowErrors.length} dòng lỗi
        </Text>

        {preview.length > 0 ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Nội dung</TableHead>
                  <TableHead>Đáp án</TableHead>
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
                    <TableCell className="whitespace-nowrap text-xs">{formatCorrectSummary(q.options)}</TableCell>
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
            disabled={!canImport}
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
