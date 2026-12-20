/**
 * @file ExcelFileUpload.tsx
 * @description Khung tải file Excel (`.xlsx`) dùng chung cho các luồng import hàng loạt
 * (ví dụ: nhập danh sách sinh viên và nhập ngân hàng câu hỏi).
 *
 * Luồng dữ liệu và kiểm tra an toàn:
 * - Cung cấp nút tải file Excel mẫu (`.xlsx`) thông qua callback `onDownloadTemplate`.
 * - Khi người dùng chọn file qua `<input type="file">`:
 *   1. Xóa ngay `event.target.value = ''` để nếu người dùng chọn lại cùng một file sau khi sửa,
 *      sự kiện `onChange` vẫn được trình duyệt kích hoạt lại.
 *   2. Gọi `assertExcelFile(file)` để kiểm tra định dạng hợp lệ (chỉ chấp nhận `.xlsx`, chặn CSV/định dạng lạ).
 *   3. Xóa lỗi cũ (`onClearError`) rồi chuyển `file` cho hàm bất đồng bộ `onFileLoaded` của trang cha parse.
 *   4. Nếu validate hoặc parse lỗi: báo ngược thông điệp qua `onError` và hiển thị `toast.error`.
 */
import { Download, FileUp } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Text } from '@/components/ui/Typography'
import { assertExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'

/**
 * Thuộc tính đầu vào cho component `ExcelFileUpload`.
 */
interface ExcelFileUploadProps {
  /** Giá trị `id` liên kết `<label htmlFor={id}>` với thẻ `<input type="file" id={id}>`. */
  id: string
  /** Nhãn tiêu đề cho trường chọn file. */
  label: string
  /** Dòng hướng dẫn cấu trúc cột hoặc lưu ý định dạng hiển thị dưới nhãn. */
  hint: string
  /** Chữ hiển thị trên nút tải file mẫu; mặc định `'Tải file Excel mẫu (.xlsx)'`. */
  templateButtonLabel?: string
  /** Tên file đã chọn thành công để hiển thị phản hồi trực quan cho người dùng. */
  selectedFileName?: string
  /** Chuỗi lỗi hiện hành (nếu có) hiển thị bên dưới khung upload với `role="alert"`. */
  fileError?: string | null
  /** Callback tải xuống file Excel mẫu (có thể đồng bộ hoặc bất đồng bộ). */
  onDownloadTemplate: () => Promise<void> | void
  /** Callback nhận `File` đã qua kiểm tra `assertExcelFile` để đọc và parse dữ liệu. */
  onFileLoaded: (file: File) => Promise<void>
  /** Callback tùy chọn xóa thông báo lỗi cũ ngay trước khi gọi `onFileLoaded`. */
  onClearError?: () => void
  /** Callback tùy chọn lưu thông báo lỗi vào state của component cha khi đọc/validate thất bại. */
  onError?: (message: string) => void
}

/**
 * Khung chọn file Excel (`.xlsx`) dùng chung cho nhập nhanh sinh viên và câu hỏi, chặn file CSV.
 *
 * @param props Các thuộc tính mô tả tại `ExcelFileUploadProps`.
 * @returns JSX gồm thanh nhãn + nút tải mẫu, dòng gợi ý, vùng chọn file và thông báo lỗi (nếu có).
 */
export function ExcelFileUpload({
  id,
  label,
  hint,
  templateButtonLabel = 'Tải file Excel mẫu (.xlsx)',
  selectedFileName,
  fileError,
  onDownloadTemplate,
  onFileLoaded,
  onClearError,
  onError,
}: ExcelFileUploadProps) {
  /**
   * Xử lý sự kiện người dùng chọn một file từ hộp thoại hệ thống.
   *
   * Side-effect: reset `event.target.value`, xóa lỗi cũ, gọi `onFileLoaded(file)` hoặc
   * phát `onError` + `toast.error` khi định dạng không hợp lệ hoặc parse lỗi.
   */
  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Reset value ngay sau khi lấy tham chiếu file để cho phép chọn lại đúng cùng một file lần sau
    event.target.value = ''
    if (!file) return
    try {
      // Xác thực phần mở rộng/MIME đúng .xlsx (chặn .csv và các định dạng không hỗ trợ)
      assertExcelFile(file)
      onClearError?.()
      await onFileLoaded(file)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đọc file Excel (.xlsx)'
      onError?.(msg)
      toast.error(msg)
    }
  }

  /**
   * Gọi callback sinh/tải file Excel mẫu và phản hồi kết quả bằng toast thành công hoặc lỗi.
   */
  async function handleTemplateDownload() {
    try {
      await onDownloadTemplate()
      toast.success('Đã tải xuống file Excel mẫu (.xlsx)')
    } catch {
      toast.error('Không thể tạo file Excel mẫu')
    }
  }

  return (
    <div className="space-y-2.5">
      {/* Hàng tiêu đề: label liên kết input bên trái, nút tải file mẫu bên phải */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-fg-primary">
          {label}
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={<Download size={14} />}
          onClick={() => void handleTemplateDownload()}
        >
          {templateButtonLabel}
        </Button>
      </div>
      {/* Mô tả quy cách dữ liệu trong file Excel */}
      <Text size="xs" tone="muted">
        {hint}
      </Text>
      {/* Vùng chọn file có viền nét đứt; accept lọc sẵn .xlsx trên hộp thoại chọn file của OS */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-subtle bg-action-accent-soft px-3 py-3">
        <FileUp size={18} className="shrink-0 text-fg-muted" />
        <input
          id={id}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => void handleFileChange(e)}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-line-subtle file:bg-surface-card file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-surface-sunken"
        />
        {/* Hiển thị tên file đã nạp thành công nếu có */}
        {selectedFileName && (
          <Text size="xs" tone="muted">
            Đã chọn: <strong>{selectedFileName}</strong>
          </Text>
        )}
      </div>
      {/* Thông báo lỗi validate/parse có role="alert" để trình đọc màn hình đọc ngay */}
      {fileError && (
        <p role="alert" className="m-0 text-xs font-medium text-status-danger-fg">
          {fileError}
        </p>
      )}
    </div>
  )
}
