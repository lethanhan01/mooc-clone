/**
 * @file StudentAttemptLogPanel.tsx
 * @description Panel hiển thị nhật ký bài làm cục bộ (.txt) của sinh viên trong trang Số liệu bài làm.
 * Tái sử dụng trực tiếp `PlainTextLogViewer` dùng chung với `TeacherRoomLogsPanel`.
 */
import { useMemo, useState } from 'react'
import { PlainTextLogViewer } from '@/components/shared/PlainTextLogViewer'
import {
  downloadTextFile,
  filterStudentLogLines,
  readStudentExamLogLines,
  STUDENT_LOG_FILTER_OPTIONS,
  type StudentLogFilterGroup,
} from '@/utils/student-exam-log'

export interface StudentAttemptLogPanelProps {
  username: string
  roomId?: number | null
  attemptId: number
  startedAt?: string | null
}

export function StudentAttemptLogPanel({
  username,
  roomId,
  attemptId,
  startedAt,
}: Readonly<StudentAttemptLogPanelProps>) {
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<StudentLogFilterGroup>('all')

  const lines = useMemo(
    () => readStudentExamLogLines(username, roomId, attemptId, startedAt),
    [username, roomId, attemptId, startedAt]
  )
  const filteredLines = useMemo(() => filterStudentLogLines(lines, group, query), [lines, group, query])
  const filteredText = useMemo(() => filteredLines.join('\n'), [filteredLines])

  function handleDownloadTxt() {
    if (filteredLines.length === 0) return
    const safeUser = username.trim() || 'student'
    const safeRoom = Number.isInteger(roomId) && (roomId ?? 0) > 0 ? Number(roomId) : 0
    downloadTextFile(`log-bai-lam-${safeUser}-room-${safeRoom}-attempt-${attemptId}.txt`, filteredText)
  }

  return (
    <PlainTextLogViewer
      sectionAriaLabel="Nhật ký bài làm sinh viên"
      searchInputId="student-attempt-logs-search"
      searchPlaceholder="Lọc theo số câu (Câu 5), mã câu (Q#12), đáp án, lỗi..."
      query={query}
      onQueryChange={setQuery}
      filterGroup={group}
      onFilterGroupChange={(v) => setGroup(v as StudentLogFilterGroup)}
      filterOptions={STUDENT_LOG_FILTER_OPTIONS}
      totalCount={lines.length}
      filteredCount={filteredLines.length}
      filteredText={filteredText}
      onDownload={handleDownloadTxt}
      helperNote="Nhật ký được lưu trực tiếp trên máy tính này trong lúc làm bài thi để đối chiếu và hỗ trợ cộng điểm khi phát sinh lỗi kết nối hoặc hệ thống không nhận câu trả lời."
      emptyMessage="Chưa có tệp nhật ký cục bộ trên máy này cho lượt thi này (có thể bạn đã làm bài trên thiết bị khác hoặc trước khi bật tính năng ghi nhật ký)."
      noMatchMessage="Không có dòng nhật ký nào khớp bộ lọc."
      preTestId="student-logs-pre"
    />
  )
}
