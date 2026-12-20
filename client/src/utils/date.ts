/**
 * @file utils/date.ts
 * @description Bộ hàm tiện ích định dạng và chuyển đổi ngày giờ giữa chuẩn ISO UTC từ Server C11 và giao diện người dùng Việt Nam.
 *
 * Quy ước múi giờ trong dự án:
 * - Hiển thị cho người dùng luôn cố định theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7) nhờ `Intl.DateTimeFormat`.
 * - Ô nhập liệu HTML `<input type="datetime-local">` dùng chuỗi không kèm offset múi giờ (`YYYY-MM-DDTHH:mm`),
 *   cần chuyển đổi 2 chiều cẩn thận với chuỗi ISO 8601 UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`) khi gửi xuống Server C11.
 */

/**
 * Hàm nội bộ dùng chung để định dạng một mốc thời gian sang chuẩn tiếng Việt (`vi-VN`).
 *
 * @param value - Giá trị thời gian dạng chuỗi ISO, đối tượng `Date`, hoặc `null`/`undefined`.
 * @param withTime - Nếu `true` sẽ kèm giờ và phút (`HH:mm`); nếu `false` chỉ hiển thị ngày/tháng/năm (`DD/MM/YYYY`).
 * @returns Chuỗi ngày giờ đã định dạng, `'Chưa có'` nếu giá trị rỗng, hoặc `'Không hợp lệ'` nếu parse lỗi.
 */
function fmt(value: string | Date | null | undefined, withTime: boolean): string {
  // Trường hợp chưa có mốc thời gian (ví dụ bài chưa nộp hoặc chưa gán hạn)
  if (!value) return 'Chưa có'
  // Cho phép truyền cả object Date lẫn chuỗi thời gian từ payload server
  const d = value instanceof Date ? value : new Date(value)
  // Kiểm tra timestamp NaN khi chuỗi đầu vào sai định dạng
  if (Number.isNaN(d.getTime())) return 'Không hợp lệ'
  return new Intl.DateTimeFormat('vi-VN', {
    // Ép múi giờ Việt Nam để đồng nhất kết quả trên mọi máy tính chạy ứng dụng
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    // Chỉ bổ sung trường giờ/phút khi caller yêu cầu (`formatDateTime`)
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d)
}

/**
 * Định dạng chỉ phần ngày theo chuẩn Việt Nam (`DD/MM/YYYY`).
 *
 * @param value - Mốc thời gian cần hiển thị.
 * @returns Chuỗi ngày đã định dạng hoặc nhãn trạng thái rỗng/không hợp lệ.
 */
export const formatDate = (value?: string | Date | null) => fmt(value, false)

/**
 * Định dạng đầy đủ ngày và giờ phút theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`).
 *
 * @param value - Mốc thời gian cần hiển thị.
 * @returns Chuỗi ngày giờ đã định dạng hoặc nhãn trạng thái rỗng/không hợp lệ.
 */
export const formatDateTime = (value?: string | Date | null) => fmt(value, true)

/**
 * Chuyển một mốc thời gian (ISO UTC hoặc `Date`) sang chuỗi cục bộ `YYYY-MM-DDTHH:mm`
 * để gán trực tiếp vào `value` của thẻ `<input type="datetime-local">`.
 *
 * Lý do không dùng `toISOString().slice(0, 16)`:
 * - `toISOString()` trả về giờ UTC (lệch 7 tiếng so với Việt Nam), khiến người dùng nhìn sai giờ mở/đóng phòng thi.
 * - Hàm này lấy các thành phần giờ địa phương (`getFullYear`, `getMonth`, `getDate`, `getHours`, `getMinutes`).
 *
 * @param value - Chuỗi ISO UTC từ server hoặc đối tượng `Date`.
 * @returns Chuỗi định dạng `YYYY-MM-DDTHH:mm`, hoặc chuỗi rỗng `''` nếu đầu vào rỗng/không hợp lệ.
 */
export function toDateTimeLocalInput(value?: string | Date | null): string {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  // Helper đệm số '0' phía trước để luôn đủ 2 chữ số (ví dụ tháng 5 -> '05')
  const pad = (n: number) => String(n).padStart(2, '0')
  // Lưu ý: `getMonth()` đánh số từ 0..11 nên bắt buộc cộng thêm 1
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * Chuyển chuỗi từ thẻ `<input type="datetime-local">` (`YYYY-MM-DDTHH:mm`) sang chuỗi ISO 8601 UTC (`...Z`)
 * trước khi đóng gói gửi qua Client Native C11 lên Server C11.
 *
 * Lưu ý kỹ thuật:
 * - Theo đặc tả JavaScript, `new Date('YYYY-MM-DDTHH:mm')` (không có chữ `Z` hay offset) được diễn giải
 *   theo múi giờ địa phương của máy người dùng, sau đó `.toISOString()` tự quy đổi chuẩn xác về UTC.
 *
 * @param localValue - Giá trị thô đọc từ input `datetime-local`.
 * @returns Chuỗi ISO UTC hợp lệ hoặc `null` nếu ô rỗng hoặc ngày giờ sai cú pháp.
 */
export function fromDateTimeLocalInput(localValue: string): string | null {
  if (!localValue) return null
  const d = new Date(localValue)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}
