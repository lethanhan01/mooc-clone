/**
 * @file AttemptSummaryParts.tsx
 * @description Nhóm hook và component hiển thị tóm tắt kết quả chấm tự động dùng chung
 * cho cả trang kết quả thi chính thức và trang kết quả luyện tập.
 *
 * Luồng dữ liệu:
 * - Trang kết quả nhận `AttemptResultResponse` từ API / React Query rồi truyền vào các phần tử ở đây.
 * - Hook `useClearCompletedExamSession` dọn phiên làm bài trong `useExamStore` (Zustand) khi lượt thi
 *   đã rời khỏi trạng thái `IN_PROGRESS`, tránh giữ snapshot cũ trong ổ đĩa/localStorage.
 * - `AutoGradedScoreCard` tái sử dụng `InfoRow` để trình bày thống kê số câu, đáp án đúng và điểm thang 10.
 */
import { useEffect } from 'react'
import { Card } from '@/components/ui/Card'
import { Heading, Text } from '@/components/ui/Typography'
import { useExamStore } from '@/store'
import type { AttemptResultResponse } from '@/types'

/**
 * Custom hook xóa phiên làm bài đang lưu cục bộ trong `useExamStore` khi người dùng
 * đã mở trang kết quả của một lượt thi đã kết thúc (`status !== 'IN_PROGRESS'`).
 *
 * Side-effect:
 * - Gọi `clearSession()` để xóa `activeAttemptId`, đáp án tạm, cờ đánh dấu và hàng đợi sync offline
 *   trên cả state lẫn storage bền vững (`window.gatewayApi` / `localStorage`), chỉ khi
 *   `storeAttemptId` trùng đúng `result.attemptId` để không xóa nhầm phiên thi khác đang mở.
 *
 * @param result Kết quả lượt làm bài lấy từ máy chủ (có thể `undefined` khi đang tải).
 */
export function useClearCompletedExamSession(result?: AttemptResultResponse) {
  // Chỉ subscribe đúng hai field cần thiết để hạn chế re-render không cần thiết
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const clearSession = useExamStore((s) => s.clearSession)

  useEffect(() => {
    // Chỉ dọn session khi đã có dữ liệu server xác nhận bài không còn đang làm dở
    // và đúng là lượt thi đang được lưu trong store client
    if (result && result.status !== 'IN_PROGRESS' && storeAttemptId === result.attemptId) {
      clearSession()
    }
  }, [result, storeAttemptId, clearSession])
}

/**
 * Component hiển thị một dòng thông tin dạng nhãn - giá trị (key-value) trong bảng tóm tắt kết quả.
 *
 * Bố cục responsive:
 * - Màn hình nhỏ: nhãn và giá trị xếp dọc 1 cột.
 * - Từ breakpoint `sm`: chia 2 cột (`220px` cho nhãn, phần còn lại cho giá trị).
 * - Các dòng lẻ được tô nền chìm (`odd:bg-surface-sunken`) để dễ quét mắt (zebra striping).
 *
 * @param props.label Nhãn mô tả chỉ số (ví dụ: "Tổng số câu hỏi").
 * @param props.value Giá trị chuỗi đã được định dạng sẵn để hiển thị.
 * @returns Thẻ `<p>` trình bày một hàng thông tin có đường viền dưới.
 */
export function InfoRow({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <p className="m-0 grid grid-cols-1 gap-1 border-b border-line-subtle px-3 py-3 text-sm odd:bg-surface-sunken sm:grid-cols-[220px_1fr] sm:gap-4">
      <span className="font-medium text-fg-secondary">{label}</span>
      <span className="text-fg-primary">{value}</span>
    </p>
  )
}

/**
 * Khối hiển thị số câu và điểm chấm tự động dùng chung cho kết quả thi và luyện tập.
 *
 * Các trạng thái hiển thị (render branching):
 * 1. `isLoading === true`: hiện thông báo đang tải kết quả từ máy chủ.
 * 2. `!result`: hiện trạng thái rỗng khi chưa có dữ liệu kết quả cho lượt thi.
 * 3. Có `result`: hiển thị tổng số câu, số câu đã trả lời, số câu đúng và tùy chọn
 *    dòng điểm thang 10 kèm tỷ lệ phần trăm (khi `showScoreRow` bật).
 *
 * @param props.result Dữ liệu kết quả lượt thi trả về từ server (hoặc `null`/`undefined`).
 * @param props.isLoading Cờ báo đang chờ API trả dữ liệu; mặc định `false`.
 * @param props.showScoreRow Bật/tắt hàng "Điểm số (thang 10)"; mặc định `false` để phù hợp
 *   các chế độ thi cần ẩn hoặc hiển thị điểm riêng.
 * @returns Thẻ `Card` dạng `<section>` chứa tiêu đề và các hàng thống kê.
 */
export function AutoGradedScoreCard({
  result,
  isLoading = false,
  showScoreRow = false,
}: Readonly<{
  result?: AttemptResultResponse | null
  isLoading?: boolean
  showScoreRow?: boolean
}>) {
  return (
    <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
      {/* Tiêu đề cố định của bảng thống kê kết quả chấm tự động */}
      <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
        Các câu chấm điểm tự động
      </Heading>
      {/* Nhánh 1: Đang đợi phản hồi từ server */}
      {isLoading ? (
        <Text size="sm" tone="muted" className="block p-3">
          Đang tải kết quả từ máy chủ…
        </Text>
      ) : !result ? (
        /* Nhánh 2: Không có dữ liệu kết quả (ví dụ chưa tải được hoặc lượt thi rỗng) */
        <Text size="sm" tone="muted" className="block p-3">
          Chưa có dữ liệu kết quả cho lượt thi này.
        </Text>
      ) : (
        /* Nhánh 3: Có dữ liệu kết quả đầy đủ từ server */
        <>
          {/* Chỉ hiển thị điểm thang 10 và % đúng khi trang gọi bật showScoreRow */}
          {showScoreRow ? (
            <InfoRow label="Điểm số (thang 10)" value={`${result.score10.toFixed(1)} / 10 (${result.correctPercent.toFixed(1)}%)`} />
          ) : null}
          <InfoRow label="Tổng số câu hỏi" value={String(result.totalQuestions)} />
          <InfoRow label="Tổng số câu đã trả lời" value={String(result.answeredCount)} />
          <InfoRow label="Tổng số câu trả lời đúng" value={String(result.correctCount)} />
        </>
      )}
    </Card>
  )
}
