/**
 * @file TeacherQuestionImportPage.tsx
 * @route `/teacher/question-banks/:bankId/import`
 *
 * Vai trò nghiệp vụ:
 * - Nhập hàng loạt câu hỏi trắc nghiệm từ tệp Excel `.xlsx` vào một ngân hàng (`bankId`) theo nguyên tắc **all-or-nothing**:
 *   chỉ cho phép bấm "Xác nhận nạp" khi file không còn bất kỳ dòng lỗi nào (`rowErrors.length === 0`) và có ít nhất 1 câu hợp lệ.
 * - Hỗ trợ tải file mẫu `mau-nhap-cau-hoi.xlsx`, tự kiểm tra cột chuẩn (`A..D` và tùy chọn `E..H`),
 *   cột đáp án đúng (`A` hoặc `A,B`), độ khó (`EASY/MEDIUM/HARD` hoặc tiếng Việt) và chủ đề.
 * - Hiển thị danh sách lỗi chi tiết theo từng dòng và bảng xem trước câu hỏi hợp lệ trước khi gửi xuống Server C11.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useBankDetailQuery(bankId)` -> lấy thông tin môn/ngân hàng đích.
 * - `useImportBankQuestionsMutation()` -> gọi `BANK_MUTATE_REQ` (`action: 'import-questions'`) nạp toàn bộ câu hỏi vào SQLite.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH; sau khi nạp thành công, mutation tự invalidate `banks.all`, `questions.all`, `academic.all`.
 */
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ExcelFileUpload } from '@/components/shared/ExcelFileUpload'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useBankDetailQuery, useImportBankQuestionsMutation } from '@/api'
import { downloadQuestionSampleExcel, parseQuestionExcelFileDetailed } from '@/utils/excel'
import { toast } from '@/utils/toast'
import type { CreateQuestionRequest, ExcelRowError } from '@/types'

/**
 * Tóm tắt nhanh số phương án trả lời và danh sách chữ cái đáp án đúng cho bảng xem trước import Excel.
 *
 * @param options Mảng phương án của một câu hỏi trong `CreateQuestionRequest`.
 * @returns Chuỗi dạng `"4 PA · Đúng: A, C"`.
 *
 * Thuật toán: Ánh xạ từng phần tử `isCorrect === true` sang ký tự ASCII `65 + idx` (`A..H`), lọc null rồi nối bằng `', '`.
 */
function formatCorrectSummary(options: CreateQuestionRequest['options']): string {
  const letters = options
    .map((o, idx) => (o.isCorrect ? String.fromCodePoint(65 + idx) : null))
    .filter(Boolean)
    .join(', ')
  return `${options.length} PA · Đúng: ${letters}`
}

/**
 * Trang tải lên, kiểm tra toàn vẹn (all-or-nothing) và nạp hàng loạt câu hỏi từ Excel `.xlsx` vào ngân hàng.
 *
 * @param Không nhận props (đọc `bankId` từ URL params).
 * @returns Giao diện gồm header, thẻ `ExcelFileUpload`, hộp cảnh báo lỗi dòng (nếu có), bảng xem trước và nút xác nhận nạp.
 *
 * Thuật toán:
 * 1. Tải thông tin ngân hàng đích qua `useBankDetailQuery(bankId)`.
 * 2. Khi chọn file `.xlsx`: gọi `parseQuestionExcelFileDetailed(file, Number(bankId) || 0)` để nhận tách biệt `{ questions, errors }`.
 * 3. Khóa nút "Xác nhận nạp" qua biểu thức `canImport = rowErrors.length === 0 && preview.length > 0 && !importMutation.isPending`.
 * 4. Khi bấm xác nhận: kiểm tra kép lại `rowErrors`/`preview`, gửi mảng `preview` lên Server C11 rồi quay về trang chi tiết ngân hàng.
 */
export default function TeacherQuestionImportPage() {
  const { bankId = '' } = useParams()
  const navigate = useNavigate()
  const { data: bank, isLoading } = useBankDetailQuery(bankId)
  const importMutation = useImportBankQuestionsMutation()
  // Mảng câu hỏi hợp lệ sẵn sàng nạp và mảng lỗi chi tiết theo dòng trong file Excel.
  const [preview, setPreview] = useState<CreateQuestionRequest[]>([])
  const [rowErrors, setRowErrors] = useState<ExcelRowError[]>([])
  const [fileName, setFileName] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)

  if (isLoading) {
    return <PageStateCard message="Đang tải ngân hàng câu hỏi..." backTo="/teacher/question-banks" backLabel="Quay lại danh sách" />
  }

  if (!bank) {
    return <PageStateCard message="Không tìm thấy ngân hàng câu hỏi." backTo="/teacher/question-banks" backLabel="Quay lại danh sách" />
  }

  /**
   * Đọc và kiểm tra toàn bộ các dòng trong tệp Excel `.xlsx` được chọn (không ném lỗi khi có dòng sai mà lưu vào `rowErrors`).
   *
   * @param file Đối tượng `File` nhận từ `ExcelFileUpload`.
   * @returns Promise cập nhật `preview`, `rowErrors`, `fileName` và thông báo toast tương ứng 3 trường hợp (có lỗi dòng / rỗng / hợp lệ).
   *
   * Thuật toán: Dùng `parseQuestionExcelFileDetailed` để phân tích trọn bộ file cùng lúc, giúp giáo viên thấy toàn bộ lỗi cần sửa trong 1 lần tải.
   */
  async function handleExcelFile(file: File) {
    const result = await parseQuestionExcelFileDetailed(file, Number(bankId) || 0)
    // Cập nhật đồng thời cả danh sách câu hợp lệ lẫn danh sách lỗi chi tiết theo số dòng.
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

  /**
   * Xác nhận gửi toàn bộ câu hỏi hợp lệ lên Server C11 theo cơ chế all-or-nothing.
   *
   * @param Không có (sử dụng `bank.id`, `rowErrors`, `preview`).
   * @returns Promise hoàn tất sau khi gọi `importMutation`, hiện toast số câu đã nạp và điều hướng về `/teacher/question-banks/:bankId`.
   *
   * Thuật toán: Kiểm tra phòng vệ lại `rowErrors.length === 0` và `preview.length > 0` trước khi gọi API để ngăn gửi file còn lỗi.
   */
  async function handleConfirmImport() {
    // Chốt chặn an toàn all-or-nothing phía handler (song song với thuộc tính disabled của nút).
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

  // Chỉ mở khóa nút Lưu khi file sạch lỗi 100%, có ít nhất 1 câu hợp lệ và không đang gửi request.
  const canImport = rowErrors.length === 0 && preview.length > 0 && !importMutation.isPending

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Heading level={1} className="text-lg font-bold">
            Nhập nhanh câu hỏi từ Excel (.xlsx)
          </Heading>
          <Text size="sm" tone="muted">
            Môn: {bank.subjectCode} — {bank.subjectName} · Chỉ hỗ trợ file Excel (.xlsx), kiểm tra toàn bộ file (all-or-nothing)
          </Text>
        </div>
        <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
          Quay lại
        </ButtonLink>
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

        {/* Hộp liệt kê toàn bộ dòng lỗi phát hiện được; khóa nút xác nhận nạp theo nguyên tắc all-or-nothing */}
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

        {/* Bảng xem trước danh sách câu hỏi hợp lệ đã parse từ tệp Excel */}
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
