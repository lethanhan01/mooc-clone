/**
 * @file TeacherRoomLogsPanel.tsx
 * @description Khối hiển thị nhật ký phòng thi dạng text thuần (`<pre>`) tích hợp trong màn hình Giám sát.
 * Tải tăng dần theo `afterId` (tự nối batch khi `hasMore === true`), dừng polling khi phòng `ENDED`,
 * lọc trực tiếp trên mảng chuỗi và xuất `.txt` không cần component nặng cho từng dòng.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlainTextLogViewer } from '@/components/shared/PlainTextLogViewer'
import { gatewayClient, roomService } from '@/api'
import {
  downloadTextFile,
  filterLogLines,
  LOG_FILTER_OPTIONS,
  persistTeacherRoomLogChunk,
  prependNewLogChunk,
  type LogFilterGroup,
} from './room-logs.utils'

/** Các sự kiện PUSH realtime của phòng thi kích hoạt kéo thêm log mới ngay lập tức. */
const LOG_PUSH_EVENTS = new Set([
  'ROOM_CREATED',
  'ROOM_UPDATED',
  'PARTICIPANT_JOINED',
  'STUDENT_LEFT',
  'ANSWER_PROGRESS',
  'STUDENT_SUBMITTED',
  'TAB_SWITCH',
  'ROOM_STARTED',
  'EXAM_STARTED',
  'EXAM_ENDED',
  'FORCE_SUBMIT',
  'PRESENCE_UPDATED',
])

export interface TeacherRoomLogsPanelProps {
  roomId: number
  isEnded: boolean
  refreshSignal: number
}

/**
 * Panel nhật ký text thuần cho toàn bộ sinh viên trong phòng thi.
 */
export function TeacherRoomLogsPanel({
  roomId,
  isEnded,
  refreshSignal,
}: Readonly<TeacherRoomLogsPanelProps>) {
  const [lines, setLines] = useState<string[]>([])
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<LogFilterGroup>('all')

  const lastIdRef = useRef(0)
  const runIdRef = useRef(0)
  const inFlightRunIdRef = useRef(0)
  const prevRefreshSignalRef = useRef(refreshSignal)
  const prevEndedRef = useRef(isEnded)

  const syncLogs = useCallback(async (targetRoomId: number, runId: number) => {
    if (!Number.isInteger(targetRoomId) || targetRoomId <= 0) return
    if (inFlightRunIdRef.current === runId) return
    inFlightRunIdRef.current = runId

    try {
      while (runIdRef.current === runId) {
        const prevLastId = lastIdRef.current
        const res = await roomService.getRoomLogsText(targetRoomId, prevLastId)
        if (runIdRef.current !== runId) return

        setErrorMessage(null)
        if (typeof res.text !== 'string' || (res.count > 0 && res.text.length === 0)) {
          throw new Error('Dữ liệu nhật ký từ máy chủ không hợp lệ')
        }
        if (res.count > 0) {
          persistTeacherRoomLogChunk(targetRoomId, res.text, prevLastId === 0, res.lastId)
          lastIdRef.current = Math.max(prevLastId, res.lastId)
          setLines((prev) => prependNewLogChunk(prev, res.text))
        }
        // Dừng khi hết dữ liệu hoặc server không tăng được cursor (chặn lặp vô hạn)
        if (!res.hasMore || res.lastId <= prevLastId) break
      }
    } catch (err) {
      if (runIdRef.current !== runId) return
      setErrorMessage(err instanceof Error && err.message ? err.message : 'Không thể tải nhật ký phòng thi')
    } finally {
      if (inFlightRunIdRef.current === runId) {
        inFlightRunIdRef.current = 0
      }
      if (runIdRef.current === runId) {
        setIsInitialLoading(false)
      }
    }
  }, [])

  // Reset sạch state và kéo đầy đủ log khi mở tab hoặc đổi sang phòng khác
  useEffect(() => {
    const nextRunId = runIdRef.current + 1
    runIdRef.current = nextRunId
    lastIdRef.current = 0
    setLines([])
    setErrorMessage(null)
    setIsInitialLoading(true)
    void syncLogs(roomId, nextRunId)

    return () => {
      if (runIdRef.current === nextRunId) {
        runIdRef.current = nextRunId + 1
      }
    }
  }, [roomId, syncLogs])

  // Kéo thêm phần log mới khi giáo viên bấm nút "Cập nhật" trên header
  useEffect(() => {
    if (refreshSignal === prevRefreshSignalRef.current) return
    prevRefreshSignalRef.current = refreshSignal
    void syncLogs(roomId, runIdRef.current)
  }, [refreshSignal, roomId, syncLogs])

  // Chốt 1 lượt đồng bộ cuối khi phòng chuyển từ đang thi sang ENDED (tránh sót FORCE_SUBMIT/AUTO_ZERO)
  useEffect(() => {
    const wasActive = !prevEndedRef.current
    prevEndedRef.current = isEnded
    if (wasActive && isEnded) {
      void syncLogs(roomId, runIdRef.current)
    }
  }, [isEnded, roomId, syncLogs])

  // Polling 3s + nhận PUSH realtime chỉ khi phòng chưa kết thúc
  useEffect(() => {
    if (isEnded) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void syncLogs(roomId, runIdRef.current)
    }, 3000)

    const unsub = gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }
      if (ev.roomId !== undefined && Number(ev.roomId) !== roomId) return
      if (!ev.eventType || !LOG_PUSH_EVENTS.has(ev.eventType)) return
      void syncLogs(roomId, runIdRef.current)
    })

    return () => {
      window.clearInterval(timer)
      unsub()
    }
  }, [isEnded, roomId, syncLogs])

  const filteredLines = useMemo(() => filterLogLines(lines, group, query), [lines, group, query])
  const filteredText = useMemo(() => filteredLines.join('\n'), [filteredLines])

  function handleDownloadTxt() {
    if (filteredLines.length === 0) return
    downloadTextFile(`log-phong-${roomId}.txt`, filteredText)
  }

  return (
    <PlainTextLogViewer
      sectionAriaLabel="Nhật ký phòng thi"
      searchInputId="room-logs-search"
      searchPlaceholder="Lọc theo tên SV, IP, sự kiện, chi tiết..."
      query={query}
      onQueryChange={setQuery}
      filterGroup={group}
      onFilterGroupChange={(v) => setGroup(v as LogFilterGroup)}
      filterOptions={LOG_FILTER_OPTIONS}
      totalCount={lines.length}
      filteredCount={filteredLines.length}
      filteredText={filteredText}
      onDownload={handleDownloadTxt}
      isLoading={isInitialLoading}
      loadingMessage="Đang tải nhật ký phòng thi..."
      errorMessage={errorMessage}
      onRetry={() => void syncLogs(roomId, runIdRef.current)}
      emptyMessage="Chưa có sự kiện nào được ghi nhận cho phòng thi này."
      noMatchMessage="Không có dòng log khớp bộ lọc."
      preTestId="room-logs-pre"
    />
  )
}
