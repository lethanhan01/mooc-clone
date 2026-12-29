// @vitest-environment jsdom
/**
 * @file TeacherRoomLogsPanel.test.tsx
 * @description Kiểm thử component TeacherRoomLogsPanel: tải nối tiếp batch hasMore từ offset 0,
 * tải lại sạch khi bấm Cập nhật, chống chồng chéo/trộn phòng khi đổi roomId, lọc chuỗi, báo lỗi và helperNote.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TeacherRoomLogsPanel } from './TeacherRoomLogsPanel'
import type { RoomLogsTextResponse } from '@/types'

const mockGetRoomLogsText = vi.fn<(roomId: number | string, afterId?: number) => Promise<RoomLogsTextResponse>>()

vi.mock('@/api', () => ({
  roomService: {
    getRoomLogsText: (roomId: number | string, afterId?: number) => mockGetRoomLogsText(roomId, afterId),
  },
}))

describe('TeacherRoomLogsPanel', () => {
  afterEach(() => {
    cleanup()
    mockGetRoomLogsText.mockReset()
  })

  it('loads all batches sequentially when hasMore=true, renders newest-first in one <pre> and shows helper note', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:00:01Z] [INFO] [JOIN_ROOM] userId=2 | 10.0.0.1 | roomId=42',
          '[2026-12-22T08:00:02Z] [INFO] [START_EXAM] userId=2 | 10.0.0.1 | roomId=42',
        ].join('\n'),
        lastId: 2,
        count: 2,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:05Z] [WARN] [TAB_SWITCH] userId=3 | 10.0.0.2 | roomId=42 count=1',
        lastId: 3,
        count: 1,
        hasMore: false,
      })

    render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)

    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledTimes(2)
    })
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(1, 42, 0)
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(2, 42, 2)

    const pre = await screen.findByTestId('room-logs-pre')
    expect(pre.textContent).toBe(
      [
        '[2026-12-22 15:00:05] [WARN] [TAB_SWITCH] userId=3 | 10.0.0.2 | roomId=42 count=1',
        '[2026-12-22 15:00:02] [INFO] [START_EXAM] userId=2 | 10.0.0.1 | roomId=42',
        '[2026-12-22 15:00:01] [INFO] [JOIN_ROOM] userId=2 | 10.0.0.1 | roomId=42',
      ].join('\n')
    )
    expect(screen.getByText('3/3 dòng')).toBeTruthy()
    expect(screen.getByText(/không lưu cục bộ trên máy giáo viên/i)).toBeTruthy()
  })

  it('reloads cleanly from offset 0 on refreshSignal without duplicating lines even when server.log shrinks', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:00:01Z] [INFO] [JOIN_ROOM] userId=2 | 10.0.0.1 | roomId=42',
          '[2026-12-22T08:00:10Z] [WARN] [TAB_SWITCH] userId=2 | 10.0.0.1 | roomId=42 count=1',
        ].join('\n'),
        lastId: 200,
        count: 2,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:00:20Z] [INFO] [SUBMIT_EXAM] userId=2 | 10.0.0.1 | roomId=42',
        lastId: 80,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)
    await screen.findByTestId('room-logs-pre')
    expect(screen.getByText('2/2 dòng')).toBeTruthy()

    rerender(<TeacherRoomLogsPanel roomId={42} refreshSignal={1} />)
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(2, 42, 0)
    })

    const pre = screen.getByTestId('room-logs-pre')
    expect(pre.textContent).toBe('[2026-12-22 15:00:20] [INFO] [SUBMIT_EXAM] userId=2 | 10.0.0.1 | roomId=42')
    expect(screen.getByText('1/1 dòng')).toBeTruthy()
  })

  it('prevents overlapping in-flight loads and discards stale response when roomId changes', async () => {
    let resolveRoom42!: (v: RoomLogsTextResponse) => void
    const pendingRoom42 = new Promise<RoomLogsTextResponse>((r) => {
      resolveRoom42 = r
    })

    mockGetRoomLogsText
      .mockReturnValueOnce(pendingRoom42)
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:10:00Z] [INFO] [JOIN_ROOM] Room99SV | 10.0.0.9 | roomId=99',
        lastId: 50,
        count: 1,
        hasMore: false,
      })

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    // refreshSignal while room 42 request is still in-flight must not launch an overlapping call
    rerender(<TeacherRoomLogsPanel roomId={42} refreshSignal={1} />)
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)

    // Switching roomId resets state and starts fetching room 99
    rerender(<TeacherRoomLogsPanel roomId={99} refreshSignal={1} />)
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(99, 0)
    })

    // Resolve stale room 42 promise late -> must be ignored
    await act(async () => {
      resolveRoom42({
        text: '[2026-12-22T08:00:00Z] [JOIN_ROOM] StaleRoom42 | 10.0.0.1 | roomId=42',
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

  it('filters lines by search input, retries on initial failure, and keeps existing lines if refresh fails', async () => {
    mockGetRoomLogsText
      .mockRejectedValueOnce(new Error('Mất kết nối TCP'))
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:00:01Z] [INFO] [JOIN_ROOM] Nguyen An | 10.0.0.1 | roomId=42',
          '[2026-12-22T08:00:02Z] [WARN] [TAB_SWITCH] Tran Binh | 10.0.0.2 | roomId=42 count=1',
        ].join('\n'),
        lastId: 2,
        count: 2,
        hasMore: false,
      })
      .mockRejectedValueOnce(new Error('Lỗi mạng tạm thời'))

    const { rerender } = render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Mất kết nối TCP')

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    const pre = await screen.findByTestId('room-logs-pre')
    expect(pre.textContent).toContain('Nguyen An')
    expect(pre.textContent).toContain('Tran Binh')

    fireEvent.change(screen.getByLabelText('Lọc nhanh log theo từ khóa'), { target: { value: 'binh' } })
    expect(screen.getByText('1/2 dòng')).toBeTruthy()
    expect(screen.getByTestId('room-logs-pre').textContent).toBe(
      '[2026-12-22 15:00:02] [WARN] [TAB_SWITCH] Tran Binh | 10.0.0.2 | roomId=42 count=1'
    )

    // Refresh fails -> error banner appears while previously loaded lines remain visible
    rerender(<TeacherRoomLogsPanel roomId={42} refreshSignal={1} />)
    expect((await screen.findByRole('alert')).textContent).toContain('Lỗi mạng tạm thời')
    expect(screen.getByTestId('room-logs-pre').textContent).toContain('Tran Binh')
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

    render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('không hợp lệ')
    expect(mockGetRoomLogsText).toHaveBeenCalledTimes(1)
  })

  it('splits mixed server.log batches on the client, enforces exact roomId boundary, hides group dropdown, and advances cursor', async () => {
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: [
          '[2026-12-27T16:20:00.001+07:00] [INFO] [server] [SERVER_BOOT] userId=0 | 127.0.0.1 | port=8080',
          '[2026-12-27T16:21:00.002+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1 | roomId=420 name="other-prefix"',
          '[2026-12-27T16:21:30.002+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1 | roomId=4 name="other-short"',
        ].join('\n'),
        lastId: 100,
        count: 3,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        text: [
          '[2026-12-27T16:22:00.003+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1 | roomId=42 name="thi aws"',
          '[2026-12-27T16:22:05.004+07:00] [WARN] [router] [REQ_FAIL] userId=2 seq=3 | 127.0.0.1 | op=0x05 err="Denied"',
        ].join('\n'),
        lastId: 220,
        count: 2,
        hasMore: false,
      })

    render(<TeacherRoomLogsPanel roomId={42} refreshSignal={0} />)

    const pre = await screen.findByTestId('room-logs-pre')
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(1, 42, 0)
    expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(2, 42, 100)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(pre.textContent).toBe(
      '[2026-12-27T16:22:00.003+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1 | roomId=42 name="thi aws"'
    )
  })
})
