/**
 * @file SearchFilterBar.tsx
 * @description Thanh tìm kiếm theo mô hình "gõ từ khóa nháp (`value`) rồi bấm Tìm kiếm (`onApply`)"
 * dùng chung cho các bảng quản trị (câu hỏi, phân sinh viên vào phòng thi...).
 *
 * Việc tách `value` (đang gõ) và `appliedQuery` (đang lọc thực tế) giúp tránh bắn truy vấn
 * liên tục mỗi phím gõ; nút "Xóa lọc" chỉ hiện khi `appliedQuery` khác rỗng.
 */
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'

/**
 * Thuộc tính đầu vào cho component `SearchFilterBar`.
 */
export interface SearchFilterBarProps {
  /** Giá trị `id` gán cho ô `<Input>`. */
  id: string
  /** Nhãn truy cập `aria-label` gán cho cả thẻ `<section>` và `<Input>`. */
  ariaLabel: string
  /** Chữ gợi ý trong ô nhập từ khóa. */
  placeholder: string
  /** Giá trị từ khóa hiện tại người dùng đang gõ (controlled input). */
  value: string
  /** Từ khóa đang được áp dụng để lọc dữ liệu (dùng quyết định ẩn/hiện nút "Xóa lọc"). */
  appliedQuery: string
  /** Callback cập nhật từ khóa nháp mỗi khi nội dung ô nhập thay đổi. */
  onChange: (value: string) => void
  /** Callback áp dụng bộ lọc khi bấm nút "Tìm kiếm". */
  onApply: () => void
  /** Callback đặt lại bộ lọc khi bấm nút "Xóa lọc". */
  onClear: () => void
  /** Biến thể nút "Tìm kiếm" (`'primary'` hoặc `'outline'`); mặc định `'primary'`. */
  applyVariant?: 'primary' | 'outline'
}

/**
 * Thanh tìm kiếm kèm nút Tìm kiếm / Xóa lọc dùng chung cho bảng câu hỏi & phân sinh viên.
 *
 * @param props Các thuộc tính mô tả tại `SearchFilterBarProps`.
 * @returns JSX thẻ `<section>` sắp xếp dọc trên mobile và ngang trên màn hình `sm` trở lên.
 */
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
      {/* Ô nhập từ khóa chiếm hết không gian còn lại trên desktop; min-h-11 đạt chuẩn vùng chạm mobile */}
      <Input
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        leftIcon={<Search size={14} />}
        className="min-h-11 sm:flex-1"
      />
      {/* Nút chủ động áp dụng bộ lọc */}
      <Button type="button" variant={applyVariant} size="sm" className="min-h-11" onClick={onApply}>
        Tìm kiếm
      </Button>
      {/* Chỉ hiện nút Xóa lọc khi thực sự có điều kiện lọc đang được áp dụng */}
      {appliedQuery ? (
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onClear}>
          Xóa lọc
        </Button>
      ) : null}
    </section>
  )
}
