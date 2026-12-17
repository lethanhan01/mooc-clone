# Phân công công việc & Ánh xạ file theo chức năng

Tài liệu này phân chia công việc cho **3 thành viên (HƯNG, AN, KIÊN — mỗi người 7,5 điểm)** dựa trên mã nguồn hiện tại của dự án trên nhánh `main` (Frontend React/Vite kết nối TCP qua Gateway tới Backend thuần C + SQLite3).

---

## 0. Kiến trúc tổng quan & Hạ tầng dùng chung

### 0.1. Luồng kết nối mạng (100% không HTTP, không JSON trong code C)
`Electron Desktop UI` ([client/frontend/electron/main.cjs](client/frontend/electron/main.cjs) + [client/frontend/dist](client/frontend/vite.config.ts)) ──(IPC + `stdin`/`stdout` text khung `RPC/RES/PUSH <len>`)──> `Client Backend thuần C` ([client/backend/src/main.c](client/backend/src/main.c)) ──(TCP `socket`/`connect`/`send_all`/`recv_all` 4-byte BE + `char buf[]` tới `<IP_MAY_CHU>:8080`)──> `Server thuần C` ([server/src/main.c](server/src/main.c)) ──> `SQLite3` ([server/sql/schema.sql](server/sql/schema.sql)).

### 0.2. Các file hạ tầng dùng chung

