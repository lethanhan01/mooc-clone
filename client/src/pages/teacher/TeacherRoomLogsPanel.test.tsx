// @vitest-environment jsdom
/**
 * @file TeacherRoomLogsPanel.test.tsx
 * @description Kiểm thử component TeacherRoomLogsPanel: tải nối tiếp batch hasMore, tải tăng dần theo afterId,
 * chống chồng chéo/trộn phòng khi đổi roomId, tắt polling khi ENDED, lọc chuỗi và báo lỗi.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TeacherRoomLogsPanel } from './TeacherRoomLogsPanel'
import { resetTeacherRoomLogSyncState } from './room-logs.utils'
import type { RoomLogsTextResponse } from '@/types'

const mockGetRoomLogsText = vi.fn<(roomId: number | string, afterId?: number) => Promise<RoomLogsTextResponse>>()
let broadcastHandler: ((raw: unknown) => void) | null = null

vi.mock('@/api', () => ({
  gatewayClient: {
    onBroadcast: (cb: (raw: unknown) => void) => {
      broadcastHandler = cb
      return () => {
        if (broadcastHandler === cb) broadcastHandler = null
      }
    },
  },
  roomService: {
    getRoomLogsText: (roomId: number | string, afterId?: number) => mockGetRoomLogsText(roomId, afterId),
  },
}))

describe('TeacherRoomLogsPanel', () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
    resetTeacherRoomLogSyncState()
    delete window.gatewayApi
    vi.useRealTimers()
    mockGetRoomLogsText.mockReset()
    broadcastHandler = null
  })

  it('loads all batches sequentially when hasMore=true and renders newest-first in one <pre>', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:00:01Z] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
          '[2026-12-22T08:00:02Z] [START_EXAM] SV1 | 10.0.0.1 | -',
        ].join('\n'),
        lastId: 2,
        count: 2,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:05Z] [TAB_SWITCH] SV2 | 10.0.0.2 | count=1',
        lastId: 3,
        count: 1,
        hasMore: false,
      })

    render(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)

    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledTimes(2)
    })
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(1, 42, 0)
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(2, 42, 2)

    const pre = await screen.findByTestId('room-logs-pre')
    expect(pre.textContent).toBe(
      [
        '[2026-12-22 15:00:05] [TAB_SWITCH] SV2 | 10.0.0.2 | count=1',
        '[2026-12-22 15:00:02] [START_EXAM] SV1 | 10.0.0.1 | -',
        '[2026-12-22 15:00:01] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
      ].join('\n')
    )
    expect(screen.getByText('3/3 dòng')).toBeTruthy()
  })

  it('persists room logs to teacher role file without duplicating lines on initial vs incremental sync', async () => {
    const writeRoleLog = vi.fn(() => true)
    const appendRoleLog = vi.fn(() => true)
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      writeRoleLog,
      appendRoleLog,
      readRoleLog: vi.fn(() => null),
    }

    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:00Z] [ROOM_CREATE] Admin | 127.0.0.1 | roomId=42',
        lastId: 65,
        count: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:01:00Z] [START_EXAM] SV1 | 10.0.0.1 | roomId=42',
        lastId: 128,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={0} />)
    await screen.findByTestId('room-logs-pre')
    expect(writeRoleLog).toHaveBeenCalledTimes(1)
    expect(writeRoleLog).toHaveBeenCalledWith(
      'teacher',
      'room-42',
      '[2026-12-22T08:00:00Z] [ROOM_CREATE] Admin | 127.0.0.1 | roomId=42'
    )
    expect(appendRoleLog).not.toHaveBeenCalled()

    rerender(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={1} />)
    await waitFor(() => {
      expect(appendRoleLog).toHaveBeenCalledTimes(1)
    })
    expect(appendRoleLog).toHaveBeenCalledWith(
      'teacher',
      'room-42',
      '[2026-12-22T08:01:00Z] [START_EXAM] SV1 | 10.0.0.1 | roomId=42'
    )
  })

  it('fetches incrementally using lastId on refreshSignal and matching PUSH broadcast', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:01Z] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
        lastId: 10,
        count: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:10Z] [TAB_SWITCH] SV1 | 10.0.0.1 | count=1',
        lastId: 11,
        count: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:20Z] [SUBMIT_EXAM] SV1 | 10.0.0.1 | -',
        lastId: 12,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={0} />)
    await screen.findByTestId('room-logs-pre')

    rerender(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={1} />)
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(42, 10)
    })

    act(() => {
      broadcastHandler?.({ eventType: 'STUDENT_SUBMITTED', roomId: 42 })
    })
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(42, 11)
    })

    const pre = screen.getByTestId('room-logs-pre')
    expect(pre.textContent?.startsWith('[2026-12-22 15:00:20] [SUBMIT_EXAM]')).toBe(true)
  })

  it('prevents overlapping in-flight syncs and discards stale response when roomId changes', async () => {
    let resolveRoom42!: (v: RoomLogsTextResponse) => void
    const pendingRoom42 = new Promise<RoomLogsTextResponse>((r) => {
      resolveRoom42 = r
    })

    mockGetRoomLogsText
      .mockReturnValueOnce(pendingRoom42)
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:10:00Z] [JOIN_ROOM] Room99SV | 10.0.0.9 | -',
        lastId: 50,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    // refreshSignal while room 42 request is still in-flight must not launch an overlapping call
    rerender(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={1} />)
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    // Switching roomId resets state and starts fetching room 99
    rerender(<TeacherRoomLogsPanel roomId={99} isEnded={true} refreshSignal={1} />)
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(99, 0)
    })

    // Resolve stale room 42 promise late -> must be ignored
    await act(async () => {
      resolveRoom42({
        text: '[2026-12-22T08:00:00Z] [JOIN_ROOM] StaleRoom42 | 10.0.0.1 | -',
        lastId: 1,
        count: 1,
        hasMore: false,
      })
      await Promise.resolve()
    })

    const pre = await screen.findByTestId('room-logs-pre')
    expect(pre.textContent).toContain('Room99SV')
    expect(pre.textContent).not.toContain('StaleRoom42')
  })

  it('polls every 3s only when room is active and stops polling when isEnded=true', async () => {
    vi.useFakeTimers()
    mockGetRoomLogsText.mockResolvedValue({
      text: '[2026-12-22T08:00:01Z] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
      lastId: 5,
      count: 1,
      hasMore: false,
    })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={0} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    await act(async () => {
      vi.advanceTimersByTime(3000)
      await Promise.resolve()
    })
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(2)
    expect(mockGetRoomLogsText).toHaveBeenLastCalledWith(42, 5)

    rerender(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)
    await act(async () => {
      await Promise.resolve()
    })
    // 1 lượt chốt cuối khi chuyển sang ENDED, sau đó dừng hẳn polling
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(3)

    await act(async () => {
      vi.advanceTimersByTime(9000)
      await Promise.resolve()
    })
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(3)
  })

  it('filters lines by search input and renders error banner with retry button on failure', async () => {
    mockGetRoomLogsText
      .mockRejectedValueOnce(new Error('Mất kết nối TCP'))
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:00:01Z] [JOIN_ROOM] Nguyen An | 10.0.0.1 | -',
          '[2026-12-22T08:00:02Z] [TAB_SWITCH] Tran Binh | 10.0.0.2 | count=1',
        ].join('\n'),
        lastId: 2,
        count: 2,
        hasMore: false,
      })

    render(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Mất kết nối TCP')

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    const pre = await screen.findByTestId('room-logs-pre')
    expect(pre.textContent).toContain('Nguyen An')
    expect(pre.textContent).toContain('Tran Binh')

    fireEvent.change(screen.getByLabelText('Lọc nhanh log theo từ khóa'), { target: { value: 'binh' } })
    expect(screen.getByText('1/2 dòng')).toBeTruthy()
    expect(screen.getByTestId('room-logs-pre').textContent).toBe(
      '[2026-12-22 15:00:02] [TAB_SWITCH] Tran Binh | 10.0.0.2 | count=1'
    )
  })

  it('triggers one final incremental sync when isEnded transitions from false to true', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:01Z] [START_EXAM] SV1 | 10.0.0.1 | -',
        lastId: 10,
        count: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:30:00Z] [FORCE_SUBMIT] SV1 | 10.0.0.1 | timeout=1',
        lastId: 11,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} isEnded={false} refreshSignal={0} />)
    await screen.findByTestId('room-logs-pre')
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    rerender(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(42, 10)
    })
    expect(screen.getByTestId('room-logs-pre').textContent).toContain('[FORCE_SUBMIT]')
  })

  it('aborts with an error instead of looping when server payload omits text while count > 0', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: undefined as unknown as string,
        lastId: 5,
        count: 2,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        text: '',
        lastId: 5,
        count: 0,
        hasMore: false,
      })

    render(<TeacherRoomLogsPanel roomId={42} isEnded={true} refreshSignal={0} />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('không hợp lệ')
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)
  })
})
