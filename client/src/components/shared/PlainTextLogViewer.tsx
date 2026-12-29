/**
 * @file PlainTextLogViewer.tsx
 * @description Khung hiển thị nhật ký text thuần (`<pre>`) dùng chung giữa màn hình Giám sát (Giáo viên)
 * và trang Số liệu bài làm (Sinh viên): tìm kiếm nhanh, lọc nhóm sự kiện, bộ đếm dòng và xuất `.txt`.
 */
import { Download, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Text } from '@/components/ui/Typography'

export interface PlainTextLogFilterOption {
  value: string
  label: string
}

export interface PlainTextLogViewerProps {
  sectionAriaLabel: string
  searchInputId: string
  searchPlaceholder: string
  query: string
  onQueryChange: (value: string) => void
  filterGroup?: string
  onFilterGroupChange?: (value: string) => void
  filterOptions?: PlainTextLogFilterOption[]
  totalCount: number
  filteredCount: number
  filteredText: string
  onDownload: () => void
  emptyMessage: string
  noMatchMessage?: string
  isLoading?: boolean
  loadingMessage?: string
  errorMessage?: string | null
  onRetry?: () => void
  helperNote?: string
  preTestId?: string
}

export function PlainTextLogViewer({
  sectionAriaLabel,
  searchInputId,
  searchPlaceholder,
  query,
  onQueryChange,
  filterGroup,
  onFilterGroupChange,
  filterOptions,
  totalCount,
  filteredCount,
  filteredText,
  onDownload,
  emptyMessage,
  noMatchMessage = 'Không có dòng log khớp bộ lọc.',
  isLoading = false,
  loadingMessage = 'Đang tải nhật ký...',
  errorMessage = null,
  onRetry,
  helperNote,
  preTestId = 'logs-pre',
}: Readonly<PlainTextLogViewerProps>) {
  return (
    <section aria-label={sectionAriaLabel} className="space-y-3">
      {helperNote ? (
        <Text as="p" size="xs" tone="muted">
          {helperNote}
        </Text>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="w-full sm:w-80">
            <Input
              id={searchInputId}
              aria-label="Lọc nhanh log theo từ khóa"
              placeholder={searchPlaceholder}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              leftIcon={<Search size={14} />}
              className="h-9"
            />
          </div>
          {filterOptions && filterOptions.length > 0 && filterGroup !== undefined && onFilterGroupChange ? (
            <div className="w-full sm:w-64">
              <Select
                ariaLabel="Lọc theo nhóm sự kiện"
                size="sm"
                value={filterGroup}
                onValueChange={onFilterGroupChange}
                options={filterOptions}
              />
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <Text size="xs" tone="muted" className="font-mono whitespace-nowrap">
            {filteredCount}/{totalCount} dòng
          </Text>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={filteredCount === 0}
            leftIcon={<Download size={14} />}
            onClick={onDownload}
          >
            Tải .txt
          </Button>
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-danger-border bg-status-danger-bg px-3 py-2 text-xs text-status-danger-fg"
        >
          <span>{errorMessage}</span>
          {onRetry ? (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Thử lại
            </Button>
          ) : null}
        </div>
      ) : null}

      {isLoading && totalCount === 0 ? (
        <Text as="p" size="sm" tone="muted" className="rounded-xl border border-line-subtle bg-surface-card p-4">
          {loadingMessage}
        </Text>
      ) : filteredCount === 0 ? (
        <Text as="p" size="sm" tone="muted" className="rounded-xl border border-line-subtle bg-surface-card p-4">
          {totalCount === 0 ? emptyMessage : noMatchMessage}
        </Text>
      ) : (
        <pre
          data-testid={preTestId}
          className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line-subtle bg-surface-card p-3 font-mono text-xs leading-5 text-fg-primary"
        >
          {filteredText}
        </pre>
      )}
    </section>
  )
}
