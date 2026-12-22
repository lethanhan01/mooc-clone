// @vitest-environment jsdom
/**
 * @file TeacherApiRoomCard.test.tsx
 * @description Kiểm thử hành vi nút Giám sát / Xem kết quả theo trạng thái phòng thi trên TeacherApiRoomCard.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { TeacherApiRoomCard } from './TeacherApiRoomCard'
import type { RoomSummaryDto } from '@/types'

function makeRoom(status: RoomSummaryDto['status']): RoomSummaryDto {
  return {
    id: 42,
    roomName: 'Thi cuối kỳ Mạng máy tính',
    status,
    durationSeconds: 1800,
    totalQuestions: 20,
    participantsCount: 12,
    ownerDisplayName: 'GV A',
    mode: 'EXAM',
    startsAt: '2026-12-22T08:00:00Z',
    endsAt: '2026-12-22T09:00:00Z',
  }
}

describe('TeacherApiRoomCard monitor/results action button', () => {
  afterEach(cleanup)

  it('hides monitor, results and standalone Log buttons when room is WAITING', () => {
    render(
      <MemoryRouter>
        <TeacherApiRoomCard room={makeRoom('WAITING')} />
      </MemoryRouter>
    )
    expect(screen.queryByRole('link', { name: 'Giám sát' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Xem kết quả' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Xem điểm' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Log' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Chỉnh sửa' }).getAttribute('href')).toBe('/teacher/rooms/42/edit')
  })

  it('shows only Giám sát linking to /monitor and hides Chỉnh sửa when room is RUNNING', () => {
    render(
      <MemoryRouter>
        <TeacherApiRoomCard room={makeRoom('RUNNING')} />
      </MemoryRouter>
    )
    const link = screen.getByRole('link', { name: 'Giám sát' })
    expect(link.getAttribute('href')).toBe('/teacher/rooms/42/monitor')
    expect(screen.queryByRole('link', { name: 'Xem kết quả' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Xem điểm' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Log' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Chỉnh sửa' })).toBeNull()
  })

  it('switches to Xem kết quả linking to /monitor and hides Chỉnh sửa when room is ENDED', () => {
    render(
      <MemoryRouter>
        <TeacherApiRoomCard room={makeRoom('ENDED')} />
      </MemoryRouter>
    )
    const link = screen.getByRole('link', { name: 'Xem kết quả' })
    expect(link.getAttribute('href')).toBe('/teacher/rooms/42/monitor')
    expect(screen.queryByRole('link', { name: 'Giám sát' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Xem điểm' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Log' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Chỉnh sửa' })).toBeNull()
  })
})
