/**
 * @file DropdownMenu.tsx
 * @description Bộ component menu thả xuống (dropdown) bọc mỏng quanh thư viện **Radix UI** (`radix-ui`) để áp dụng hệ thống design tokens của dự án.
 *
 * Thư viện nền:
 * - **Radix UI** (`DropdownMenu as RadixDropdownMenu` từ gói `radix-ui`): tự động cung cấp chuẩn WAI-ARIA menu, điều hướng bàn phím (mũi tên Lên/Xuống, `Home`/`End`, `Enter`/`Space`, `Escape`, gõ chữ tìm nhanh), quản lý focus, click ngoài để đóng và tự tránh tràn mép viewport.
 * - Ghép/khử xung đột class bằng `cn()` (`@/utils/cn`).
 *
 * Design tokens sử dụng chung:
 * - Tầng hiển thị & bề mặt: `z-dropdown`, `bg-surface-card`, `border-line-subtle`, `shadow-card`.
 * - Mục menu & hover/focus: `text-fg-primary`, `text-fg-secondary`, `bg-surface-card-hover`.
 * - Mục nguy hiểm (`destructive`): `text-status-danger-fg`, `bg-status-danger-bg`.
 */

import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { DropdownMenu as RadixDropdownMenu } from 'radix-ui'
import { cn } from '@/utils/cn'

/** Component gốc quản lý trạng thái mở/đóng và ngữ cảnh menu (re-export trực tiếp `RadixDropdownMenu.Root`). */
export const DropdownMenu = RadixDropdownMenu.Root
/** Nút kích hoạt mở menu (re-export trực tiếp `RadixDropdownMenu.Trigger`; hỗ trợ `asChild` của Radix). */
export const DropdownMenuTrigger = RadixDropdownMenu.Trigger

/**
 * Khung nội dung chứa danh sách các mục menu thả xuống, được gắn style và bọc trong `RadixDropdownMenu.Portal`.
 *
 * @param sideOffset - Khoảng cách (px) tách khỏi nút trigger. Mặc định `6`.
 * @param align - Căn lề so với trigger (`'start' | 'center' | 'end'`). Mặc định `'end'` (căn phải).
 * @param ref - `forwardRef` chuyển tiếp tới phần tử DOM của `RadixDropdownMenu.Content`.
 *
 * Ghi chú kỹ thuật:
 * - Render qua `Portal` ra ngoài DOM gốc để không bị cắt (`overflow-hidden`) hay che khuất (`z-index`) khi đặt trong `Card`/`Table`.
 * - Dùng `ElementRef` và `ComponentPropsWithoutRef` để kế thừa chính xác kiểu ref và props từ Radix UI.
 */
export const DropdownMenuContent = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Content>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content>
>(({ className, sideOffset = 6, align = 'end', ...props }, ref) => (
  <RadixDropdownMenu.Portal>
    <RadixDropdownMenu.Content ref={ref} sideOffset={sideOffset} align={align} className={cn('z-dropdown min-w-[10rem] overflow-hidden rounded-xl border border-line-subtle bg-surface-card p-1.5 text-fg-primary shadow-card', className)} {...props} />
  </RadixDropdownMenu.Portal>
))
DropdownMenuContent.displayName = 'DropdownMenuContent'

/**
 * Một mục hành động có thể chọn bên trong `DropdownMenuContent`.
 *
 * @param destructive - Khi `true`, đổi màu chữ và nền focus sang tông nguy hiểm (`status-danger-*`) cho các thao tác như Xóa/Rời lớp.
 * @param ref - `forwardRef` chuyển tiếp tới phần tử `RadixDropdownMenu.Item`.
 *
 * Hành vi đặc biệt:
 * - Dùng selector `data-[disabled]:*` để khớp thuộc tính trạng thái do Radix tự gắn khi mục bị vô hiệu hóa (`disabled={true}`).
 * - Radix xử lý `focus:` theo con trỏ chuột lẫn phím mũi tên đồng nhất (roving tabindex).
 */
export const DropdownMenuItem = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Item>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> & { destructive?: boolean }
>(({ className, destructive, ...props }, ref) => (
  <RadixDropdownMenu.Item
    ref={ref}
    className={cn(
      'relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-fg-secondary outline-hidden transition-colors focus:bg-surface-card-hover focus:text-fg-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
      // Ghi đè bảng màu cảnh báo cho các hành động có rủi ro mất dữ liệu.
      destructive && 'text-status-danger-fg focus:bg-status-danger-bg focus:text-status-danger-fg',
      className
    )}
    {...props}
  />
))
DropdownMenuItem.displayName = 'DropdownMenuItem'

/**
 * Đường kẻ ngang phân tách các nhóm mục bên trong menu thả xuống.
 * Dùng `-mx-1` để kéo dài đường kẻ gần sát viền ngoài dù container cha đang có `p-1.5`.
 */
export const DropdownMenuSeparator = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Separator>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Separator>
>(({ className, ...props }, ref) => <RadixDropdownMenu.Separator ref={ref} className={cn('-mx-1 my-1 h-px bg-line-subtle', className)} {...props} />)
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator'
