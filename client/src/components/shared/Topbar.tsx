/**
 * @file Topbar.tsx
 * @description Thanh tiêu đề gọn dính đỉnh (`sticky top-0 h-12`) dùng cùng với `Sidebar`
 * trong layout giáo viên; hiện chỉ chứa menu tài khoản `TopbarAvatarDropdown` căn phải.
 */
import { TopbarAvatarDropdown } from './TopbarAvatarDropdown'
import { cn } from '@/utils/cn'

/**
 * Thanh topbar đơn giản cố định ở phía trên vùng nội dung chính.
 *
 * @param props.className Class CSS bổ sung để layout cha chỉnh khoảng đệm hoặc đường viền.
 * @returns JSX thẻ `<header>` cao `h-12` chứa `TopbarAvatarDropdown`.
 */
export function Topbar({ className }: Readonly<{ className?: string }> = {}) {
  return (
    <header className={cn('sticky top-0 z-30 flex h-12 shrink-0 items-center justify-end gap-2 border-b border-line-subtle bg-surface-card px-3 sm:px-4', className)}>
      {/* Menu người dùng (hồ sơ, đổi mật khẩu, đăng xuất) */}
      <TopbarAvatarDropdown />
    </header>
  )
}
