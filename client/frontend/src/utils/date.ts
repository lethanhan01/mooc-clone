function fmt(value: string | Date | null | undefined, withTime: boolean): string {
  if (!value) return 'Chưa có'
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return 'Không hợp lệ'
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d)
}

export const formatDate = (value?: string | Date | null) => fmt(value, false)
export const formatDateTime = (value?: string | Date | null) => fmt(value, true)
