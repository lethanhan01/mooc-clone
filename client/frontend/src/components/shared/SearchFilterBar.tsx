import { Search } from 'lucide-react'
import { Button } from '@/components/ui/actions'
import { Input } from '@/components/ui/forms'

export interface SearchFilterBarProps {
  id: string
  ariaLabel: string
  placeholder: string
  value: string
  appliedQuery: string
  onChange: (value: string) => void
  onApply: () => void
  onClear: () => void
  applyVariant?: 'primary' | 'outline'
}

/** Thanh tìm kiếm kèm nút Tìm kiếm / Xóa lọc dùng chung cho bảng câu hỏi & phân sinh viên. */
export function SearchFilterBar({
  id,
  ariaLabel,
  placeholder,
  value,
  appliedQuery,
  onChange,
  onApply,
  onClear,
  applyVariant = 'primary',
}: Readonly<SearchFilterBarProps>) {
  return (
    <section className="mb-3 flex flex-col gap-2 sm:flex-row" aria-label={ariaLabel}>
      <Input
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        leftIcon={<Search size={14} />}
        className="min-h-11 sm:flex-1"
      />
      <Button type="button" variant={applyVariant} size="sm" className="min-h-11" onClick={onApply}>
        Tìm kiếm
      </Button>
      {appliedQuery ? (
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onClear}>
          Xóa lọc
        </Button>
      ) : null}
    </section>
  )
}
