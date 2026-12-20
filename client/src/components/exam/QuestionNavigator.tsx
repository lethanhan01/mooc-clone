/**
 * @file QuestionNavigator.tsx
 * @description Bảng điều hướng nhanh danh sách câu hỏi đặt ở cột bên trái trong màn hình làm bài.
 *
 * Luồng dữ liệu:
 * - Nhận mảng trạng thái từng câu (`id`, `submitted`, `flagged`) cùng thông tin thí sinh từ `ExamRunner`.
 * - Hiển thị lưới 6 cột các nút đánh số từ `1` đến `N` phản ánh trực quan 2 trạng thái độc lập:
 *   + Đã Submit (`submitted`): nền màu chính (`bg-action-primary`), chữ trắng.
 *   + Chưa Submit: nền trắng, viền mặc định.
 *   + Đang gắn cờ xem lại (`flagged`): viền và vòng sáng màu vàng cam (`ring-amber-400`), có thể
 *     kết hợp đồng thời với cả trạng thái đã Submit lẫn chưa Submit.
 * - Khi người dùng bấm một ô số, gọi `onSelect(item.id)` để `ExamRunner` cuộn mượt đến câu tương ứng.
 */
import { cn } from '@/utils/cn'

/**
 * Mô tả trạng thái của một ô câu hỏi trên bảng điều hướng.
 */
export interface QuestionNavigatorItem {
  /** ID duy nhất của câu hỏi (dùng làm React `key` và tham số cho `onSelect`). */
  id: number
  /** `true` nếu câu hỏi đã được bấm Submit ít nhất một lần (khác với mới chọn nháp). */
  submitted: boolean
  /** `true` nếu thí sinh đang đánh dấu cờ xem lại câu hỏi này. */
  flagged: boolean
}

/**
 * Thuộc tính đầu vào cho component `QuestionNavigator`.
 */
export interface QuestionNavigatorProps {
  /** Tên hiển thị hoặc username của thí sinh đang làm bài. */
  studentLabel?: string
  /** Email của thí sinh đang làm bài (tự bẻ dòng `break-all` nếu quá dài). */
  studentEmail?: string
  /** Danh sách trạng thái câu hỏi theo đúng thứ tự đề thi. */
  items: QuestionNavigatorItem[]
  /** Callback kích hoạt khi thí sinh bấm vào một nút số câu. */
  onSelect: (questionId: number) => void
  /** Class CSS bổ sung để điều chỉnh bố cục bên ngoài khi tái sử dụng. */
  className?: string
}

/**
 * Component bảng điều hướng câu hỏi dạng dính (`lg:sticky lg:top-20`) trên màn hình lớn.
 *
 * Chi tiết accessibility & kiểm thử:
 * - Dùng thẻ ngữ nghĩa `<aside>` với `aria-label="Bảng điều hướng câu hỏi"`.
 * - Mỗi nút có `aria-label="Câu i"`, `aria-pressed={item.submitted}` cho trình đọc màn hình
 *   và `data-flagged="true"|"false"` hỗ trợ selector CSS/test tự động.
 *
 * @param props Các thuộc tính mô tả tại `QuestionNavigatorProps`.
 * @returns JSX thẻ `<aside>` hiển thị thông tin thí sinh (nếu có) và lưới nút câu hỏi.
 */
export function QuestionNavigator({
  studentLabel,
  studentEmail,
  items,
  onSelect,
  className,
}: Readonly<QuestionNavigatorProps>) {
  return (
    <aside
      aria-label="Bảng điều hướng câu hỏi"
      className={cn(
        // Sticky cách đỉnh 5rem (top-20) để không bị header cố định của ExamShell che khuất
        'h-fit rounded-xl border border-line-subtle bg-surface-card p-4 shadow-card lg:sticky lg:top-20',
        className
      )}
    >
      {/* Chỉ hiển thị phần thông tin thí sinh khi có ít nhất tên hoặc email */}
      {(studentLabel || studentEmail) ? (
        <div className="mb-4 text-center">
          {studentLabel ? (
            <p className="m-0 truncate text-sm font-semibold text-fg-primary">{studentLabel}</p>
          ) : null}
          {studentEmail ? (
            <p className="m-0 mt-0.5 break-all text-xs text-fg-muted">{studentEmail}</p>
          ) : null}
        </div>
      ) : null}

      {/* Lưới cố định 6 cột giúp người làm bài nhìn nhanh toàn bộ tiến độ đề thi */}
      <div className="grid grid-cols-6 gap-1.5">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-label={`Câu ${index + 1}`}
            aria-pressed={item.submitted}
            data-flagged={item.flagged ? 'true' : 'false'}
            className={cn(
              'flex h-8 w-full cursor-pointer items-center justify-center rounded-[4px] border text-xs font-semibold transition-colors',
              // Lớp màu nền biểu thị trạng thái đã Submit hay chưa Submit
              item.submitted
                ? 'border-action-primary bg-action-primary text-white hover:bg-action-primary-hover'
                : 'border-line-default bg-white text-fg-primary hover:border-action-primary',
              // Lớp viền/ring màu vàng cam tách biệt để không đè mất màu nền submitted
              item.flagged && 'border-amber-400 ring-2 ring-amber-400 ring-offset-1'
            )}
          >
            {index + 1}
          </button>
        ))}
      </div>
    </aside>
  )
}
