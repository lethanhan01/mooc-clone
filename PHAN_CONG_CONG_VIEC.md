# Phân công công việc & Ánh xạ file theo chức năng

Tài liệu này phân chia công việc cho **3 thành viên (HƯNG, AN, KIÊN — mỗi người 7,5 điểm)** dựa trên mã nguồn hiện tại của dự án trên nhánh `main` (Frontend React/Vite kết nối TCP qua Gateway tới Backend thuần C + SQLite3).

---

## 0. Kiến trúc tổng quan & Hạ tầng dùng chung

### 0.1. Luồng kết nối mạng (100% không HTTP, không JSON trong code C)
`Electron Desktop UI` ([client/electron/main.cjs](client/electron/main.cjs) + [client/dist](client/vite.config.ts)) ──(IPC + `stdin`/`stdout` text khung `RPC/RES/PUSH <len>`)──> `Client Native thuần C` ([client/native/src/main.c](client/native/src/main.c)) ──(TCP `socket`/`connect`/`send_all`/`recv_all` 4-byte BE + `char buf[]` tới `<IP_MAY_CHU>:8080`)──> `Server thuần C` ([server/src/core/main.c](server/src/core/main.c)) ──> `SQLite3` ([server/sql/schema.sql](server/sql/schema.sql)).

### 0.2. Các file hạ tầng dùng chung

