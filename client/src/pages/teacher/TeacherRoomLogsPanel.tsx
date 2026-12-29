/**
 * @file TeacherRoomLogsPanel.tsx
 * @description Khối hiển thị nhật ký phòng thi dạng text thuần (`<pre>`) tích hợp trong màn hình Giám sát.
 * Tải trực tiếp luồng `server.log` từ máy chủ theo từng batch (`hasMore`) bắt đầu từ offset 0 mỗi khi mở tab
 * hoặc bấm "Cập nhật", lọc các dòng thuộc đúng `roomId`, không lưu tệp cục bộ trên máy giáo viên.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlainTextLogViewer } from '@/components/shared/PlainTextLogViewer'
import { roomService } from '@/api'
import { downloadTextFile, formatLogLineToVnTime, hasExactLogToken } from '@/utils/student-exam-log'

export interface TeacherRoomLogsPanelProps {
  roomId: number
  refreshSignal: number
}

/**
 * Panel nhật ký text thuần cho toàn bộ sự kiện thuộc phòng thi trên máy chủ.
 */
export function TeacherRoomLogsPanel({
  roomId,
  refreshSignal,
}: Readonly<TeacherRoomLogsPanelProps>) {
  const [lines, setLines] = useState<string[]>([])
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const runIdRef = useRef(0)
  const inFlightRunIdRef = useRef(0)
  const prevRefreshSignalRef = useRef(refreshSignal)

  // shortcut: tải toàn bộ server.log theo batch rồi lọc ở client, chuyển lọc roomId lên server nếu server.log lớn hơn vài chục MB
  const loadLogs = useCallback(async (targetRoomId: number, runId: number) => {
    if (!Number.isInteger(targetRoomId) || targetRoomId <= 0) return
    if (inFlightRunIdRef.current === runId) return
    inFlightRunIdRef.current = runId

    try {
      const roomToken = `roomId=${targetRoomId}`
      let cursor = 0
      const collected: string[] = []
      while (runIdRef.current === runId) {
        const res = await roomService.getRoomLogsText(targetRoomId, cursor)
        if (runIdRef.current !== runId) return

        if (typeof res.text !== 'string' || (res.count > 0 && res.text.length === 0)) {
          throw new Error('Dữ liệu nhật ký từ máy chủ không hợp lệ')
        }
        if (res.count > 0 && res.text.length > 0) {
          for (const line of res.text.split(/\r?\n/)) {
            if (line.length > 0 && hasExactLogToken(line, roomToken)) {
              collected.push(formatLogLineToVnTime(line))
            }
          }
        }
        // Dừng khi hết dữ liệu hoặc server không tăng được cursor (chặn lặp vô hạn)
        if (!res.hasMore || res.lastId <= cursor) break
        cursor = res.lastId
      }
      if (runIdRef.current !== runId) return
      collected.reverse()
      setErrorMessage(null)
      setLines(collected)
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
    setLines([])
    setErrorMessage(null)
    setIsInitialLoading(true)
    void loadLogs(roomId, nextRunId)

    return () => {
      if (runIdRef.current === nextRunId) {
        runIdRef.current = nextRunId + 1
      }
    }
  }, [roomId, loadLogs])

  // Tải lại toàn bộ log từ đầu khi giáo viên bấm nút "Cập nhật" trên header
  useEffect(() => {
    if (refreshSignal === prevRefreshSignalRef.current) return
    prevRefreshSignalRef.current = refreshSignal
    void loadLogs(roomId, runIdRef.current)
  }, [refreshSignal, roomId, loadLogs])

  const filteredLines = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? lines.filter((line) => line.toLowerCase().includes(q)) : lines
  }, [lines, query])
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
      totalCount={lines.length}
      filteredCount={filteredLines.length}
      filteredText={filteredText}
      onDownload={handleDownloadTxt}
      isLoading={isInitialLoading}
      loadingMessage="Đang tải nhật ký phòng thi..."
      errorMessage={errorMessage}
      onRetry={() => void loadLogs(roomId, runIdRef.current)}
      helperNote="Nhật ký được tải trực tiếp từ máy chủ và lọc theo phòng thi này, không lưu cục bộ trên máy giáo viên. Bấm Cập nhật ở góc trên để tải dữ liệu mới nhất."
      emptyMessage="Chưa có sự kiện nào được ghi nhận cho phòng thi này."
      noMatchMessage="Không có dòng log khớp bộ lọc."
      preTestId="room-logs-pre"
    />
  )
}
