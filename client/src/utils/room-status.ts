import type { RoomStatus } from '@/types'

export function roomStatusLabel(status: RoomStatus): string {
  switch (status?.toLowerCase()) {
    case 'waiting': return 'Chờ mở'
    case 'running':
    case 'in_progress': return 'Đang thi'
    case 'ended':
    case 'finished': return 'Đã đóng'
    case 'cancelled': return 'Đã hủy'
    default: return status ?? ''
  }
}

export function roomStatusTone(status: RoomStatus): 'accent' | 'warning' | 'neutral' | 'danger' {
  switch (status?.toLowerCase()) {
    case 'waiting': return 'warning'
    case 'running':
    case 'in_progress': return 'accent'
    case 'cancelled': return 'danger'
    default: return 'neutral'
  }
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, seconds)
  const m = Math.floor(safe / 60)
  const s = Math.abs(safe % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatRoomDuration(seconds: number, mode?: string | null): string {
  if (mode?.toUpperCase() === 'PRACTICE' || seconds <= 0) return 'Không giới hạn'
  return formatDuration(seconds)
}
