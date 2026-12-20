/**
 * @file Table.tsx
 * @description Bộ primitive bảng dữ liệu HTML ngữ nghĩa (`Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`) có cuộn ngang responsive và viền bo tròn chuẩn hệ thống.
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI, CVA hay TanStack Table — có thể ghép cùng TanStack Table ở tầng trên).
 * - Ghép class qua `cn()` (`@/utils/cn`).
 *
 * Design tokens sử dụng chung:
 * - Khung & đường kẻ: `border-line-subtle`, `divide-line-subtle`.
 * - Bề mặt: `bg-surface-card`, `bg-surface-sunken`, `hover:bg-surface-card-hover/60`.
 * - Văn bản: `text-fg-primary`, `text-fg-secondary`.
 */

import { forwardRef, type HTMLAttributes, type TdHTMLAttributes, type ThHTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

/**
 * Khung bảng dữ liệu chính (`<table>`) được bọc trong container cuộn ngang (`overflow-x-auto`).
 *
 * @param ref - Chuyển tiếp tới thẻ `<table>` bên trong (KHÔNG phải thẻ `<div>` cuộn bọc ngoài).
 * @remarks Bọc thêm `<div>` giúp bo góc (`rounded-xl`) + viền cắt đẹp hơn thẻ `<table>` gốc và ngăn bảng rộng làm vỡ layout ngang trên cửa sổ hẹp.
 */
export const Table = forwardRef<HTMLTableElement, HTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => (
    // Container tạo thanh cuộn ngang nội bộ và giữ viền bo tròn bao quanh toàn bảng.
    <div className="relative w-full overflow-x-auto rounded-xl border border-line-subtle bg-surface-card">
      <table ref={ref} className={cn('w-full caption-bottom text-left text-sm text-fg-primary', className)} {...props} />
    </div>
  )
)
Table.displayName = 'Table'

/**
 * Phần đầu bảng (`<thead>`) với nền lõm `surface-sunken` và chữ in hoa nhỏ dễ phân biệt cột.
 */
export const TableHeader = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => <thead ref={ref} className={cn('border-b border-line-subtle bg-surface-sunken text-xs font-semibold uppercase tracking-wider text-fg-secondary', className)} {...props} />
)
TableHeader.displayName = 'TableHeader'

/**
 * Phần thân bảng (`<tbody>`).
 * Dùng `divide-y` để kẻ phân tách giữa các hàng và `[&_tr:last-child]:border-0` để loại bỏ đường viền thừa ở hàng cuối cùng.
 */
export const TableBody = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(
  ({ className, ...props }, ref) => <tbody ref={ref} className={cn('divide-y divide-line-subtle [&_tr:last-child]:border-0', className)} {...props} />
)
TableBody.displayName = 'TableBody'

/**
 * Một dòng dữ liệu (`<tr>`) có hiệu ứng đổi màu nền nhẹ (`hover:bg-surface-card-hover/60`) giúp dễ dóng mắt theo hàng ngang.
 */
export const TableRow = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement>>(
  ({ className, ...props }, ref) => <tr ref={ref} className={cn('transition-colors hover:bg-surface-card-hover/60', className)} {...props} />
)
TableRow.displayName = 'TableRow'

/**
 * Ô tiêu đề cột (`<th>`), kế thừa `ThHTMLAttributes` để hỗ trợ đầy đủ `scope="col"`, `colSpan`, `rowSpan`, `aria-sort`...
 */
export const TableHead = forwardRef<HTMLTableCellElement, ThHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => <th ref={ref} className={cn('h-10 px-3.5 align-middle font-semibold text-fg-secondary', className)} {...props} />
)
TableHead.displayName = 'TableHead'

/**
 * Ô dữ liệu tiêu chuẩn (`<td>`), kế thừa `TdHTMLAttributes` để hỗ trợ `colSpan`, `rowSpan`...
 */
export const TableCell = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement>>(
  ({ className, ...props }, ref) => <td ref={ref} className={cn('px-3.5 py-2.5 align-middle text-fg-primary', className)} {...props} />
)
TableCell.displayName = 'TableCell'
