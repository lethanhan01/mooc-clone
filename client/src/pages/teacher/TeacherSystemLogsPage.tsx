/**
 * @file TeacherSystemLogsPage.tsx
 * @route `/teacher/logs`
 *
 * Vai trò nghiệp vụ:
 * - Trang xem nhật ký kiểm toán toàn hệ thống (Audit Logs) kết hợp 3 chỉ số giám sát trạng thái Server TCP C11:
 *   (1) Socket TCP đang mở (`onlineSockets`), (2) Phiên đăng nhập hoạt động (`activeSessions`),
 *   (3) Tổng bản ghi nhật ký (`totalAuditLogs`, fallback về `auditLogs.length`).
 * - Hỗ trợ tìm kiếm lọc phía client theo người thực hiện, hành động, đối tượng (`entityType`) hoặc metadata.
 * - Lưu ý thực tế code hiện tại: trang này KHÔNG có chức năng xuất Excel `.xlsx` (chỉ có ở `TeacherRoomLogsPage` và `TeacherRoomResultsPage`).
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useAuditLogsQuery()` -> gọi `ROOM_LIST_REQ` (`type: 'audit-logs'`) lấy mảng `AuditLogResponse[]`.
 * - `useQuery(['server-stats'])` -> gọi `gatewayClient.getServerStats()` (opcode `PING`, `action: 'stats'`),
 *   tự polling mỗi `10_000 ms` (10 giây), `retry: 0` để tránh spam khi server bận/ngắt kết nối.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; thống kê server tự làm mới mỗi 10 giây, bảng log làm mới khi bấm "Làm mới".
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, RefreshCw, Activity, Users, FileText } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { gatewayClient, useAuditLogsQuery } from '@/api'
import { formatDateTime } from '@/utils/date'

/**
 * Trang nhật ký kiểm toán toàn hệ thống và bảng thống kê tài nguyên kết nối TCP Server C11.
 *
 * @param Không nhận props (tự query dữ liệu log và stats từ Server).
 * @returns Giao diện gồm header, 3 `StatCard` thống kê máy chủ TCP, ô tìm kiếm và bảng audit logs.
 *
 * Thuật toán:
 * 1. Tải danh sách audit log một lần (refresh theo nút bấm).
 * 2. Polling `getServerStats()` định kỳ 10 giây để theo dõi số socket TCP và phiên đăng nhập đang mở.
 * 3. Lọc `auditLogs` phía client không phân biệt hoa/thường theo 4 trường: `actorDisplayName`, `action`, `entityType`, `metadata`.
 */
export default function TeacherSystemLogsPage() {
  // Lấy toàn bộ bản ghi nhật ký hệ thống từ Server C11.
  const { data: auditLogs = [], isLoading, refetch } = useAuditLogsQuery()
  // Polling thông số vận hành máy chủ TCP mỗi 10 giây (tắt retry để phản hồi lỗi tức thì nếu server dừng).
  const { data: serverStats, refetch: refetchStats } = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => gatewayClient.getServerStats(),
    refetchInterval: 10_000,
    retry: 0,
  })
  // Từ khóa tìm kiếm lọc nhật ký trực tiếp ở phía client.
  const [query, setQuery] = useState('')

  // Lọc danh sách log khớp từ khóa trên một trong 4 cột thông tin (người dùng, hành động, đối tượng, metadata).
  const filtered = auditLogs.filter((log) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      Boolean(log.actorDisplayName?.toLowerCase().includes(q)) ||
      log.action.toLowerCase().includes(q) ||
      Boolean(log.entityType?.toLowerCase().includes(q)) ||
      Boolean(log.metadata?.toLowerCase().includes(q))
    )
  })

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <Heading level={1} className="text-2xl font-extrabold">
              Nhật ký kiểm toán hệ thống (Audit Logs)
            </Heading>
            <Text size="sm" tone="muted">
              Chỉ theo dõi sinh viên làm bài thi chính thức (chọn đáp án, rời tab, offline/online, nộp bài)
            </Text>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />}
            onClick={() => {
              refetch()
              refetchStats()
            }}
          >
            Làm mới
          </Button>
        </div>

        {/* 3 thẻ KPI phản ánh trạng thái tức thời của máy chủ TCP C11 (làm mới mỗi 10 giây) */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="Thống kê máy chủ TCP">
          <StatCard label="Socket TCP đang mở" value={String(serverStats?.onlineSockets ?? '—')} icon={<Activity size={20} />} />
          <StatCard label="Phiên đăng nhập hoạt động" value={String(serverStats?.activeSessions ?? '—')} icon={<Users size={20} />} />
          <StatCard label="Tổng bản ghi nhật ký" value={String(serverStats?.totalAuditLogs ?? auditLogs.length)} icon={<FileText size={20} />} />
        </section>

        <Input
          id="log-search"
          aria-label="Tìm nhật ký"
          placeholder="Tìm theo người dùng, hành động, entity..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          leftIcon={<Search size={16} />}
          className="sm:max-w-md"
        />
      </header>

      {/* Bảng hiển thị các bản ghi nhật ký kiểm toán sau khi lọc theo từ khóa */}
      <Card as="section" className="p-4 sm:p-6 bg-surface border-line-subtle shadow-card rounded-2xl overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Thời gian</TableHead>
              <TableHead>Người thực hiện</TableHead>
              <TableHead>Hành động</TableHead>
              <TableHead>Đối tượng</TableHead>
              <TableHead>IP Address</TableHead>
              <TableHead>Chi tiết metadata</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((log) => (
              <TableRow key={log.id}>
                <TableCell className="text-xs text-text-muted whitespace-nowrap">{formatDateTime(log.occurredAt)}</TableCell>
                <TableCell>
                  <p className="text-sm font-medium">{log.actorDisplayName || `User #${log.actorUserId || 'N/A'}`}</p>
                </TableCell>
                <TableCell>
                  <Badge tone="accent" size="sm">
                    {log.action}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm font-mono">
                  {log.entityType} {log.entityId ? `#${log.entityId}` : ''}
                </TableCell>
                <TableCell className="font-mono text-xs text-text-muted">{log.ipAddress || '127.0.0.1'}</TableCell>
                <TableCell className="text-sm text-text-secondary max-w-xs truncate">{log.metadata || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {filtered.length === 0 ? (
          <Text size="sm" tone="muted" className="text-center py-8">
            Không có nhật ký nào phù hợp bộ lọc
          </Text>
        ) : null}
      </Card>
    </div>
  )
}