| Tầng | File | Vai trò & Hàm/Thành phần chính |
| :--- | :--- | :--- |
| **C Server - Entry & Socket** | [server/src/main.c](server/src/main.c) | Khởi tạo socket TCP, vòng lặp `accept()` tạo `pthread` theo từng client, background timer thread gọi `auto_finish_expired_rooms()`. |
| **C Server - Framing & MsgBuf** | [server/include/protocol.h](server/include/protocol.h), [server/src/protocol.c](server/src/protocol.c), [server/include/msg_buf.h](server/include/msg_buf.h), [server/src/msg_buf.c](server/src/msg_buf.c) | Đóng khung gói tin 4-byte Big-Endian (`send_all`, `recv_all`, `send_buf`, `recv_buf`) chống dính/cắt gói TCP và parser buffer text `key=type:val` (`MsgBuf`, 199 dòng, 0% JSON). |
| **C Server - Router & Session** | [server/include/server.h](server/include/server.h), [server/include/handlers.h](server/include/handlers.h), [server/src/session.c](server/src/session.c), [server/src/router.c](server/src/router.c) | Tách riêng quản lý phiên/broadcast ([session.c](server/src/session.c): `session_save`, `session_lookup`, `session_remove`, `resolve_actor_user_locked`, `push_broadcast_all`, `handle_server_stats`) và bộ điều phối opcode ([router.c](server/src/router.c): `server_handle_client`). |
| **C Server - SQLite & Schema** | [server/include/db.h](server/include/db.h), [server/src/db.c](server/src/db.c), [server/sql/schema.sql](server/sql/schema.sql) | Mở SQLite3 (`PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, `sqlite3_busy_timeout`), chạy `schema.sql`, tự nâng cấp cột `attempt_answers.is_flagged`, cung cấp bộ helper prepared-statement (`db_query`, `db_exec`, `db_exec_insert`, `db_scalar_long`) và tiện ích UTC (`format_iso_utc`, `now_iso_utc`). |
| **C Server - Build & Test** | [server/Makefile](server/Makefile), [server/tests/test_server.c](server/tests/test_server.c) | Biên dịch GCC chuẩn C11 (`-lsqlite3 -lcrypto -pthread`) và bộ unit test C (3/3 suites PASS). |
| **Client Backend (Thuần C)** | [client/backend/Makefile](client/backend/Makefile), [client/backend/include/protocol.h](client/backend/include/protocol.h), [client/backend/include/client_agent.h](client/backend/include/client_agent.h), [client/backend/src/protocol.c](client/backend/src/protocol.c), [client/backend/src/tcp_session.c](client/backend/src/tcp_session.c), [client/backend/src/stdio_bridge.c](client/backend/src/stdio_bridge.c), [client/backend/src/main.c](client/backend/src/main.c), [client/backend/tests/test_client_backend.c](client/backend/tests/test_client_backend.c) | Tiến trình C đơn luồng `select()` (461 dòng ở 4 file `.c`, 0% `pthread`) theo chuẩn IT4062 nằm trong `client/backend/`: 1 `AgentSession` + `PendingReq[32]` + `DynBuf` dùng chung cho `rx` và `stdin`, đẩy trực tiếp lệnh qua `agent_send_async()` và chuyển tiếp `char buf[]` qua `stdin`/`stdout` với Electron (0% HTTP, 0% `cJSON`, 2/2 suites PASS). |
| **Client Desktop & Core** | [client/frontend/electron/main.cjs](client/frontend/electron/main.cjs), [client/frontend/electron/preload.cjs](client/frontend/electron/preload.cjs), [client/frontend/vite.config.ts](client/frontend/vite.config.ts), [client/frontend/src/App.tsx](client/frontend/src/App.tsx), [client/frontend/src/main.tsx](client/frontend/src/main.tsx), [client/frontend/src/services/gatewayClient.ts](client/frontend/src/services/gatewayClient.ts), [client/frontend/src/services/api.ts](client/frontend/src/services/api.ts), [client/frontend/src/hooks/queries/queryHelpers.ts](client/frontend/src/hooks/queries/queryHelpers.ts) | Electron chạy thẳng bản build `dist/index.html` (`HashRouter`) + IPC gọi `./exam_client`; khởi động React, `GATEWAY_OPCODES`, `gatewayClient` (`configureServer`, `getServerTarget`, `getServerStats`), `useInvalidatingMutation`. |
| **Client UI & Utils dùng chung** | [client/frontend/src/components/shared/PageStateCard.tsx](client/frontend/src/components/shared/PageStateCard.tsx), [client/frontend/src/components/shared/SearchFilterBar.tsx](client/frontend/src/components/shared/SearchFilterBar.tsx), [client/frontend/src/types/index.ts](client/frontend/src/types/index.ts), [client/frontend/src/lib/query-keys.ts](client/frontend/src/lib/query-keys.ts), [client/frontend/src/lib/room-status.ts](client/frontend/src/lib/room-status.ts), [client/frontend/src/lib/toast.tsx](client/frontend/src/lib/toast.tsx), [client/frontend/src/utils/csv.ts](client/frontend/src/utils/csv.ts), [client/frontend/src/utils/date.ts](client/frontend/src/utils/date.ts) | Khung trạng thái loading/empty, thanh lọc tìm kiếm, kiểu TypeScript, khóa cache, format trạng thái/thời gian, `parseCsvMatrix`, `parseStudentCsvRows`, `buildUtf8BomCsv`, `downloadCsvFile`. |

### 0.3. Tóm tắt phạm vi theo thành viên

| Thành viên | Trọng tâm phân hệ | File Backend C chính | Cụm Frontend chính |
| :--- | :--- | :--- | :--- |
| **NGƯỜI 1 — HƯNG (7,5đ)** | Tài khoản, Phân quyền, Hồ sơ, Nhập/Phân sinh viên, Log & Thống kê Socket, Lịch sử & Đồ thị | [auth_crypto.c](server/src/auth_crypto.c) (62), [auth_account.c](server/src/auth_account.c) (250), [student_admin.c](server/src/student_admin.c) (184), [log_history.c](server/src/log_history.c) (193), [auth.h](server/include/auth.h) (25) — **714 dòng** | `pages/auth/*`, `pages/profile/*`, `pages/teacher/students/*`, `pages/teacher/rooms/TeacherRoomAssignPage.tsx`, `pages/teacher/rooms/TeacherRoomLogsPage.tsx`, `pages/teacher/TeacherSystemLogsPage.tsx`, `pages/student/StudentHistory*`, `ProtectedRoute`, `Sidebar`, `StudentTaskbar`, `DashboardLayout` |
| **NGƯỜI 2 — AN (7,5đ)** | Ngân hàng câu hỏi, Câu hỏi (lọc độ khó/CĐ) & Nhập CSV, Tổng quan GV, Tạo/Sửa/Mở phòng (`PUBLIC`/`PRIVATE`), Giám sát realtime & Kết quả KPI | [bank_manager.c](server/src/bank_manager.c) (262), [question_bank.c](server/src/question_bank.c) (281), [room_manager.c](server/src/room_manager.c) (412), [room_monitor.c](server/src/room_monitor.c) (232) — **1.187 dòng** | `pages/teacher/question-banks/*`, `pages/teacher/TeacherDashboardPage.tsx`, `pages/teacher/TeacherRoomsPage.tsx`, `pages/teacher/TeacherRoomCreatePage.tsx`, `pages/teacher/TeacherRoomQuestionsPage.tsx`, `pages/teacher/TeacherRoomMonitorPage.tsx`, `pages/teacher/TeacherRoomResultsPage.tsx` |
| **NGƯỜI 3 — KIÊN (7,5đ)** | Danh sách phòng SV, Phòng chờ, Làm bài thi live (đổi ĐA, lưu cờ `is_flagged`, cảnh báo rời tab `TAB_SWITCH`, đồng bộ giờ), Nộp bài/Chấm điểm/Xem lại, Luyện tập | [exam_waiting.c](server/src/exam_waiting.c) (109), [exam_session.c](server/src/exam_session.c) (411), [exam_grading.c](server/src/exam_grading.c) (342) — **862 dòng** | `pages/student/StudentDashboardPage.tsx`, `StudentWaitingRoomPage.tsx`, `StudentLiveExamPage.tsx`, `StudentExamSummaryPage.tsx`, `StudentExamReviewPage.tsx`, `StudentPractice*`, `components/exam/*`, `components/student/*`, `stores/examStore.ts`, `layouts/ExamLayout.tsx` |

---

## 1. NGƯỜI 1 — Tài khoản, Phân quyền, Quản lý sinh viên, Log & Lịch sử thống kê (Tổng: 7,5 điểm) — HƯNG

### 1.1. Đăng ký & Đăng nhập đơn giản (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/register`, `http://localhost:5173/login`
* **Mô tả:** Đăng ký tài khoản mới (họ tên, tên đăng nhập, email, mật khẩu tối thiểu 6 ký tự, xác nhận mật khẩu), kiểm tra trùng thông tin; đăng nhập bằng tên đăng nhập hoặc email và điều hướng thẳng vào trang chính theo vai trò (`teacher` / `student`).
* **Các file xử lý:**
  * **Frontend (Pages, Routes, Layout):**
    * [client/frontend/src/pages/auth/RegisterPage.tsx](client/frontend/src/pages/auth/RegisterPage.tsx) — Form đăng ký tài khoản & kiểm tra hợp lệ đầu vào.
    * [client/frontend/src/pages/auth/LoginPage.tsx](client/frontend/src/pages/auth/LoginPage.tsx) — Form đăng nhập, cấu hình IP/Port kết nối TCP Server C (`Đổi máy chủ` -> `Kết nối TCP`) & điều hướng theo vai trò (`getHomePathForRoles`).
    * [client/frontend/src/routes/auth.routes.tsx](client/frontend/src/routes/auth.routes.tsx) — Định tuyến `/login`, `/register`.
    * [client/frontend/src/layouts/AuthLayout.tsx](client/frontend/src/layouts/AuthLayout.tsx) — Khung giao diện trang xác thực.
  * **State, Service & Types:**
    * [client/frontend/src/stores/authStore.ts](client/frontend/src/stores/authStore.ts) — Lưu trạng thái đăng nhập (`useAuthStore`, `getHomePathForRoles`, `mapAuthResponseToUser`).
    * [client/frontend/src/services/auth.service.ts](client/frontend/src/services/auth.service.ts) — Các hàm `register`, `login`, `logout`.
    * [client/frontend/src/types/auth.ts](client/frontend/src/types/auth.ts) — Kiểu dữ liệu auth request/response.
  * **Backend C & SQLite:**
    * [server/include/auth.h](server/include/auth.h), [server/src/auth_crypto.c](server/src/auth_crypto.c) & [server/src/auth_account.c](server/src/auth_account.c) — `auth_random_hex()`, `auth_hash_password()` (SHA-256 + salt OpenSSL), `auth_verify_password()`, `user_exists_locked()`, `handle_auth_register()`, `handle_auth_login()` (bao gồm `action="logout"` thu hồi token và ghi log `LOGOUT`).
    * [server/src/session.c](server/src/session.c) — Quản lý phiên token (`session_save`, `session_lookup`, `session_remove`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.2. Kiểm soát quyền truy cập theo vai trò (1,0 điểm)
* **Tab liên quan:** toàn bộ các tab `http://localhost:5173/teacher/...` và `http://localhost:5173/student/...`
* **Mô tả:** Chặn người chưa đăng nhập (đưa về `/login`), chặn truy cập chéo vai trò giữa Giáo viên và Sinh viên, và tự điều hướng trang gốc `/` về trang chính tương ứng.
* **Các file xử lý:**
  * **Frontend (Route Guard & Routing):**
    * [client/frontend/src/components/shared/protected-route/ProtectedRoute.tsx](client/frontend/src/components/shared/protected-route/ProtectedRoute.tsx) & [client/frontend/src/components/shared/protected-route/protected-route.types.ts](client/frontend/src/components/shared/protected-route/protected-route.types.ts) — Kiểm tra xác thực và `allowedRoles`.
    * [client/frontend/src/routes/AppRoutes.tsx](client/frontend/src/routes/AppRoutes.tsx) — `RoleHomeRedirect` và ghép các nhóm route.
    * [client/frontend/src/routes/teacher.routes.tsx](client/frontend/src/routes/teacher.routes.tsx) — Nhóm route bọc `allowedRoles={['teacher']}`.
    * [client/frontend/src/routes/student.routes.tsx](client/frontend/src/routes/student.routes.tsx) — Nhóm route bọc `allowedRoles={['student']}` (`studentDashboardRoutes`, `studentExamRoutes`).
  * **Backend C:**
    * [server/src/session.c](server/src/session.c) & [server/src/router.c](server/src/router.c) — `resolve_actor_user_locked()`, kiểm tra token và vai trò ở tầng server trước khi gọi handler.

### 1.3. Quản lý hồ sơ cá nhân & Đổi mật khẩu (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/profile`
* **Mô tả:** Xem thông tin tài khoản và vai trò; chỉnh sửa họ tên hiển thị và email; riêng Sinh viên có mục đổi mật khẩu (kiểm tra mật khẩu cũ), Giáo viên không có mục đổi mật khẩu tại trang này.
* **Các file xử lý:**
  * **Frontend (Pages & Routes):**
    * [client/frontend/src/pages/profile/ProfilePage.tsx](client/frontend/src/pages/profile/ProfilePage.tsx) — Hiển thị vai trò, chỉnh sửa `fullName` & `email`, chỉ render phần đổi mật khẩu khi không phải giáo viên.
    * [client/frontend/src/pages/profile/StudentPasswordChangeSection.tsx](client/frontend/src/pages/profile/StudentPasswordChangeSection.tsx) — Form đổi mật khẩu cho Sinh viên.
    * [client/frontend/src/routes/profile.routes.tsx](client/frontend/src/routes/profile.routes.tsx) — Định tuyến `/profile`.
  * **Service:**
    * [client/frontend/src/services/auth.service.ts](client/frontend/src/services/auth.service.ts) — `getCurrentUser`, `updateProfile`, `changePassword`.
  * **Backend C & SQLite:**
    * [server/src/auth_account.c](server/src/auth_account.c) — `handle_auth_login()` xử lý `action="me"`, `action="update-profile"`, `action="change-password"`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.4. Nhập danh sách sinh viên hàng loạt (0,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/students/import`
* **Mô tả:** Thêm thủ công từng tài khoản sinh viên (kiểm tra trùng MSSV/username, email) và dán CSV (`username,fullName,email`) để tạo nhanh nhiều sinh viên cùng lúc.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/frontend/src/pages/teacher/students/TeacherStudentsImportPage.tsx](client/frontend/src/pages/teacher/students/TeacherStudentsImportPage.tsx) — Form thêm thủ công, vùng dán CSV + xem trước và danh sách sinh viên.
    * [client/frontend/src/utils/csv.ts](client/frontend/src/utils/csv.ts) — `parseCsvMatrix`.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useStudentAdminQueries.ts](client/frontend/src/hooks/queries/useStudentAdminQueries.ts) — `useStudentsListQuery`, `useImportStudentsMutation`, `useDeleteStudentMutation`.
    * [client/frontend/src/services/studentAdmin.service.ts](client/frontend/src/services/studentAdmin.service.ts) — `listStudents`, `importStudents`, `deleteStudent`.
  * **Backend C & SQLite:**
    * [server/src/student_admin.c](server/src/student_admin.c) — `handle_student_admin()` (`list`, `import` hàng loạt, `delete`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.5. Phân danh sách sinh viên vào phòng thi (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/assign`
* **Mô tả:** Tìm kiếm sinh viên theo tên/MSSV để gán vào phòng thi, dán nhanh CSV thí sinh riêng cho từng phòng, và xóa sinh viên khỏi danh sách phân công.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/frontend/src/pages/teacher/rooms/TeacherRoomAssignPage.tsx](client/frontend/src/pages/teacher/rooms/TeacherRoomAssignPage.tsx) — Tìm kiếm SV, gán chọn/bỏ gán và nhập CSV thí sinh theo phòng (`parseAssigneeCsv`).
    * [client/frontend/src/utils/csv.ts](client/frontend/src/utils/csv.ts) — `parseCsvMatrix`.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomDetailQuery`, `useAssignRoomStudentsMutation`, `useImportAssignRoomMutation`.
    * [client/frontend/src/hooks/queries/useStudentAdminQueries.ts](client/frontend/src/hooks/queries/useStudentAdminQueries.ts) — `useStudentsListQuery`, `useDeleteStudentMutation`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `assignStudentsToRoom`, `importAssignStudentsToRoom`.
  * **Backend C & SQLite:**
    * [server/src/student_admin.c](server/src/student_admin.c) — `handle_student_admin()` (xử lý trực tiếp `assign` / `assign-room` và `import-assign` / `import-room-csv`).
    * [server/src/router.c](server/src/router.c) — Điều phối `OP_ROOM_ADMIN_REQ` (`assign` / `import-assign`) trực tiếp vào `handle_student_admin()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `room_members`, `exam_rooms`, `users`.

### 1.6. Ghi log hoạt động & Nhật ký hệ thống (1,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/logs`, `http://localhost:5173/teacher/rooms/:roomId/logs`
* **Mô tả:** Tự động ghi các thao tác quan trọng kèm người thực hiện và thời gian; xem, tìm kiếm và làm mới nhật ký toàn hệ thống cũng như nhật ký riêng trong từng phòng thi.
* **Các file xử lý:**
  * **Frontend:**
    * [client/frontend/src/pages/teacher/TeacherSystemLogsPage.tsx](client/frontend/src/pages/teacher/TeacherSystemLogsPage.tsx) — Bảng nhật ký kiểm toán toàn hệ thống, ô tìm kiếm, nút làm mới và 3 thẻ `StatCard` thống kê socket/phiên/log trực tiếp từ `gatewayClient.getServerStats()`.
    * [client/frontend/src/pages/teacher/rooms/TeacherRoomLogsPage.tsx](client/frontend/src/pages/teacher/rooms/TeacherRoomLogsPage.tsx) — Nhật ký hoạt động chi tiết theo từng phòng thi (polling cập nhật).
  * **Hooks, Service & Types:**
    * [client/frontend/src/hooks/queries/useAuditLogsQuery.ts](client/frontend/src/hooks/queries/useAuditLogsQuery.ts) — `useAuditLogsQuery`.
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomLogsQuery`.
    * [client/frontend/src/services/audit.service.ts](client/frontend/src/services/audit.service.ts) — `getLogs`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `getRoomLogs`.
    * [client/frontend/src/types/audit.ts](client/frontend/src/types/audit.ts).
  * **Backend C & SQLite:**
    * [server/src/log_history.c](server/src/log_history.c) — `log_activity_locked()`, `log_activity()`, `handle_get_audit_logs()` (hỗ trợ cả log toàn hệ thống và log theo từng phòng).
    * [server/src/session.c](server/src/session.c) & [server/src/router.c](server/src/router.c) — Điều phối `OP_ROOM_ADMIN_REQ` (`action="logs"`) / `OP_ROOM_LIST_REQ` (`type="audit-logs"`) vào `handle_get_audit_logs()`, và `OP_PING` (`action="stats"`) vào `handle_server_stats()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `audit_logs`.

### 1.7. Lưu trữ thông tin bài thi, Lịch sử & Đồ thị thống kê (0,5 điểm)
* **Tab liên quan:** `http://localhost:5173/student/history`
* **Mô tả:** Lưu trữ lịch sử thi chính thức và luyện tập của sinh viên; lọc theo môn học; tính thống kê tổng hợp (số bài làm, điểm TB, số bài đạt, điểm cao nhất) và vẽ biểu đồ tiến bộ theo thời gian + điểm TB theo từng môn.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/frontend/src/pages/student/StudentHistoryPage.tsx](client/frontend/src/pages/student/StudentHistoryPage.tsx) — Trang lịch sử, bộ lọc theo môn và các thẻ `StatCard`.
    * [client/frontend/src/pages/student/StudentHistoryCharts.tsx](client/frontend/src/pages/student/StudentHistoryCharts.tsx) & [client/frontend/src/pages/student/StudentHistoryChartTooltips.tsx](client/frontend/src/pages/student/StudentHistoryChartTooltips.tsx) — Vẽ `AreaChart` (tiến bộ theo thời gian) và `BarChart` (điểm TB theo môn) bằng `recharts`.
    * [client/frontend/src/pages/student/StudentHistoryTable.tsx](client/frontend/src/pages/student/StudentHistoryTable.tsx) — Bảng danh sách các lần làm bài & liên kết xem lại/chi tiết.
    * [client/frontend/src/pages/student/student-history.utils.ts](client/frontend/src/pages/student/student-history.utils.ts) — `computeHistorySummary`, `buildChronologicalChartData`, `buildSubjectAverageChartData`, `extractAvailableSubjects`, `filterAttemptsBySubject`.
  * **Hooks, Service & Types:**
    * [client/frontend/src/hooks/queries/useAttemptsQuery.ts](client/frontend/src/hooks/queries/useAttemptsQuery.ts) — `useMyAttemptsQuery`.
    * [client/frontend/src/services/attempt.service.ts](client/frontend/src/services/attempt.service.ts) — `getMyAttempts`.
    * [client/frontend/src/types/attempt.ts](client/frontend/src/types/attempt.ts).
  * **Backend C & SQLite:**
    * [server/src/log_history.c](server/src/log_history.c) — `handle_get_my_attempts()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `exam_rooms`, `subjects`.

### 1.8. Giao diện đồ họa — Tài khoản, Hồ sơ, Sinh viên, Nhật ký, Lịch sử & Khung điều hướng chung (1,0 điểm)
* **Các file xử lý (Tiếng Việt, Responsive máy tính & điện thoại):**
  * **Khung điều hướng & Layout chung:**
    * [client/frontend/src/layouts/DashboardLayout.tsx](client/frontend/src/layouts/DashboardLayout.tsx) — Tự chuyển đổi khung `Sidebar` (Giáo viên) và `StudentTaskbar` (Sinh viên).
    * [client/frontend/src/components/shared/sidebar/Sidebar.tsx](client/frontend/src/components/shared/sidebar/Sidebar.tsx), [client/frontend/src/components/shared/sidebar/sidebar.config.tsx](client/frontend/src/components/shared/sidebar/sidebar.config.tsx) (`getMoocNavSections`), [client/frontend/src/components/shared/sidebar/SidebarNav.tsx](client/frontend/src/components/shared/sidebar/SidebarNav.tsx), [client/frontend/src/components/shared/sidebar/SidebarSection.tsx](client/frontend/src/components/shared/sidebar/SidebarSection.tsx), [client/frontend/src/components/shared/sidebar/SidebarItem.tsx](client/frontend/src/components/shared/sidebar/SidebarItem.tsx), [client/frontend/src/components/shared/sidebar/sidebar.types.ts](client/frontend/src/components/shared/sidebar/sidebar.types.ts).
    * [client/frontend/src/components/shared/topbar/StudentTaskbar.tsx](client/frontend/src/components/shared/topbar/StudentTaskbar.tsx), [client/frontend/src/components/shared/topbar/Topbar.tsx](client/frontend/src/components/shared/topbar/Topbar.tsx), [client/frontend/src/components/shared/topbar/TopbarAvatarDropdown.tsx](client/frontend/src/components/shared/topbar/TopbarAvatarDropdown.tsx), [client/frontend/src/components/shared/topbar/topbar.types.ts](client/frontend/src/components/shared/topbar/topbar.types.ts).
    * [client/frontend/src/components/layouts/AnalyticsPanel.tsx](client/frontend/src/components/layouts/AnalyticsPanel.tsx), [client/frontend/src/components/layouts/DashboardGrid.tsx](client/frontend/src/components/layouts/DashboardGrid.tsx), [client/frontend/src/components/layouts/SplitPane.tsx](client/frontend/src/components/layouts/SplitPane.tsx).
  * **UI & Styling phần Người 1:**
    * [client/frontend/src/pages/auth/LoginPage.tsx](client/frontend/src/pages/auth/LoginPage.tsx), [client/frontend/src/pages/auth/RegisterPage.tsx](client/frontend/src/pages/auth/RegisterPage.tsx), [client/frontend/src/pages/profile/ProfilePage.tsx](client/frontend/src/pages/profile/ProfilePage.tsx), [client/frontend/src/pages/teacher/students/TeacherStudentsImportPage.tsx](client/frontend/src/pages/teacher/students/TeacherStudentsImportPage.tsx), [client/frontend/src/pages/teacher/rooms/TeacherRoomAssignPage.tsx](client/frontend/src/pages/teacher/rooms/TeacherRoomAssignPage.tsx), [client/frontend/src/pages/teacher/TeacherSystemLogsPage.tsx](client/frontend/src/pages/teacher/TeacherSystemLogsPage.tsx), [client/frontend/src/pages/teacher/rooms/TeacherRoomLogsPage.tsx](client/frontend/src/pages/teacher/rooms/TeacherRoomLogsPage.tsx), [client/frontend/src/pages/student/StudentHistoryPage.tsx](client/frontend/src/pages/student/StudentHistoryPage.tsx).
    * [client/frontend/src/styles/globals.css](client/frontend/src/styles/globals.css), [client/frontend/src/styles/theme.css](client/frontend/src/styles/theme.css), [client/frontend/src/styles/tokens.css](client/frontend/src/styles/tokens.css), [client/frontend/src/styles/token-values.ts](client/frontend/src/styles/token-values.ts).

---

## 2. NGƯỜI 2 — Quản lý ngân hàng đề & Quản lý, giám sát phòng thi (Tổng: 7,5 điểm) — AN

### 2.1. Quản lý ngân hàng đề (bao gồm phân loại độ khó, chủ đề & nhập CSV) (2,0 điểm)
* **Tab liên quan:**
  * `http://localhost:5173/teacher/question-banks`
  * `http://localhost:5173/teacher/question-banks/:bankId`
  * `http://localhost:5173/teacher/question-banks/:bankId/questions/new`
  * `http://localhost:5173/teacher/question-banks/:bankId/questions/:questionId`
  * `http://localhost:5173/teacher/question-banks/:bankId/import`
* **Mô tả:** Tạo mới, nhân bản, sửa tên/môn học, xóa bộ đề và lọc theo môn; thêm/sửa/xóa câu hỏi 1 hoặc nhiều đáp án đúng (tự nhận diện khi chọn nhiều đáp án đúng); gắn độ khó (`EASY / MEDIUM / HARD`) & nhiều chủ đề; tìm/lọc câu hỏi theo từ khóa, chủ đề, độ khó, đáp án; nạp hàng loạt CSV có xem trước số lượng câu.
* **Các file xử lý:**
  * **Frontend (Pages, Components & Utils):**
    * [client/frontend/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx) — Danh sách bộ đề, lọc môn, tạo mới, nhân bản, xóa bộ đề.
    * [client/frontend/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx) — Chi tiết bộ đề, sửa tên/môn học, tìm kiếm từ khóa + bộ lọc dropdown theo **độ khó & chủ đề**, xóa câu hỏi.
    * [client/frontend/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx) — Trang thêm câu hỏi (dùng [QuestionEditorForm.tsx](client/frontend/src/pages/teacher/question-banks/QuestionEditorForm.tsx)).
    * [client/frontend/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx) — Trang sửa câu hỏi (dùng [QuestionEditorForm.tsx](client/frontend/src/pages/teacher/question-banks/QuestionEditorForm.tsx)).
    * [client/frontend/src/pages/teacher/question-banks/QuestionEditorForm.tsx](client/frontend/src/pages/teacher/question-banks/QuestionEditorForm.tsx) — Form tạo/sửa câu hỏi dùng chung (kế thừa chung 1 giao diện & validation).
    * [client/frontend/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx](client/frontend/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx) — Nhập 4 đáp án A/B/C/D và tích 1 hoặc nhiều đáp án đúng.
    * [client/frontend/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx](client/frontend/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx) — Gắn và thêm mới nhiều chủ đề cho câu hỏi.
    * [client/frontend/src/pages/teacher/question-banks/question-editor.utils.ts](client/frontend/src/pages/teacher/question-banks/question-editor.utils.ts) — Helpers tự nâng loại câu hỏi sang multi-choice & kiểm tra form.
    * [client/frontend/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx) — Dán CSV (`content,A,B,C,D,answer,difficulty,topic`), xem trước bảng & số câu trước khi lưu.
    * [client/frontend/src/utils/csv.ts](client/frontend/src/utils/csv.ts) — `parseCsvMatrix`.
  * **Hooks, Service & Types:**
    * [client/frontend/src/hooks/queries/useAcademicQueries.ts](client/frontend/src/hooks/queries/useAcademicQueries.ts) — `useAcademicCatalogQuery`, `useBanksListQuery`, `useBankDetailQuery`, `useCreateBankMutation`, `useUpdateBankMutation`, `useCloneBankMutation`, `useDeleteBankMutation`, `useUpdateSubjectMutation`, `useImportBankQuestionsMutation`.
    * [client/frontend/src/hooks/queries/useQuestionsQuery.ts](client/frontend/src/hooks/queries/useQuestionsQuery.ts) — `useQuestionsListQuery`, `useQuestionsByBankQuery`, `useQuestionDetailQuery`, `useCreateQuestionMutation`, `useUpdateQuestionMutation`, `useDeleteQuestionMutation`.
    * [client/frontend/src/services/academic.service.ts](client/frontend/src/services/academic.service.ts) — `getCatalog`, `getBanks`, `getBankDetail`, `createBank`, `updateBank`, `cloneBank`, `deleteBank`, `updateSubject`, `importQuestionsToBank`.
    * [client/frontend/src/services/question.service.ts](client/frontend/src/services/question.service.ts) — `getQuestions`, `getQuestionsByBank`, `getQuestionById`, `createQuestion`, `updateQuestion`, `deleteQuestion`.
    * [client/frontend/src/types/question.ts](client/frontend/src/types/question.ts).
  * **Backend C & SQLite:**
    * [server/src/bank_manager.c](server/src/bank_manager.c) — `handle_bank_list()`, `handle_bank_mutate()` (tạo/sửa/xóa/nhân bản bộ đề).
    * [server/src/question_bank.c](server/src/question_bank.c) — `list_bank_questions_locked()`, `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`, `handle_question_import()` (CSV).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `semesters`, `subjects`, `question_banks`, `questions`, `question_options`.

### 2.2. Tổng quan giáo viên, Xem danh sách & Tạo/Sửa phòng thi (2,0 điểm)
* **Tab liên quan:**
  * `http://localhost:5173/teacher/dashboard`
  * `http://localhost:5173/teacher/rooms`
  * `http://localhost:5173/teacher/rooms/create`
  * `http://localhost:5173/teacher/rooms/:roomId/edit`
* **Mô tả:** Màn hình tổng quan theo kỳ học (số môn, bộ câu hỏi, phòng thi); xem danh sách phòng thi, tìm theo tên/mã/chủ phòng và lọc theo trạng thái; tạo mới một hoặc nhiều phòng thi, chỉnh sửa cấu hình hoặc xóa phòng thi.
* **Các file xử lý:**
  * **Frontend:**
    * [client/frontend/src/pages/teacher/TeacherDashboardPage.tsx](client/frontend/src/pages/teacher/TeacherDashboardPage.tsx) — Tổng quan theo kỳ học, đếm môn/bộ đề/phòng và danh sách môn học.
    * [client/frontend/src/pages/teacher/TeacherRoomsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomsPage.tsx) — Danh sách phòng thi, lọc `Tất cả / Chờ thi / Đang thi / Đã kết thúc`, tìm kiếm theo tên/mã/chủ phòng.
    * [client/frontend/src/pages/teacher/rooms/TeacherApiRoomCard.tsx](client/frontend/src/pages/teacher/rooms/TeacherApiRoomCard.tsx) — Thẻ hiển thị từng phòng thi & các nút thao tác nhanh.
    * [client/frontend/src/pages/teacher/TeacherRoomCreatePage.tsx](client/frontend/src/pages/teacher/TeacherRoomCreatePage.tsx) — Form tạo mới 1 hoặc nhiều phòng, sửa cấu hình, xóa phòng (môn, bộ đề, chế độ, **quyền hiển thị `PUBLIC`/`PRIVATE`**, sức chứa, thời lượng, giờ mở/đóng).
  * **Hooks, Service & Types:**
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomsListQuery`, `useRoomDetailQuery`, `useCreateRoomMutation`, `useUpdateRoomMutation`, `useDeleteRoomMutation`.
    * [client/frontend/src/hooks/queries/useAcademicQueries.ts](client/frontend/src/hooks/queries/useAcademicQueries.ts) — `useAcademicCatalogQuery`, `useBanksListQuery`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `getRooms`, `getRoomDetail`, `createRoom`, `updateRoom`, `deleteRoom`.
    * [client/frontend/src/types/room.ts](client/frontend/src/types/room.ts).
  * **Backend C & SQLite:**
    * [server/src/room_manager.c](server/src/room_manager.c) — `handle_room_list()` (lọc ẩn phòng `PRIVATE` với SV chưa gán), `handle_room_create_or_update()` (hỗ trợ `openAt`/`closeAt`/`visibility`), `lazy_evaluate_room_locked()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `subjects`, `question_banks`, `semesters`.

### 2.3. Gán câu hỏi cho phòng thi & Mở phòng thi (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/questions`
* **Mô tả:** Lọc câu hỏi theo chủ đề của phòng, thêm nhanh/sửa/xóa câu hỏi gắn với phòng thi và bấm bắt đầu mở phòng thi trực tiếp.
* **Các file xử lý:**
  * **Frontend:**
    * [client/frontend/src/pages/teacher/TeacherRoomQuestionsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomQuestionsPage.tsx) — Quản lý câu hỏi thuộc phòng theo chủ đề & nút mở phòng thi.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomDetailQuery`, `useStartRoomMutation`.
    * [client/frontend/src/hooks/queries/useQuestionsQuery.ts](client/frontend/src/hooks/queries/useQuestionsQuery.ts) — `useQuestionsListQuery`, `useCreateQuestionMutation`, `useDeleteQuestionMutation`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `startRoom`.
  * **Backend C & SQLite:**
    * [server/src/room_monitor.c](server/src/room_monitor.c) — `handle_room_start()` (chuyển trạng thái mở phòng & gửi broadcast `EXAM_STARTED` qua `push_broadcast_all`).
    * [server/src/question_bank.c](server/src/question_bank.c) — `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `questions`, `question_options`.

### 2.4. Giám sát phòng thi & Xem kết quả phòng thi (1,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/monitor`, `http://localhost:5173/teacher/rooms/:roomId/results`
* **Mô tả:** Theo dõi trực tiếp trạng thái phòng thi, danh sách thí sinh đã vào, thời gian làm bài còn lại theo đồng hồ máy chủ và kết thúc phòng sớm; xem bảng tổng hợp kết quả thí sinh và xuất file CSV.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/frontend/src/pages/teacher/TeacherRoomMonitorPage.tsx](client/frontend/src/pages/teacher/TeacherRoomMonitorPage.tsx) — Theo dõi trạng thái phòng realtime qua TCP Push (`PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`), hiển thị bảng `monitorRows` (tiến độ câu, cảnh báo rời tab, điểm), đồng hồ đếm ngược đồng bộ `serverNow`/`endsAt`, kết thúc phòng sớm.
    * [client/frontend/src/pages/teacher/TeacherRoomResultsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomResultsPage.tsx) — 4 thẻ thống kê KPI (`StatCard`: số đã nộp, điểm TB, điểm cao nhất, tỉ lệ đạt), bảng tổng hợp kết quả từng thí sinh và xuất CSV UTF-8 BOM.
    * [client/frontend/src/utils/csv.ts](client/frontend/src/utils/csv.ts) — `buildUtf8BomCsv`, `downloadCsvFile`.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomDetailQuery`, `useFinishRoomMutation`, `useRoomResultsQuery`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `finishRoom`, `getRoomResults`.
  * **Backend C & SQLite:**
    * [server/src/room_monitor.c](server/src/room_monitor.c) — `handle_room_finish()`, `finish_room_by_code_locked()`, `auto_finish_expired_rooms()`, `handle_room_results()` (phát broadcast `EXAM_ENDED` và `FORCE_SUBMIT` khi đóng/hết giờ).
    * [server/src/room_manager.c](server/src/room_manager.c) — `handle_room_list()` trả `monitorRows` chi tiết trạng thái, tiến độ, điểm và `tabSwitchCount` từng thí sinh.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `room_members`, `exam_attempts`, `users`.

### 2.5. Giao diện đồ họa — Ngân hàng đề & Quản lý phòng thi giáo viên (1,0 điểm)
* **Các file xử lý (Tiếng Việt, hộp thoại xác nhận, chọn ngày giờ, thông báo thao tác):**
  * Cụm trang quản lý ngân hàng đề: [TeacherQuestionBanksPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx), [TeacherQuestionBankDetailPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx), [TeacherQuestionFormPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx), [TeacherQuestionEditPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx), [TeacherQuestionImportPage.tsx](client/frontend/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx), [QuestionOptionsFieldset.tsx](client/frontend/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx), [QuestionTopicFieldset.tsx](client/frontend/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx).
  * Cụm trang quản lý phòng thi: [TeacherDashboardPage.tsx](client/frontend/src/pages/teacher/TeacherDashboardPage.tsx), [TeacherRoomsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomsPage.tsx), [TeacherApiRoomCard.tsx](client/frontend/src/pages/teacher/rooms/TeacherApiRoomCard.tsx), [TeacherRoomCreatePage.tsx](client/frontend/src/pages/teacher/TeacherRoomCreatePage.tsx), [TeacherRoomQuestionsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomQuestionsPage.tsx), [TeacherRoomMonitorPage.tsx](client/frontend/src/pages/teacher/TeacherRoomMonitorPage.tsx), [TeacherRoomResultsPage.tsx](client/frontend/src/pages/teacher/TeacherRoomResultsPage.tsx).
  * Thông báo & UI overlay: [client/frontend/src/lib/toast.tsx](client/frontend/src/lib/toast.tsx), [client/frontend/src/routes/teacher.routes.tsx](client/frontend/src/routes/teacher.routes.tsx).

---

## 3. NGƯỜI 3 — Luồng thi trực tiếp, Chấm điểm & Chế độ luyện tập (Tổng: 7,5 điểm) — KIÊN

### 3.1. Xem danh sách phòng được phân & Tham gia phòng chờ thi (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/dashboard`, `http://localhost:5173/student/rooms/:roomId/waiting`
* **Mô tả:** Hiển thị danh sách phòng thi được phân cho sinh viên kèm trạng thái; vào hoặc rời phòng chờ, xem quy chế, thời lượng, số câu hỏi, lắng nghe push event mở phòng và bấm bắt đầu làm bài khi giáo viên mở thi.
* **Các file xử lý:**
  * **Frontend (Pages & Components):**
    * [client/frontend/src/pages/student/StudentDashboardPage.tsx](client/frontend/src/pages/student/StudentDashboardPage.tsx) — Danh sách phòng thi của sinh viên kèm trạng thái (`roomStatusLabel`).
    * [client/frontend/src/pages/student/StudentWaitingRoomPage.tsx](client/frontend/src/pages/student/StudentWaitingRoomPage.tsx) — Phòng chờ thi, nghe sự kiện `EXAM_STARTED` / `ROOM_OPENED` qua `gatewayClient.onBroadcast`, nút vào/rời phòng và bắt đầu thi.
    * [client/frontend/src/components/student/CourseCard.tsx](client/frontend/src/components/student/CourseCard.tsx) — Thẻ hiển thị phòng thi / môn học.
    * [client/frontend/src/components/student/InfoNoticeBanner.tsx](client/frontend/src/components/student/InfoNoticeBanner.tsx) — Khung quy chế/thông báo phòng chờ.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useRoomsQuery.ts](client/frontend/src/hooks/queries/useRoomsQuery.ts) — `useRoomsListQuery`, `useRoomDetailQuery`, `useJoinRoomMutation`, `useLeaveRoomMutation`, `computeAdaptiveRoomPollingInterval`.
    * [client/frontend/src/hooks/queries/useAttemptsQuery.ts](client/frontend/src/hooks/queries/useAttemptsQuery.ts) — `useStartAttemptMutation`.
    * [client/frontend/src/services/room.service.ts](client/frontend/src/services/room.service.ts) — `getRooms`, `getRoomDetail`, `joinRoom`, `leaveRoom`.
    * [client/frontend/src/services/gatewayClient.ts](client/frontend/src/services/gatewayClient.ts) — `onBroadcast`.
  * **Backend C & SQLite:**
    * [server/src/exam_waiting.c](server/src/exam_waiting.c) — `handle_room_join_or_leave()` (chặn phòng `PRIVATE` chưa phân công, vào/rời phòng chờ, phát `PARTICIPANT_JOINED` và `STUDENT_LEFT`).
    * [server/src/exam_session.c](server/src/exam_session.c) — `handle_attempt_start()`.
    * [server/src/room_manager.c](server/src/room_manager.c) — `handle_room_list()` (lấy danh sách & chi tiết phòng).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `room_members`, `exam_attempts`.

### 3.2. Bắt đầu bài thi & Thay đổi phương án trả lời trước đó (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/rooms/:roomId/exam`
* **Mô tả:** Bắt đầu lượt thi theo mã phòng; hiển thị câu hỏi và đồng hồ đếm ngược đồng bộ theo giờ máy chủ; di chuyển nhanh giữa các câu (chưa làm / đã làm / gắn cờ), chọn đáp án và đổi lại đáp án trước đó với tự động lưu về máy chủ.
* **Các file xử lý:**
  * **Frontend (Pages, Components & Store):**
    * [client/frontend/src/pages/student/StudentLiveExamPage.tsx](client/frontend/src/pages/student/StudentLiveExamPage.tsx) — Phiên thi trực tuyến đồng bộ đồng hồ máy chủ, bắt sự kiện rời tab (`visibilitychange` -> `reportTabSwitch`) & lắng nghe `FORCE_SUBMIT`/`EXAM_ENDED` (dùng khung [ExamRunner.tsx](client/frontend/src/components/exam/ExamRunner.tsx)).
    * [client/frontend/src/components/exam/ExamRunner.tsx](client/frontend/src/components/exam/ExamRunner.tsx) — Engine làm bài dùng chung cho cả Thi trực tuyến & Luyện tập (đồng bộ gắn cờ `attemptService.toggleFlag`).
    * [client/frontend/src/components/exam/ExamShell.tsx](client/frontend/src/components/exam/ExamShell.tsx) — Khung giao diện phòng thi (header đếm ngược, nút nộp bài, vùng điều hướng).
    * [client/frontend/src/components/exam/QuestionNavigator.tsx](client/frontend/src/components/exam/QuestionNavigator.tsx) — Bảng số thứ tự câu hỏi hiển thị trạng thái chưa làm / đã làm / gắn cờ.
    * [client/frontend/src/components/exam/QuestionRenderer.tsx](client/frontend/src/components/exam/QuestionRenderer.tsx) — Hiển thị câu hỏi `SINGLE`, `MULTI`, `FILL`.
    * [client/frontend/src/components/exam/exam-session.utils.ts](client/frontend/src/components/exam/exam-session.utils.ts) — `extractInitialAnswersFromAttempt` (khôi phục cả `initialFlags`), `isQuestionAnswered`, `normalizeQuestionType`.
    * [client/frontend/src/stores/examStore.ts](client/frontend/src/stores/examStore.ts) — `useExamStore`, `computeRemainingSecondsFromClockOffset`, `startSession`, `syncServerClock`, `selectAnswer`, `toggleMultiAnswer`, `setTextAnswer`, `toggleFlag`, `decrementTimer`.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useAttemptsQuery.ts](client/frontend/src/hooks/queries/useAttemptsQuery.ts) — `useStartAttemptMutation`, `useSubmitAnswerMutation`, `useAttemptResultQuery`.
    * [client/frontend/src/services/attempt.service.ts](client/frontend/src/services/attempt.service.ts) — `startAttempt`, `submitAnswer`, `toggleFlag`, `reportTabSwitch`.
  * **Backend C & SQLite:**
    * [server/src/exam_session.c](server/src/exam_session.c) — `handle_attempt_start()` (bốc ngẫu nhiên `ORDER BY RANDOM()`, khôi phục F5), `handle_attempt_submit_answer()` (lưu SQLite + đẩy `ANSWER_PROGRESS`), `handle_attempt_toggle_flag()` (lưu `is_flagged`), `handle_attempt_tab_switch()` (ghi log & đẩy cảnh báo `TAB_SWITCH`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

### 3.3. Nộp bài, Chấm điểm & Xem lại chi tiết bài thi (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/rooms/:roomId/summary`, `http://localhost:5173/student/rooms/:roomId/review`
* **Mô tả:** Nộp bài chủ động (có hộp thoại xác nhận) hoặc tự động thu bài khi hết giờ / giáo viên đóng phòng (`FORCE_SUBMIT` / `EXAM_ENDED`); server đối chiếu đáp án chấm điểm; hiển thị trang tóm tắt điểm số và trang xem lại chi tiết từng câu hỏi.
* **Các file xử lý:**
  * **Frontend:**
    * [client/frontend/src/pages/student/StudentLiveExamPage.tsx](client/frontend/src/pages/student/StudentLiveExamPage.tsx) — Hộp thoại xác nhận nộp bài & lắng nghe `FORCE_SUBMIT` / `EXAM_ENDED` để tự nộp và chuyển trang kết quả.
    * [client/frontend/src/pages/student/StudentExamSummaryPage.tsx](client/frontend/src/pages/student/StudentExamSummaryPage.tsx) — Trang tóm tắt điểm số sau khi nộp (dùng [AttemptSummaryParts.tsx](client/frontend/src/components/exam/AttemptSummaryParts.tsx)).
    * [client/frontend/src/pages/student/StudentExamReviewPage.tsx](client/frontend/src/pages/student/StudentExamReviewPage.tsx) — Trang xem lại từng câu hỏi kèm đáp án đã chọn so với đáp án đúng.
    * [client/frontend/src/components/exam/AttemptSummaryParts.tsx](client/frontend/src/components/exam/AttemptSummaryParts.tsx) — `InfoRow`, `AutoGradedScoreCard`, `useClearCompletedExamSession` dùng chung cho tóm tắt kết quả.
    * [client/frontend/src/layouts/ExamLayout.tsx](client/frontend/src/layouts/ExamLayout.tsx) — Layout tập trung cho màn hình làm bài thi.
  * **Hooks & Service:**
    * [client/frontend/src/hooks/queries/useAttemptsQuery.ts](client/frontend/src/hooks/queries/useAttemptsQuery.ts) — `useSubmitExamMutation`, `useAttemptResultQuery`.
    * [client/frontend/src/services/attempt.service.ts](client/frontend/src/services/attempt.service.ts) — `submitExam`, `getResult`.
  * **Backend C & SQLite:**
    * [server/src/exam_grading.c](server/src/exam_grading.c) — `grade_attempt_question_locked()`, `build_attempt_result_locked()` (trả kèm `isFlagged`), `handle_attempt_submit_exam()` (đẩy `STUDENT_SUBMITTED`), `handle_attempt_get_result()`.
    * [server/src/room_monitor.c](server/src/room_monitor.c) — `finish_room_by_code_locked()`, `auto_finish_expired_rooms()` (tự thu bài & chấm khi hết giờ hoặc giáo viên đóng phòng).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `attempt_answers`, `question_options`.

### 3.4. Tham gia chế độ luyện tập tự do (0,5 điểm)
* **Tab liên quan:**
  * `http://localhost:5173/student/practice`
  * `http://localhost:5173/student/practice/exam`
  * `http://localhost:5173/student/practice/result`
* **Mô tả:** Chọn chủ đề từ kho câu hỏi, độ khó (`MIXED / EASY / MEDIUM / HARD`) và số câu (1–20); làm bài luyện tập đếm giờ (2 phút/câu), gắn cờ, đổi đáp án, nộp bài chấm ngay và xem báo cáo kết quả luyện tập.
* **Các file xử lý:**
  * **Frontend:**
    * [client/frontend/src/pages/student/StudentPracticeTopicsPage.tsx](client/frontend/src/pages/student/StudentPracticeTopicsPage.tsx) — Chọn chủ đề, mức độ khó và số câu hỏi (1–20).
    * [client/frontend/src/pages/student/StudentPracticeExamPage.tsx](client/frontend/src/pages/student/StudentPracticeExamPage.tsx) — Làm bài luyện tập đếm giờ, gắn cờ, đổi đáp án, nộp bài.
    * [client/frontend/src/pages/student/StudentPracticeResultPage.tsx](client/frontend/src/pages/student/StudentPracticeResultPage.tsx) — Trang báo cáo kết quả bài luyện tập.
  * **Hooks, Service & Store:**
    * [client/frontend/src/hooks/queries/useQuestionsQuery.ts](client/frontend/src/hooks/queries/useQuestionsQuery.ts) — `useQuestionsListQuery` (lấy danh sách chủ đề từ kho câu hỏi).
    * [client/frontend/src/hooks/queries/useAttemptsQuery.ts](client/frontend/src/hooks/queries/useAttemptsQuery.ts) — `useStartAttemptMutation`, `useSubmitAnswerMutation`, `useSubmitExamMutation`, `useAttemptResultQuery`.
    * [client/frontend/src/stores/examStore.ts](client/frontend/src/stores/examStore.ts).
  * **Backend C & SQLite:**
    * [server/src/exam_session.c](server/src/exam_session.c) & [server/src/exam_grading.c](server/src/exam_grading.c) — `handle_attempt_start()` (chế độ `PRACTICE`), `handle_attempt_submit_answer()`, `handle_attempt_submit_exam()`, `handle_attempt_get_result()`.
    * [server/src/question_bank.c](server/src/question_bank.c) — `handle_question_query()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

### 3.5. Giao diện đồ họa — Phòng chờ, Làm bài thi, Xem đáp án & Luyện tập sinh viên (1,0 điểm)
* **Các file xử lý (Tiếng Việt, mượt trên cả máy tính và điện thoại):**
  * Cụm trang sinh viên & thi: [StudentDashboardPage.tsx](client/frontend/src/pages/student/StudentDashboardPage.tsx), [StudentWaitingRoomPage.tsx](client/frontend/src/pages/student/StudentWaitingRoomPage.tsx), [StudentLiveExamPage.tsx](client/frontend/src/pages/student/StudentLiveExamPage.tsx), [StudentExamSummaryPage.tsx](client/frontend/src/pages/student/StudentExamSummaryPage.tsx), [StudentExamReviewPage.tsx](client/frontend/src/pages/student/StudentExamReviewPage.tsx), [StudentPracticeTopicsPage.tsx](client/frontend/src/pages/student/StudentPracticeTopicsPage.tsx), [StudentPracticeExamPage.tsx](client/frontend/src/pages/student/StudentPracticeExamPage.tsx), [StudentPracticeResultPage.tsx](client/frontend/src/pages/student/StudentPracticeResultPage.tsx).
  * Khung thi & thẻ giao diện dùng lại: [ExamLayout.tsx](client/frontend/src/layouts/ExamLayout.tsx), [ExamRunner.tsx](client/frontend/src/components/exam/ExamRunner.tsx), [AttemptSummaryParts.tsx](client/frontend/src/components/exam/AttemptSummaryParts.tsx), [ExamShell.tsx](client/frontend/src/components/exam/ExamShell.tsx), [QuestionNavigator.tsx](client/frontend/src/components/exam/QuestionNavigator.tsx), [QuestionRenderer.tsx](client/frontend/src/components/exam/QuestionRenderer.tsx), [CourseCard.tsx](client/frontend/src/components/student/CourseCard.tsx), [InfoNoticeBanner.tsx](client/frontend/src/components/student/InfoNoticeBanner.tsx).
  * Định tuyến sinh viên: [client/frontend/src/routes/student.routes.tsx](client/frontend/src/routes/student.routes.tsx).

---

## 4. Lệnh kiểm tra nhanh khi chạy nhiều máy (LAN) hoặc 1 máy

```bash
# 1. Trên MÁY CHỦ (trong Ubuntu/WSL hoặc Linux): chỉ chạy Server C
cd server && make test && ./exam_server 8080

# 2. Trên MỖI MÁY CLIENT (biên dịch ./exam_client rồi mở ứng dụng Desktop Electron, 0% HTTP):
cd client/backend && make test
cd client/frontend && npm run desktop       # (Build dist + mở cửa sổ Electron)
# Trên màn hình Đăng nhập bấm "Đổi máy chủ" -> nhập <IP_MAY_CHU> : 8080 -> "Kết nối TCP"
```
