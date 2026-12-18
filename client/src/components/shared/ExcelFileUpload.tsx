import { Download, FileUp } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Text } from '@/components/ui/Typography'
import { assertExcelFile } from '@/utils/excel'
import { toast } from '@/utils/toast'

interface ExcelFileUploadProps {
  id: string
  label: string
  hint: string
  templateButtonLabel?: string
  selectedFileName?: string
  fileError?: string | null
  onDownloadTemplate: () => Promise<void> | void
  onFileLoaded: (file: File) => Promise<void>
  onClearError?: () => void
  onError?: (message: string) => void
}

/** Khung chọn file Excel (.xlsx) dùng chung cho nhập nhanh sinh viên và câu hỏi, chặn file CSV. */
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
  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      assertExcelFile(file)
      onClearError?.()
      await onFileLoaded(file)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đọc file Excel (.xlsx)'
      onError?.(msg)
      toast.error(msg)
    }
  }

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
      <Text size="xs" tone="muted">
        {hint}
      </Text>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-subtle bg-action-accent-soft px-3 py-3">
        <FileUp size={18} className="shrink-0 text-fg-muted" />
        <input
          id={id}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => void handleFileChange(e)}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-line-subtle file:bg-surface-card file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-surface-sunken"
        />
        {selectedFileName && (
          <Text size="xs" tone="muted">
            Đã chọn: <strong>{selectedFileName}</strong>
          </Text>
        )}
      </div>
      {fileError && (
        <p role="alert" className="m-0 text-xs font-medium text-status-danger-fg">
          {fileError}
        </p>
      )}
    </div>
  )
}