| Tầng | File | Vai trò & Hàm/Thành phần chính |
| :--- | :--- | :--- |
| **C Server - Entry & Socket** | [server/src/core/main.c](server/src/core/main.c) | Khởi tạo socket TCP, vòng lặp `accept()` tạo `pthread` theo từng client, background timer thread gọi `auto_finish_expired_rooms()`. |
| **C Server - Framing & MsgBuf** | [server/include/protocol.h](server/include/protocol.h), [server/src/core/protocol.c](server/src/core/protocol.c), [server/include/msg_buf.h](server/include/msg_buf.h), [server/src/core/msg_buf.c](server/src/core/msg_buf.c) | Đóng khung gói tin 4-byte Big-Endian (`send_all`, `recv_all`, `send_buf`, `recv_buf`) chống dính/cắt gói TCP và parser buffer text `key=type:val` (`MsgBuf`, 195 dòng, 0% JSON). |
| **C Server - Router & Session** | [server/include/server.h](server/include/server.h), [server/include/handlers.h](server/include/handlers.h), [server/src/core/session.c](server/src/core/session.c), [server/src/core/router.c](server/src/core/router.c) | Tách riêng quản lý phiên/quyền/broadcast ([session.c](server/src/core/session.c): `session_save`, `session_lookup`, `session_remove`, `resolve_actor_user_locked`, `require_uid`, `require_teacher`, `session_queue_broadcast`, `session_flush_broadcasts`, `push_broadcast_all`, `handle_server_stats`) và bộ điều phối opcode ([router.c](server/src/core/router.c): `server_handle_client`, `route_by_opcode` khóa/mở `g_db_mutex` tập trung). |
| **C Server - SQLite & Schema** | [server/include/db.h](server/include/db.h), [server/src/core/db.c](server/src/core/db.c), [server/sql/schema.sql](server/sql/schema.sql) | Mở SQLite3 (`PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, `sqlite3_busy_timeout`), chạy `schema.sql`, tự nâng cấp cột `attempt_answers.is_flagged`, cung cấp bộ helper prepared-statement (`db_query`, `db_exec`, `db_exec_insert`, `db_scalar_long`), tiện ích UTC (`format_iso_utc`, `now_iso_utc`) và `round2()`. |
| **C Server - Build & Test** | [server/Makefile](server/Makefile), [server/tests/test_server.c](server/tests/test_server.c) | Biên dịch GCC chuẩn C11 (chỉ `-lsqlite3 -pthread`, không dùng thư viện toán hay crypto ngoài) và bộ unit test C (3/3 suites PASS). |
| **Client Native (Thuần C)** | [client/native/Makefile](client/native/Makefile), [client/native/include/client.h](client/native/include/client.h), [client/native/src/net.c](client/native/src/net.c), [client/native/src/main.c](client/native/src/main.c), [client/native/tests/test_client.c](client/native/tests/test_client.c) | Tiến trình C đơn luồng `select()` kết nối duy nhất tới `127.0.0.1:8080`: bắt buộc server bật sẵn lúc khởi động, sau đó nếu rớt mạng giữa chừng sẽ phát `SERVER_DISCONNECTED`, tự thử nối lại mỗi 2s và phát `SERVER_RECONNECTED` khi có mạng trở lại. |
| **Client Desktop & Core** | [client/electron/main.cjs](client/electron/main.cjs), [client/electron/preload.cjs](client/electron/preload.cjs), [client/vite.config.ts](client/vite.config.ts), [client/src/App.tsx](client/src/App.tsx), [client/src/main.tsx](client/src/main.tsx), [client/src/api.ts](client/src/api.ts), [client/src/routes.tsx](client/src/routes.tsx), [client/src/store.ts](client/src/store.ts), [client/src/types.ts](client/src/types.ts) | Electron chạy thẳng bản build `dist/index.html` (`HashRouter`) + IPC gọi `native/build/exam_client`; toàn bộ `api.ts` (`GATEWAY_OPCODES`, `gatewayClient`, `*Service`, `queryKeys`, hooks React Query), `routes.tsx`, `store.ts` (`useAuthStore`, `useExamStore`) và `types.ts` được gom phẳng tại gốc `src/` (14 thư mục, 89 file, 7.542 dòng). |
| **Client UI & Utils dùng chung** | [client/src/components/shared/PageStateCard.tsx](client/src/components/shared/PageStateCard.tsx), [client/src/components/shared/SearchFilterBar.tsx](client/src/components/shared/SearchFilterBar.tsx), [client/src/components/shared/ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx), [client/src/utils/room-status.ts](client/src/utils/room-status.ts), [client/src/utils/toast.tsx](client/src/utils/toast.tsx), [client/src/utils/excel.ts](client/src/utils/excel.ts), [client/src/utils/date.ts](client/src/utils/date.ts) | Khung trạng thái loading/empty, khung chọn file Excel (cấm CSV, tải file mẫu), thanh lọc tìm kiếm, format trạng thái/thời gian, `parseStudentExcelFile`, `parseQuestionExcelFile`, `downloadExcelFile`, `downloadStudentSampleExcel`, `downloadQuestionSampleExcel`. |

### 0.3. Tóm tắt phạm vi theo thành viên

| Thành viên | Trọng tâm phân hệ | File Backend C chính | Cụm Frontend chính |
| :--- | :--- | :--- | :--- |
| **NGƯỜI 1 — HƯNG (7,5đ)** | Tài khoản, Phân quyền, Hồ sơ, Nhập/Phân sinh viên, Log & Thống kê Socket, Lịch sử & Đồ thị | [auth_crypto.c](server/src/auth/auth_crypto.c) (86), [auth_account.c](server/src/auth/auth_account.c) (222), [student_admin.c](server/src/auth/student_admin.c) (163), [log_history.c](server/src/audit/log_history.c) (256), [auth.h](server/include/auth.h) (25) — **727 dòng `.c` (+25 `.h`)** | `pages/auth/*`, `pages/ProfilePage.tsx`, `pages/StudentPasswordChangeSection.tsx`, `pages/teacher/TeacherStudentsImportPage.tsx`, `TeacherRoomAssignPage.tsx`, `TeacherRoomLogsPage.tsx`, `TeacherSystemLogsPage.tsx`, `pages/student/StudentHistory*`, `components/shared/{ProtectedRoute,Sidebar,StudentTaskbar}`, `DashboardLayout` |
| **NGƯỜI 2 — AN (7,5đ)** | Ngân hàng câu hỏi, Câu hỏi (lọc độ khó/CĐ) & Nhập Excel (`.xlsx`), Tổng quan GV, Tạo/Sửa/Mở phòng (`PUBLIC`/`PRIVATE`), Giám sát realtime & Xuất Excel kết quả | [bank_manager.c](server/src/bank/bank_manager.c) (231), [question_bank.c](server/src/bank/question_bank.c) (251), [room_manager.c](server/src/room/room_manager.c) (377), [room_monitor.c](server/src/room/room_monitor.c) (200) — **1.059 dòng `.c`** | `pages/teacher/question-banks/*`, `pages/teacher/TeacherDashboardPage.tsx`, `TeacherRoomsPage.tsx`, `TeacherApiRoomCard.tsx`, `TeacherRoomCreatePage.tsx`, `TeacherRoomQuestionsPage.tsx`, `TeacherRoomMonitorPage.tsx`, `TeacherRoomResultsPage.tsx` |
| **NGƯỜI 3 — KIÊN (7,5đ)** | Danh sách phòng SV, Phòng chờ, Làm bài thi live (đổi ĐA, lưu cờ `is_flagged`, cảnh báo rời tab `TAB_SWITCH`, đồng bộ giờ), Nộp bài/Chấm điểm/Xem lại, Phòng Luyện tập (vô số lần, không giới hạn giờ, xem đáp án) | [exam_waiting.c](server/src/exam/exam_waiting.c), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c) | `pages/student/StudentDashboardPage.tsx`, `StudentWaitingRoomPage.tsx`, `StudentLiveExamPage.tsx`, `StudentExamSummaryPage.tsx`, `StudentExamReviewPage.tsx`, `components/exam/*`, `components/student/*`, `store.ts`, `layouts/ExamLayout.tsx` |

---

## 1. NGƯỜI 1 — Tài khoản, Phân quyền, Quản lý sinh viên, Log & Lịch sử thống kê (Tổng: 7,5 điểm) — HƯNG

### 1.1. Đăng ký & Đăng nhập đơn giản (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/register`, `http://localhost:5173/login`
* **Mô tả:** Đăng ký tài khoản mới (họ tên, tên đăng nhập, email, mật khẩu tối thiểu 6 ký tự, xác nhận mật khẩu), kiểm tra trùng thông tin; đăng nhập bằng tên đăng nhập hoặc email và điều hướng thẳng vào trang chính theo vai trò (`teacher` / `student`).
* **Các file xử lý:**
  * **Frontend (Pages, Routes, Layout):**
    * [client/src/pages/auth/RegisterPage.tsx](client/src/pages/auth/RegisterPage.tsx) — Form đăng ký tài khoản & kiểm tra hợp lệ đầu vào.
    * [client/src/pages/auth/LoginPage.tsx](client/src/pages/auth/LoginPage.tsx) & [client/src/App.tsx](client/src/App.tsx) — Form đăng nhập nối cố định tới 1 máy chủ duy nhất (`127.0.0.1:8080`); client chỉ bật lên khi server đã bật, nếu không tự báo `"Không thể kết nối đến server"`.
    * [client/src/routes.tsx](client/src/routes.tsx) — Định tuyến `/login`, `/register`.
    * [client/src/layouts/AuthLayout.tsx](client/src/layouts/AuthLayout.tsx) — Khung giao diện trang xác thực.
  * **State, API & Types:**
    * [client/src/store.ts](client/src/store.ts) — Lưu trạng thái đăng nhập (`useAuthStore`, `getHomePathForRoles`, `mapAuthResponseToUser`).
    * [client/src/api.ts](client/src/api.ts) — `authService` (`register`, `login`, `logout`).
    * [client/src/types.ts](client/src/types.ts) — Kiểu dữ liệu auth request/response.
  * **Backend C & SQLite:**
    * [server/include/auth.h](server/include/auth.h), [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c) & [server/src/auth/auth_account.c](server/src/auth/auth_account.c) — `auth_random_hex()` (từ `/dev/urandom`), `auth_hash_password()` (băm SHA-256 qua `popen("sha256sum")`), `auth_verify_password()`, `user_exists_locked()`, `handle_auth_register()`, `handle_auth_login()` (bao gồm `action="logout"` thu hồi token và ghi log `LOGOUT`).
    * [server/src/core/session.c](server/src/core/session.c) — Quản lý phiên token (`session_save`, `session_lookup`, `session_remove`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.2. Kiểm soát quyền truy cập theo vai trò (1,0 điểm)
* **Tab liên quan:** toàn bộ các tab `http://localhost:5173/teacher/...` và `http://localhost:5173/student/...`
* **Mô tả:** Chặn người chưa đăng nhập (đưa về `/login`), chặn truy cập chéo vai trò giữa Giáo viên và Sinh viên, và tự điều hướng trang gốc `/` về trang chính tương ứng.
* **Các file xử lý:**
  * **Frontend (Route Guard & Routing):**
    * [client/src/components/shared/ProtectedRoute.tsx](client/src/components/shared/ProtectedRoute.tsx) — Kiểm tra xác thực và `allowedRoles`.
    * [client/src/routes.tsx](client/src/routes.tsx) — `RoleHomeRedirect`, `AppRoutes` và phân nhóm route theo vai trò `teacher` / `student`.
  * **Backend C:**
    * [server/src/core/session.c](server/src/core/session.c) & [server/src/core/router.c](server/src/core/router.c) — `resolve_actor_user_locked()`, `require_uid()`, `require_teacher()`, kiểm tra token và vai trò ở tầng server trước khi gọi handler.

### 1.3. Quản lý hồ sơ cá nhân & Đổi mật khẩu (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/profile`
* **Mô tả:** Xem thông tin tài khoản và vai trò; chỉnh sửa họ tên hiển thị và email; riêng Sinh viên có mục đổi mật khẩu (kiểm tra mật khẩu cũ), Giáo viên không có mục đổi mật khẩu tại trang này.
* **Các file xử lý:**
  * **Frontend (Pages & Routes):**
    * [client/src/pages/ProfilePage.tsx](client/src/pages/ProfilePage.tsx) — Hiển thị vai trò, chỉnh sửa `fullName` & `email`, chỉ render phần đổi mật khẩu khi không phải giáo viên.
    * [client/src/pages/StudentPasswordChangeSection.tsx](client/src/pages/StudentPasswordChangeSection.tsx) — Form đổi mật khẩu cho Sinh viên.
    * [client/src/routes.tsx](client/src/routes.tsx) — Định tuyến `/profile`.
  * **API:**
    * [client/src/api.ts](client/src/api.ts) — `authService` (`updateProfile`, `changePassword`).
  * **Backend C & SQLite:**
    * [server/src/auth/auth_account.c](server/src/auth/auth_account.c) — `handle_auth_login()` điều phối `handle_get_me()`, `handle_update_profile()`, `handle_change_password()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.4. Nhập danh sách sinh viên hàng loạt từ Excel (.xlsx) (0,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/students/import`
* **Mô tả:** Thêm thủ công từng tài khoản sinh viên (kiểm tra trùng MSSV/username, email), tải file Excel mẫu (`.xlsx`) và nhập hàng loạt nhiều sinh viên từ file Excel `.xlsx` (cấm file `.csv`).
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/src/pages/teacher/TeacherStudentsImportPage.tsx](client/src/pages/teacher/TeacherStudentsImportPage.tsx) — Form thêm thủ công, chọn file Excel + xem trước bảng và danh sách sinh viên.
    * [client/src/components/shared/ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx) & [client/src/utils/excel.ts](client/src/utils/excel.ts) — `assertExcelFile`, `parseStudentExcelFile`, `downloadStudentSampleExcel`.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useStudentsListQuery`, `useImportStudentsMutation`, `useDeleteStudentMutation`, `studentAdminService` (`listStudents`, `importStudents`, `deleteStudent`).
  * **Backend C & SQLite:**
    * [server/src/auth/student_admin.c](server/src/auth/student_admin.c) — `handle_student_admin()` (`list`, `import` hàng loạt, `delete`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `users`.

### 1.5. Phân danh sách sinh viên vào phòng thi (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/assign`
* **Mô tả:** Tìm kiếm sinh viên theo tên/MSSV để gán vào phòng thi, tải file Excel mẫu và nhập nhanh thí sinh từ file Excel (`.xlsx`) riêng cho từng phòng (cấm `.csv`), và xóa sinh viên khỏi danh sách phân công.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/src/pages/teacher/TeacherRoomAssignPage.tsx](client/src/pages/teacher/TeacherRoomAssignPage.tsx) — Tìm kiếm SV, gán chọn/bỏ gán và nhập Excel thí sinh theo phòng.
    * [client/src/components/shared/ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx) & [client/src/utils/excel.ts](client/src/utils/excel.ts) — `assertExcelFile`, `parseStudentExcelFile`, `downloadStudentSampleExcel`.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useRoomDetailQuery`, `useAssignRoomStudentsMutation`, `useImportAssignRoomMutation`, `useStudentsListQuery`, `useDeleteStudentMutation`, `roomService` (`assignStudentsToRoom`, `importAssignStudentsToRoom`).
  * **Backend C & SQLite:**
    * [server/src/auth/student_admin.c](server/src/auth/student_admin.c) — `handle_student_admin()` (xử lý trực tiếp `assign` / `assign-room` và `import-assign`).
    * [server/src/core/router.c](server/src/core/router.c) — Điều phối `OP_ROOM_ADMIN_REQ` (`assign` / `import-assign`) trực tiếp vào `handle_student_admin()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `room_members`, `exam_rooms`, `users`.

### 1.6. Ghi log hoạt động & Nhật ký hệ thống (1,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/logs`, `http://localhost:5173/teacher/rooms/:roomId/logs`
* **Mô tả:** Tự động ghi các thao tác quan trọng kèm người thực hiện và thời gian; xem, tìm kiếm và làm mới nhật ký toàn hệ thống cũng như nhật ký riêng trong từng phòng thi.
* **Các file xử lý:**
  * **Frontend:**
    * [client/src/pages/teacher/TeacherSystemLogsPage.tsx](client/src/pages/teacher/TeacherSystemLogsPage.tsx) — Bảng nhật ký kiểm toán toàn hệ thống, ô tìm kiếm, nút làm mới và 3 thẻ `StatCard` thống kê socket/phiên/log trực tiếp từ `gatewayClient.getServerStats()`.
    * [client/src/pages/teacher/TeacherRoomLogsPage.tsx](client/src/pages/teacher/TeacherRoomLogsPage.tsx) — Nhật ký hoạt động chi tiết theo từng phòng thi (polling cập nhật).
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `useAuditLogsQuery`, `useRoomLogsQuery`, `auditService.getLogs`, `roomService.getRoomLogs`.
    * [client/src/types.ts](client/src/types.ts) — `AuditLogResponse`, `ServerStatsDto`.
  * **Backend C & SQLite:**
    * [server/src/audit/log_history.c](server/src/audit/log_history.c) — `log_activity_locked()`, `handle_get_audit_logs()` (hỗ trợ cả log toàn hệ thống và log theo từng phòng).
    * [server/src/core/session.c](server/src/core/session.c) & [server/src/core/router.c](server/src/core/router.c) — Điều phối `OP_ROOM_ADMIN_REQ` (`action="logs"`) / `OP_ROOM_LIST_REQ` (`type="audit-logs"`) vào `handle_get_audit_logs()`, và `OP_PING` (`action="stats"`) vào `handle_server_stats()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `audit_logs`.

### 1.7. Lưu trữ thông tin bài thi, Lịch sử & Đồ thị thống kê (0,5 điểm)
* **Tab liên quan:** `http://localhost:5173/student/history`
* **Mô tả:** Lưu trữ lịch sử thi chính thức và luyện tập của sinh viên; lọc theo môn học ở Server C; Server C tính sẵn thống kê KPI tổng hợp (`summary`) & điểm TB theo từng môn (`subjectAverages`), Frontend nhận dữ liệu sẵn để hiển thị thẻ và vẽ biểu đồ tiến bộ theo thời gian + điểm TB theo từng môn.
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/src/pages/student/StudentHistoryPage.tsx](client/src/pages/student/StudentHistoryPage.tsx) — Trang lịch sử, bộ lọc theo môn và 4 thẻ `StatCard` đọc trực tiếp `summary` từ Server C.
    * [client/src/pages/student/StudentHistoryCharts.tsx](client/src/pages/student/StudentHistoryCharts.tsx) & [client/src/pages/student/StudentHistoryChartTooltips.tsx](client/src/pages/student/StudentHistoryChartTooltips.tsx) — Vẽ `AreaChart` (tiến bộ theo thời gian) và `BarChart` (điểm TB theo môn từ `subjectAverages`) bằng `recharts`.
    * [client/src/pages/student/StudentHistoryTable.tsx](client/src/pages/student/StudentHistoryTable.tsx) — Bảng danh sách các lần làm bài & liên kết xem lại/chi tiết.
    * [client/src/pages/student/student-history.utils.ts](client/src/pages/student/student-history.utils.ts) — `buildChronologicalChartData`, `attemptStatusLabel`, `ALL_SUBJECTS_VALUE`.
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `useMyAttemptsQuery`, `attemptService.getMyAttempts`.
    * [client/src/types.ts](client/src/types.ts) — `AttemptHistoryResponse`, `AttemptHistoryItem`, `HistorySummaryStats`, `SubjectAveragePoint`.
  * **Backend C & SQLite:**
    * [server/src/audit/log_history.c](server/src/audit/log_history.c) — `handle_get_my_attempts()` (lọc môn học, tính `summary`, `availableSubjects` & `subjectAverages` trên C).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `exam_rooms`, `subjects`.

### 1.8. Giao diện đồ họa — Tài khoản, Hồ sơ, Sinh viên, Nhật ký, Lịch sử & Khung điều hướng chung (1,0 điểm)
* **Các file xử lý (Tiếng Việt, Responsive máy tính & điện thoại):**
  * **Khung điều hướng & Layout chung:**
    * [client/src/layouts/DashboardLayout.tsx](client/src/layouts/DashboardLayout.tsx) — Tự chuyển đổi khung `Sidebar` (Giáo viên) và `StudentTaskbar` (Sinh viên).
    * [client/src/components/shared/Sidebar.tsx](client/src/components/shared/Sidebar.tsx) (`getMoocNavSections`).
    * [client/src/components/shared/StudentTaskbar.tsx](client/src/components/shared/StudentTaskbar.tsx), [client/src/components/shared/Topbar.tsx](client/src/components/shared/Topbar.tsx), [client/src/components/shared/TopbarAvatarDropdown.tsx](client/src/components/shared/TopbarAvatarDropdown.tsx).
    * [client/src/components/shared/ErrorBoundary.tsx](client/src/components/shared/ErrorBoundary.tsx), [client/src/components/shared/NotificationUI.tsx](client/src/components/shared/NotificationUI.tsx), [client/src/components/shared/Spinner.tsx](client/src/components/shared/Spinner.tsx).
  * **UI & Styling phần Người 1:**
    * [client/src/pages/auth/LoginPage.tsx](client/src/pages/auth/LoginPage.tsx), [client/src/pages/auth/RegisterPage.tsx](client/src/pages/auth/RegisterPage.tsx), [client/src/pages/ProfilePage.tsx](client/src/pages/ProfilePage.tsx), [client/src/pages/teacher/TeacherStudentsImportPage.tsx](client/src/pages/teacher/TeacherStudentsImportPage.tsx), [client/src/pages/teacher/TeacherRoomAssignPage.tsx](client/src/pages/teacher/TeacherRoomAssignPage.tsx), [client/src/pages/teacher/TeacherSystemLogsPage.tsx](client/src/pages/teacher/TeacherSystemLogsPage.tsx), [client/src/pages/teacher/TeacherRoomLogsPage.tsx](client/src/pages/teacher/TeacherRoomLogsPage.tsx), [client/src/pages/student/StudentHistoryPage.tsx](client/src/pages/student/StudentHistoryPage.tsx).
    * [client/src/styles/globals.css](client/src/styles/globals.css), [client/src/styles/tokens.css](client/src/styles/tokens.css).

---

## 2. NGƯỜI 2 — Quản lý ngân hàng đề & Quản lý, giám sát phòng thi (Tổng: 7,5 điểm) — AN

### 2.1. Quản lý ngân hàng đề (bao gồm phân loại độ khó, chủ đề & nhập Excel) (2,0 điểm)
* **Tab liên quan:**
  * `http://localhost:5173/teacher/question-banks`
  * `http://localhost:5173/teacher/question-banks/:bankId`
  * `http://localhost:5173/teacher/question-banks/:bankId/questions/new`
  * `http://localhost:5173/teacher/question-banks/:bankId/questions/:questionId`
  * `http://localhost:5173/teacher/question-banks/:bankId/import`
* **Mô tả:** Tạo mới, nhân bản, sửa tên/môn học, xóa bộ đề và lọc theo môn; thêm/sửa/xóa câu hỏi 1 hoặc nhiều đáp án đúng (tự nhận diện khi chọn nhiều đáp án đúng); gắn độ khó (`EASY / MEDIUM / HARD`) & nhiều chủ đề; tìm/lọc câu hỏi theo từ khóa, chủ đề, độ khó, đáp án; tải file Excel mẫu (`.xlsx`) và nạp hàng loạt câu hỏi từ Excel có xem trước bảng câu hỏi (cấm `.csv`).
* **Các file xử lý:**
  * **Frontend (Pages, Components & Utils):**
    * [client/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx) — Danh sách bộ đề, lọc môn, tạo mới, nhân bản, xóa bộ đề.
    * [client/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx) — Chi tiết bộ đề, sửa tên/môn học, tìm kiếm từ khóa + bộ lọc dropdown theo **độ khó & chủ đề**, xóa câu hỏi.
    * [client/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx) — Trang thêm câu hỏi (dùng [QuestionEditorForm.tsx](client/src/pages/teacher/question-banks/QuestionEditorForm.tsx)).
    * [client/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx) — Trang sửa câu hỏi (dùng [QuestionEditorForm.tsx](client/src/pages/teacher/question-banks/QuestionEditorForm.tsx)).
    * [client/src/pages/teacher/question-banks/QuestionEditorForm.tsx](client/src/pages/teacher/question-banks/QuestionEditorForm.tsx) — Form tạo/sửa câu hỏi dùng chung (kế thừa chung 1 giao diện & validation).
    * [client/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx](client/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx) — Nhập 4 đáp án A/B/C/D và tích 1 hoặc nhiều đáp án đúng.
    * [client/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx](client/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx) — Gắn và thêm mới nhiều chủ đề cho câu hỏi.
    * [client/src/pages/teacher/question-banks/question-editor.utils.ts](client/src/pages/teacher/question-banks/question-editor.utils.ts) — Helpers tự nâng loại câu hỏi sang multi-choice & kiểm tra form.
    * [client/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx) — Tải file Excel mẫu, chọn file Excel `.xlsx` (cấm `.csv`), xem trước bảng & số câu trước khi lưu.
    * [client/src/components/shared/ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx) & [client/src/utils/excel.ts](client/src/utils/excel.ts) — `assertExcelFile`, `parseQuestionExcelFile`, `downloadQuestionSampleExcel`.
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `useAcademicCatalogQuery`, `useBanksListQuery`, `useBankDetailQuery`, `useCreateBankMutation`, `useUpdateBankMutation`, `useCloneBankMutation`, `useDeleteBankMutation`, `useUpdateSubjectMutation`, `useImportBankQuestionsMutation`, `useQuestionsListQuery`, `useQuestionsByBankQuery`, `useQuestionDetailQuery`, `useCreateQuestionMutation`, `useUpdateQuestionMutation`, `useDeleteQuestionMutation`, `academicService`, `questionService`.
    * [client/src/types.ts](client/src/types.ts) — `QuestionBankDto`, `QuestionResponse`, `CreateQuestionRequest`, `ImportQuestionsResponse`.
  * **Backend C & SQLite:**
    * [server/src/bank/bank_manager.c](server/src/bank/bank_manager.c) — `handle_bank_list()`, `handle_bank_mutate()` (tạo/sửa/xóa/nhân bản bộ đề).
    * [server/src/bank/question_bank.c](server/src/bank/question_bank.c) — `list_bank_questions_locked()`, `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`, `handle_question_import()` (Excel).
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
    * [client/src/pages/teacher/TeacherDashboardPage.tsx](client/src/pages/teacher/TeacherDashboardPage.tsx) — Tổng quan theo kỳ học, đếm môn/bộ đề/phòng và danh sách môn học.
    * [client/src/pages/teacher/TeacherRoomsPage.tsx](client/src/pages/teacher/TeacherRoomsPage.tsx) — Danh sách phòng thi, lọc `Tất cả / Chờ thi / Đang thi / Đã kết thúc`, tìm kiếm theo tên/mã/chủ phòng.
    * [client/src/pages/teacher/TeacherApiRoomCard.tsx](client/src/pages/teacher/TeacherApiRoomCard.tsx) — Thẻ hiển thị từng phòng thi & các nút thao tác nhanh.
    * [client/src/pages/teacher/TeacherRoomCreatePage.tsx](client/src/pages/teacher/TeacherRoomCreatePage.tsx) — Form tạo mới 1 hoặc nhiều phòng, sửa cấu hình, xóa phòng (môn, bộ đề, **số câu hỏi mỗi đề tự chia đều Dễ / Trung bình / Khó**, chế độ, **quyền hiển thị `PUBLIC`/`PRIVATE`**, sức chứa, thời lượng, giờ mở/đóng).
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `useRoomsListQuery`, `useRoomDetailQuery`, `useCreateRoomMutation`, `useUpdateRoomMutation`, `useDeleteRoomMutation`, `useAcademicCatalogQuery`, `useBanksListQuery`, `roomService`.
    * [client/src/types.ts](client/src/types.ts) — `RoomSummaryDto`, `RoomDetailResponse`, `CreateRoomRequest`, `UpdateRoomRequest`.
  * **Backend C & SQLite:**
    * [server/src/room/room_manager.c](server/src/room/room_manager.c) — `handle_room_list()` (lọc ẩn phòng `PRIVATE` với SV chưa gán), `handle_room_create_or_update()` (`split_equal_counts()` chia đều Dễ/TB/Khó, hỗ trợ `openAt`/`closeAt`/`visibility`), `lazy_evaluate_room_locked()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `subjects`, `question_banks`, `semesters`.

### 2.3. Gán câu hỏi cho phòng thi & Mở phòng thi (1,0 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/questions`
* **Mô tả:** Lọc câu hỏi theo chủ đề của phòng, thêm nhanh/sửa/xóa câu hỏi gắn với phòng thi và bấm bắt đầu mở phòng thi trực tiếp.
* **Các file xử lý:**
  * **Frontend:**
    * [client/src/pages/teacher/TeacherRoomQuestionsPage.tsx](client/src/pages/teacher/TeacherRoomQuestionsPage.tsx) — Quản lý câu hỏi thuộc phòng theo chủ đề & nút mở phòng thi.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useRoomDetailQuery`, `useStartRoomMutation`, `useQuestionsListQuery`, `useCreateQuestionMutation`, `useDeleteQuestionMutation`, `roomService.startRoom`.
  * **Backend C & SQLite:**
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `handle_room_start()` (chuyển trạng thái mở phòng & gửi broadcast `EXAM_STARTED` qua `session_queue_broadcast`).
    * [server/src/bank/question_bank.c](server/src/bank/question_bank.c) — `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `questions`, `question_options`.

### 2.4. Giám sát phòng thi & Xem kết quả phòng thi (1,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/monitor`, `http://localhost:5173/teacher/rooms/:roomId/results`
* **Mô tả:** Theo dõi trực tiếp trạng thái phòng thi, danh sách thí sinh đã vào, thời gian làm bài còn lại theo đồng hồ máy chủ và kết thúc phòng sớm; xem bảng tổng hợp kết quả + 4 thẻ KPI (tính sẵn từ Server C) và xuất file Excel (`.xlsx`).
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/src/pages/teacher/TeacherRoomMonitorPage.tsx](client/src/pages/teacher/TeacherRoomMonitorPage.tsx) — Theo dõi trạng thái phòng realtime qua TCP Push (`PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`), hiển thị bảng `monitorRows` (tiến độ câu, cảnh báo rời tab, điểm), đồng hồ đếm ngược đồng bộ `serverNow`/`endsAt`, kết thúc phòng sớm.
    * [client/src/pages/teacher/TeacherRoomResultsPage.tsx](client/src/pages/teacher/TeacherRoomResultsPage.tsx) — Hiển thị 4 thẻ KPI từ `summary` của Server C (`submittedCount`/`totalStudents`, `averageScore10`, `highestScore10`, `passRate`), bảng kết quả `rows` và xuất Excel `.xlsx`.
    * [client/src/utils/excel.ts](client/src/utils/excel.ts) — `downloadExcelFile`.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useRoomDetailQuery`, `useFinishRoomMutation`, `useRoomResultsQuery`, `roomService` (`finishRoom`, `getRoomResults`).
  * **Backend C & SQLite:**
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `handle_room_finish()`, `finish_room_by_code_locked()`, `auto_finish_expired_rooms()`, `handle_room_results()` (phát broadcast `EXAM_ENDED` + `FORCE_SUBMIT` và tính sẵn `summary` KPI cho phòng).
    * [server/src/room/room_manager.c](server/src/room/room_manager.c) — `handle_room_list()` trả `monitorRows` chi tiết trạng thái, tiến độ (dùng `grade_attempt_summary_locked()`), điểm và `tabSwitchCount` từng thí sinh.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `room_members`, `exam_attempts`, `users`.

### 2.5. Giao diện đồ họa — Ngân hàng đề & Quản lý phòng thi giáo viên (1,0 điểm)
* **Các file xử lý (Tiếng Việt, hộp thoại xác nhận, chọn ngày giờ, thông báo thao tác):**
  * Cụm trang quản lý ngân hàng đề: [TeacherQuestionBanksPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx), [TeacherQuestionBankDetailPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx), [TeacherQuestionFormPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx), [TeacherQuestionEditPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx), [TeacherQuestionImportPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx), [QuestionOptionsFieldset.tsx](client/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx), [QuestionTopicFieldset.tsx](client/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx).
  * Cụm trang quản lý phòng thi: [TeacherDashboardPage.tsx](client/src/pages/teacher/TeacherDashboardPage.tsx), [TeacherRoomsPage.tsx](client/src/pages/teacher/TeacherRoomsPage.tsx), [TeacherApiRoomCard.tsx](client/src/pages/teacher/TeacherApiRoomCard.tsx), [TeacherRoomCreatePage.tsx](client/src/pages/teacher/TeacherRoomCreatePage.tsx), [TeacherRoomQuestionsPage.tsx](client/src/pages/teacher/TeacherRoomQuestionsPage.tsx), [TeacherRoomMonitorPage.tsx](client/src/pages/teacher/TeacherRoomMonitorPage.tsx), [TeacherRoomResultsPage.tsx](client/src/pages/teacher/TeacherRoomResultsPage.tsx).
  * Thông báo & định tuyến: [client/src/utils/toast.tsx](client/src/utils/toast.tsx), [client/src/routes.tsx](client/src/routes.tsx).

---

## 3. NGƯỜI 3 — Luồng thi trực tiếp, Chấm điểm & Chế độ luyện tập (Tổng: 7,5 điểm) — KIÊN

### 3.1. Xem danh sách phòng được phân & Tham gia phòng chờ thi (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/dashboard`, `http://localhost:5173/student/rooms/:roomId/waiting`
* **Mô tả:** Hiển thị danh sách phòng thi được phân cho sinh viên kèm trạng thái; vào hoặc rời phòng chờ, xem quy chế, thời lượng, số câu hỏi, lắng nghe push event mở phòng và bấm bắt đầu làm bài khi giáo viên mở thi.
* **Các file xử lý:**
  * **Frontend (Pages & Components):**
    * [client/src/pages/student/StudentDashboardPage.tsx](client/src/pages/student/StudentDashboardPage.tsx) — Danh sách phòng thi của sinh viên kèm trạng thái (`roomStatusLabel`).
    * [client/src/pages/student/StudentWaitingRoomPage.tsx](client/src/pages/student/StudentWaitingRoomPage.tsx) — Phòng chờ thi, nghe sự kiện `EXAM_STARTED` / `ROOM_OPENED` qua `gatewayClient.onBroadcast`, nút **Vào phòng chờ** / **Rời phòng** và bắt đầu thi.
    * [client/src/components/student/CourseCard.tsx](client/src/components/student/CourseCard.tsx) — Thẻ hiển thị phòng thi / môn học.
    * [client/src/components/student/InfoNoticeBanner.tsx](client/src/components/student/InfoNoticeBanner.tsx) — Khung quy chế/thông báo phòng chờ.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useRoomsListQuery`, `useRoomDetailQuery`, `useJoinRoomMutation`, `useLeaveRoomMutation`, `computeAdaptiveRoomPollingInterval`, `useStartAttemptMutation`, `roomService`, `gatewayClient.onBroadcast`.
  * **Backend C & SQLite:**
    * [server/src/exam/exam_waiting.c](server/src/exam/exam_waiting.c) — `handle_room_join_or_leave()` (chặn phòng `PRIVATE` chưa phân công, vào/rời phòng chờ, phát `PARTICIPANT_JOINED` và `STUDENT_LEFT`).
    * [server/src/exam/exam_session.c](server/src/exam/exam_session.c) — `handle_attempt_start()`.
    * [server/src/room/room_manager.c](server/src/room/room_manager.c) — `handle_room_list()` (lấy danh sách & chi tiết phòng).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `room_members`, `exam_attempts`.

### 3.2. Bắt đầu bài thi & Thay đổi phương án trả lời trước đó (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/rooms/:roomId/exam`
* **Mô tả:** Bắt đầu lượt thi theo mã phòng (**tự random đề riêng từng thí sinh** với tỷ lệ **Dễ / Trung bình / Khó đều nhau** và **trộn thứ tự câu hỏi**, **lưu toàn bộ đề và đáp án tạm tại máy sinh viên** để làm tiếp và tự đồng bộ khi mất kết nối); hiển thị đồng hồ đếm ngược đồng bộ `remainingSeconds` từ Server C; di chuyển nhanh giữa các câu, đổi đáp án và gắn cờ xem lại.
* **Các file xử lý:**
  * **Frontend (Pages, Components & Store):**
    * [client/src/pages/student/StudentLiveExamPage.tsx](client/src/pages/student/StudentLiveExamPage.tsx) — Phiên thi trực tuyến dùng dữ liệu server kết hợp `cachedAttempt` trên máy khi mất mạng, bắt sự kiện rời tab (`visibilitychange` -> `reportTabSwitch`) & lắng nghe `FORCE_SUBMIT`/`EXAM_ENDED`.
    * [client/src/components/exam/ExamRunner.tsx](client/src/components/exam/ExamRunner.tsx) — Engine làm bài dùng chung hỗ trợ hàng đợi đồng bộ offline (`flushPendingSync` khi nhận `SERVER_RECONNECTED`, lưu yêu cầu nộp bài khi rớt mạng) và gắn cờ `attemptService.toggleFlag`.
    * [client/src/components/exam/ExamShell.tsx](client/src/components/exam/ExamShell.tsx) — Khung giao diện phòng thi (header đếm ngược, nút nộp bài, vùng điều hướng).
    * [client/src/components/exam/QuestionNavigator.tsx](client/src/components/exam/QuestionNavigator.tsx) — Bảng số thứ tự câu hỏi hiển thị trạng thái chưa làm / đã làm / gắn cờ.
    * [client/src/components/exam/QuestionRenderer.tsx](client/src/components/exam/QuestionRenderer.tsx) — Hiển thị câu hỏi `SINGLE`, `MULTI`, `FILL`.
    * [client/src/components/exam/exam-session.utils.ts](client/src/components/exam/exam-session.utils.ts) — `extractInitialAnswersFromAttempt` (khôi phục cả `initialFlags`), `isQuestionAnswered`, `normalizeQuestionType`.
    * [client/src/store.ts](client/src/store.ts) — `useExamStore` (`cachedAttempt`, `pendingSyncAnswers`, `pendingSyncFlags`, `pendingSubmitAttemptId`, `startSession`, `syncServerClock`, `selectAnswer`, `toggleMultiAnswer`, `setTextAnswer`, `toggleFlag`, `decrementTimer`).
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useStartAttemptMutation`, `useSubmitAnswerMutation`, `useAttemptResultQuery`, `attemptService` (`startAttempt`, `submitAnswer`, `toggleFlag`, `reportTabSwitch`).
  * **Backend C & SQLite:**
    * [server/src/exam/exam_session.c](server/src/exam/exam_session.c) — `handle_attempt_start()` (`pick_questions()` theo độ khó cân bằng + `shuffle_qids()` trộn ngẫu nhiên theo từng thí sinh, khôi phục F5, trả `remainingSeconds`), `handle_attempt_submit_answer()` (lưu SQLite + đẩy `ANSWER_PROGRESS`), `handle_attempt_toggle_flag()` (lưu `is_flagged`), `handle_attempt_tab_switch()` (ghi log & đẩy cảnh báo `TAB_SWITCH`).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

### 3.3. Nộp bài, Chấm điểm & Xem lại chi tiết bài thi (2,0 điểm)
* **Tab liên quan:** `http://localhost:5173/student/rooms/:roomId/summary`, `http://localhost:5173/student/rooms/:roomId/review`
* **Mô tả:** Nộp bài chủ động (có hộp thoại xác nhận) hoặc tự động thu bài khi hết giờ / giáo viên đóng phòng (`FORCE_SUBMIT` / `EXAM_ENDED`); server đối chiếu đáp án chấm điểm; hiển thị trang tóm tắt điểm số và trang xem lại chi tiết từng câu hỏi.
* **Các file xử lý:**
  * **Frontend:**
    * [client/src/pages/student/StudentLiveExamPage.tsx](client/src/pages/student/StudentLiveExamPage.tsx) — Hộp thoại xác nhận nộp bài & lắng nghe `FORCE_SUBMIT` / `EXAM_ENDED` để tự nộp và chuyển trang kết quả.
    * [client/src/pages/student/StudentExamSummaryPage.tsx](client/src/pages/student/StudentExamSummaryPage.tsx) — Trang tóm tắt điểm số sau khi nộp (dùng [AttemptSummaryParts.tsx](client/src/components/exam/AttemptSummaryParts.tsx)).
    * [client/src/pages/student/StudentExamReviewPage.tsx](client/src/pages/student/StudentExamReviewPage.tsx) — Trang xem lại từng câu hỏi kèm đáp án đã chọn so với đáp án đúng.
    * [client/src/components/exam/AttemptSummaryParts.tsx](client/src/components/exam/AttemptSummaryParts.tsx) — `InfoRow`, `AutoGradedScoreCard`, `useClearCompletedExamSession` dùng chung cho tóm tắt kết quả.
    * [client/src/layouts/ExamLayout.tsx](client/src/layouts/ExamLayout.tsx) — Layout tập trung cho màn hình làm bài thi.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useSubmitExamMutation`, `useAttemptResultQuery`, `attemptService` (`submitExam`, `getResult`).
  * **Backend C & SQLite:**
    * [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) — `grade_attempt_question_locked()`, `grade_attempt_summary_locked()`, `build_attempt_result_locked()` (trả kèm `isFlagged`, `remainingSeconds`), `handle_attempt_submit_exam()` (đẩy `STUDENT_SUBMITTED`), `handle_attempt_get_result()`.
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `finish_room_by_code_locked()`, `auto_finish_expired_rooms()` (tự thu bài & chấm khi hết giờ hoặc giáo viên đóng phòng).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `attempt_answers`, `question_options`.

### 3.4. Chế độ Phòng Luyện tập do Giáo viên tạo & phân công (0,5 điểm)
* **Tab liên quan:** dùng chung luồng phòng của Sinh viên (`/student/rooms/:roomId/waiting`, `/exam`, `/summary`, `/review`) cho các phòng có `mode = PRACTICE` do Giáo viên tạo và thêm sinh viên vào (không còn cho sinh viên tự tạo phiên luyện tập ngoài phòng).
* **Mô tả:** Sinh viên vào phòng Luyện tập do giáo viên mở/add để làm bài **không giới hạn thời gian**, **được bấm Xem đáp án ngay trong khi làm hoặc sau khi nộp**, và **được làm lại vô số lần** (bấm *Làm lại bài luyện tập* hoặc quay lại phòng làm lượt mới).
* **Các file xử lý:**
  * **Frontend:**
    * [client/src/pages/student/StudentWaitingRoomPage.tsx](client/src/pages/student/StudentWaitingRoomPage.tsx), [client/src/pages/student/StudentLiveExamPage.tsx](client/src/pages/student/StudentLiveExamPage.tsx), [client/src/components/exam/ExamRunner.tsx](client/src/components/exam/ExamRunner.tsx), [client/src/components/exam/QuestionRenderer.tsx](client/src/components/exam/QuestionRenderer.tsx) (`unlimitedTime`, nút `Xem đáp án`), [client/src/pages/student/StudentExamSummaryPage.tsx](client/src/pages/student/StudentExamSummaryPage.tsx), [client/src/pages/student/StudentExamReviewPage.tsx](client/src/pages/student/StudentExamReviewPage.tsx) (nút `Làm lại bài luyện tập`).
  * **Backend C & SQLite:**
    * [server/src/exam/exam_session.c](server/src/exam/exam_session.c) (`handle_attempt_start()` bắt buộc có `roomCode`, bỏ qua chặn đã nộp đối với `PRACTICE`, đặt `deadline_epoch = 0`), [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) (`build_attempt_result_locked()` cho phép trả `isCorrect` ở chế độ `PRACTICE`).
    * [server/src/room/room_manager.c](server/src/room/room_manager.c) & [server/src/room/room_monitor.c](server/src/room/room_monitor.c) (phòng `PRACTICE` lưu `duration_seconds = 0`, `ends_epoch = 0`).

### 3.5. Giao diện đồ họa — Phòng chờ, Làm bài thi, Xem đáp án & Luyện tập sinh viên (1,0 điểm)
* **Các file xử lý (Tiếng Việt, mượt trên cả máy tính và điện thoại):**
  * Cụm trang sinh viên & thi: [StudentDashboardPage.tsx](client/src/pages/student/StudentDashboardPage.tsx), [StudentWaitingRoomPage.tsx](client/src/pages/student/StudentWaitingRoomPage.tsx), [StudentLiveExamPage.tsx](client/src/pages/student/StudentLiveExamPage.tsx), [StudentExamSummaryPage.tsx](client/src/pages/student/StudentExamSummaryPage.tsx), [StudentExamReviewPage.tsx](client/src/pages/student/StudentExamReviewPage.tsx).
  * Khung thi & thẻ giao diện dùng lại: [ExamLayout.tsx](client/src/layouts/ExamLayout.tsx), [ExamRunner.tsx](client/src/components/exam/ExamRunner.tsx), [AttemptSummaryParts.tsx](client/src/components/exam/AttemptSummaryParts.tsx), [ExamShell.tsx](client/src/components/exam/ExamShell.tsx), [QuestionNavigator.tsx](client/src/components/exam/QuestionNavigator.tsx), [QuestionRenderer.tsx](client/src/components/exam/QuestionRenderer.tsx), [CourseCard.tsx](client/src/components/student/CourseCard.tsx), [InfoNoticeBanner.tsx](client/src/components/student/InfoNoticeBanner.tsx).
  * Định tuyến sinh viên: [client/src/routes.tsx](client/src/routes.tsx).

---

## 4. Lệnh kiểm tra nhanh khi chạy nhiều máy (LAN) hoặc 1 máy

```bash
# 0. Biên dịch & chạy toàn bộ unit test C cho cả Server và Client Native từ root (Ubuntu/WSL):
make clean && make all && make test

# 1. Trên MÁY CHỦ (Ubuntu/WSL hoặc Linux): chạy Server C
cd server && make run                      # hoặc: ./build/exam_server 8080

# 2. Trên MÁY CLIENT (SAU khi Server đang bật; bỏ hoàn toàn chọn nhiều server):
cd client && npm run desktop               # (Build dist + mở Electron; nếu Server tắt sẽ báo lỗi và không mở cửa sổ)
```
