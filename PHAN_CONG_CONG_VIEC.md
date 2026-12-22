# Phân công công việc & Ánh xạ file theo chức năng

Tài liệu này phân chia công việc cho **3 thành viên (HƯNG, AN, KIÊN — mỗi người 7,5 điểm)** dựa trên mã nguồn hiện tại của dự án trên nhánh `main` (Frontend React/Vite kết nối TCP qua Gateway tới Backend thuần C + SQLite3).

---

## 0. Kiến trúc tổng quan & Hạ tầng dùng chung

### 0.1. Luồng kết nối mạng (100% không HTTP, dùng Jansson JSON qua TCP)
`Electron Desktop UI` ([client/electron/main.cjs](client/electron/main.cjs) + [client/dist](client/vite.config.ts)) ──(IPC + `stdin`/`stdout` text khung `RPC/RES/PUSH <len>`)──> `Client Native thuần C` ([client/native/src/main.c](client/native/src/main.c)) ──(TCP `socket`/`connect`/`send_all`/`recv_all` khung `[4 byte big-endian][JSON UTF-8]` tới `127.0.0.1:8080`)──> `Server thuần C` ([server/src/core/main.c](server/src/core/main.c)) ──> `SQLite3` ([server/sql/schema.sql](server/sql/schema.sql)).

### 0.2. Các file hạ tầng dùng chung

| Tầng | File | Vai trò & Hàm/Thành phần chính |
| :--- | :--- | :--- |
| **C Server - Entry & Socket** | [server/src/core/main.c](server/src/core/main.c) | (165 dòng) Khởi tạo `srand(time(NULL))`, socket TCP, vòng lặp `accept()` tạo `pthread` theo từng client, ghi log `OFFLINE` khi SV rớt mạng lúc thi `EXAM`, background timer thread 1s gọi `auto_finish_expired_rooms()`. |
| **C Server - Framing & Protocol** | [server/include/protocol.h](server/include/protocol.h), [server/src/core/protocol.c](server/src/core/protocol.c) | (40 + 69 dòng) Danh sách opcode và đóng khung gói tin 4-byte Big-Endian (`send_all`, `recv_all`, `send_frame`, `recv_frame`) chống dính/cắt gói TCP kèm chuỗi JSON UTF-8 (`-ljansson`). |
| **C Server - Router & Session** | [server/include/server.h](server/include/server.h), [server/include/handlers.h](server/include/handlers.h), [server/src/core/session.c](server/src/core/session.c), [server/src/core/router.c](server/src/core/router.c) | Quản lý phiên/quyền/broadcast ([session.c](server/src/core/session.c), 157 dòng: `session_save`, `session_lookup`, `session_remove`, `resolve_actor_user`, `require_uid`, `require_teacher`, `broadcast_all`, `handle_server_stats`), 8 hàm JSON inline trong [server.h](server/include/server.h) và bộ điều phối opcode ([router.c](server/src/core/router.c), 140 dòng: `server_handle_client`, `dispatch_opcode` khóa/mở `g_db_mutex` tập trung). |
| **C Server - SQLite & Schema** | [server/include/db.h](server/include/db.h), [server/src/core/db.c](server/src/core/db.c), [server/sql/schema.sql](server/sql/schema.sql) | (44 + 159 dòng) Mở SQLite3 (`PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, `sqlite3_busy_timeout`), nạp `schema.sql` qua `db_run_sql()`, cung cấp 13 hàm helper prepared-statement (`db_prepare`, `db_next_row`, `db_close_stmt`, `db_run_sql`, `db_run_and_close`, `db_insert_and_close`, `db_get_int_and_close`, `db_set_*`, `db_read_*`, `db_is_null`), tiện ích UTC (`format_iso_utc`, `now_iso_utc`) và `round2()`. |
| **C Server - Build & Test** | [server/Makefile](server/Makefile), [server/tests/test_server.c](server/tests/test_server.c) | Biên dịch GCC chuẩn C11 (`-lsqlite3 -ljansson -lcrypto -pthread`, OpenSSL `SHA256()`) và bộ unit test C (659 dòng, 3/3 suites PASS). |
| **Client Native (Thuần C)** | [client/native/Makefile](client/native/Makefile), [client/native/include/client.h](client/native/include/client.h), [client/native/src/protocol.c](client/native/src/protocol.c), [client/native/src/main.c](client/native/src/main.c), [client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c) | Tiến trình C đơn luồng `select()` (305 dòng `.c` + 20 `.h`) kết nối duy nhất tới `127.0.0.1:8080`: bắt buộc server bật sẵn lúc khởi động, sau đó nếu rớt mạng giữa chừng sẽ phát `SERVER_DISCONNECTED`, tự thử nối lại mỗi 2s và phát `SERVER_RECONNECTED` khi có mạng trở lại. |
| **Client Desktop & Core** | [client/electron/main.cjs](client/electron/main.cjs), [client/electron/preload.cjs](client/electron/preload.cjs), [client/vite.config.ts](client/vite.config.ts), [client/src/App.tsx](client/src/App.tsx), [client/src/main.tsx](client/src/main.tsx), [client/src/api.ts](client/src/api.ts), [client/src/routes.tsx](client/src/routes.tsx), [client/src/store.ts](client/src/store.ts), [client/src/types.ts](client/src/types.ts) | Electron chạy thẳng bản build `dist/index.html` (`HashRouter`) + IPC gọi `native/build/exam_client`; toàn bộ `api.ts` (`GATEWAY_OPCODES`, `gatewayClient`, `*Service`, `queryKeys`, hooks React Query), `routes.tsx`, `store.ts` (`useAuthStore`, `useExamStore`) và `types.ts` được gom phẳng tại gốc `src/` (14 thư mục, 89 file, 7.542 dòng). |
| **Client UI & Utils dùng chung** | [client/src/components/shared/PageStateCard.tsx](client/src/components/shared/PageStateCard.tsx), [client/src/components/shared/SearchFilterBar.tsx](client/src/components/shared/SearchFilterBar.tsx), [client/src/components/shared/ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx), [client/src/utils/room-status.ts](client/src/utils/room-status.ts), [client/src/utils/toast.tsx](client/src/utils/toast.tsx), [client/src/utils/excel.ts](client/src/utils/excel.ts), [client/src/utils/date.ts](client/src/utils/date.ts) | Khung trạng thái loading/empty, khung chọn file Excel (cấm CSV, tải file mẫu), thanh lọc tìm kiếm, format trạng thái/thời gian, `parseStudentExcelFile`, `parseQuestionExcelFile`, `downloadExcelFile`, `downloadStudentSampleExcel`, `downloadQuestionSampleExcel`. |

### 0.3. Tóm tắt phạm vi theo thành viên

| Thành viên | Trọng tâm phân hệ | File Backend C chính | Cụm Frontend chính |
| :--- | :--- | :--- | :--- |
| **NGƯỜI 1 — HƯNG (7,5đ)** | Tài khoản, Phân quyền, Hồ sơ, Nhập/Phân sinh viên, Log & Thống kê Socket, Lịch sử làm bài | [auth_crypto.c](server/src/auth/auth_crypto.c) (45), [auth_account.c](server/src/auth/auth_account.c) (306), [student_admin.c](server/src/auth/student_admin.c) (211), [log_history.c](server/src/audit/log_history.c) (210), [auth.h](server/include/auth.h) (8) — **772 dòng `.c` (+8 `.h`)** | `pages/auth/*`, `pages/ProfilePage.tsx`, `pages/StudentPasswordChangeSection.tsx`, `pages/teacher/TeacherStudentsImportPage.tsx`, `TeacherRoomAssignPage.tsx`, `TeacherRoomLogsPage.tsx`, `TeacherSystemLogsPage.tsx`, `pages/student/StudentHistory*`, `components/shared/{ProtectedRoute,Sidebar,StudentTaskbar}`, `DashboardLayout` |
| **NGƯỜI 2 — AN (7,5đ)** | Ngân hàng câu hỏi, Câu hỏi (lọc độ khó/CĐ) & Nhập Excel (`.xlsx`), Tạo/Sửa/Mở phòng (`PUBLIC`/`PRIVATE`), Giám sát realtime & Xuất Excel kết quả | [bank_manager.c](server/src/bank/bank_manager.c) (369), [question_bank.c](server/src/bank/question_bank.c) (303), [room_manager.c](server/src/room/room_manager.c) (560), [room_monitor.c](server/src/room/room_monitor.c) (276) — **1.508 dòng `.c`** | `pages/teacher/question-banks/*`, `pages/teacher/TeacherRoomsPage.tsx`, `TeacherApiRoomCard.tsx`, `TeacherRoomCreatePage.tsx`, `TeacherRoomQuestionsPage.tsx`, `TeacherRoomMonitorPage.tsx`, `TeacherRoomResultsPage.tsx` |
| **NGƯỜI 3 — KIÊN (7,5đ)** | Danh sách phòng SV, Phòng chờ, Làm bài thi live (đổi ĐA, lưu cờ `is_flagged`, cảnh báo rời tab `TAB_SWITCH`, đồng bộ giờ), Nộp bài/Chấm điểm/Xem lại, Phòng Luyện tập (vô số lần, không giới hạn giờ, xem đáp án) | [exam_waiting.c](server/src/exam/exam_waiting.c) (129), [exam_session.c](server/src/exam/exam_session.c) (506), [exam_grading.c](server/src/exam/exam_grading.c) (472) — **1.107 dòng `.c`** | `pages/student/StudentDashboardPage.tsx`, `StudentWaitingRoomPage.tsx`, `StudentLiveExamPage.tsx`, `StudentExamSummaryPage.tsx`, `StudentExamReviewPage.tsx`, `components/exam/*`, `components/student/*`, `store.ts`, `layouts/ExamLayout.tsx` |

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
    * [server/include/auth.h](server/include/auth.h), [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c) & [server/src/auth/auth_account.c](server/src/auth/auth_account.c) — `auth_random_hex()` (dùng `rand()`), `auth_hash_password()` (băm trực tiếp bằng OpenSSL `SHA256()`, link `-lcrypto`), `auth_verify_password()`, `user_exists()`, `handle_auth_register()`, `handle_auth_login()` (bao gồm `action="logout"` thu hồi token; không ghi log tài khoản).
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
    * [server/src/core/session.c](server/src/core/session.c) & [server/src/core/router.c](server/src/core/router.c) — `resolve_actor_user()`, `require_uid()`, `require_teacher()`, kiểm tra token và vai trò ở tầng server trước khi gọi handler.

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

### 1.6. Ghi log phòng thi thuần tệp, Lưu log theo vai trò & Xuất log `.txt` (1,5 điểm)
* **Tab liên quan:** Tab **Nhật ký phòng thi** trong màn hình Giám sát giáo viên (`/teacher/rooms/:roomId/monitor`) và tab **Nhật ký bài làm** trong trang Số liệu bài làm sinh viên (`/student/rooms/:roomId/summary`).
* **Mô tả:** Chuẩn hóa toàn bộ nhật ký sang lưu thuần tệp văn bản theo chuẩn ISO UTC `[YYYY-MM-DDTHH:mm:ssZ] [ACTION] <actor> | <ip/CLIENT> | <detail>` (đã loại bỏ bảng `audit_logs` khỏi SQLite, chuyển đếm `TAB_SWITCH` sang `exam_attempts.tab_switch_count` và theo dõi `OFFLINE`/`ONLINE` qua `room_client_presence`).
  * **Server (`server/logs/room_<roomId>.log`, `server/logs/server.log`):** ghi đầy đủ hành vi quản trị phòng của giáo viên (`ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`) cho mọi phòng và hành vi sinh viên cho phòng `EXAM` (`JOIN_ROOM`, `LEAVE_ROOM`, `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `HEARTBEAT_TIMEOUT`, `SUBMIT_EXAM`, `FORCE_SUBMIT`, `AUTO_ZERO`).
  * **Client Teacher (`client/data/logs/teacher/room-<roomId>.txt`):** lưu riêng từng phòng thi (trọn bộ hành vi giáo viên + sinh viên), tự đồng bộ tăng dần theo byte offset không trùng dòng, hỗ trợ lọc theo nhóm và xuất `.txt`.
  * **Client Student (`client/data/logs/student/<username>_room-<roomId>_attempt-<attemptId>_<startedAt>.txt`):** tạo 1 file mới cho mỗi lượt làm bài (cả `EXAM` lẫn `PRACTICE`), hiển thị giờ VN `UTC+7` và xuất `.txt`.
* **Các file xử lý:**
  * **Frontend & Electron:**
    * [client/electron/main.cjs](client/electron/main.cjs) & [client/electron/preload.cjs](client/electron/preload.cjs) — Bộ IPC `role-log:append`, `role-log:write`, `role-log:read` tách thư mục `client/data/logs/{student,teacher}/`.
    * [client/src/pages/teacher/TeacherRoomLogsPanel.tsx](client/src/pages/teacher/TeacherRoomLogsPanel.tsx) & [client/src/pages/teacher/room-logs.utils.ts](client/src/pages/teacher/room-logs.utils.ts) — Panel nhật ký phòng thi tăng dần theo byte offset, lọc nhóm (gồm nhóm quản trị phòng của giáo viên), tự đồng bộ xuống `client/data/logs/teacher/room-<roomId>.txt` và xuất `.txt`.
    * [client/src/components/exam/StudentAttemptLogPanel.tsx](client/src/components/exam/StudentAttemptLogPanel.tsx) & [client/src/utils/student-exam-log.ts](client/src/utils/student-exam-log.ts) — Ghi/đọc/lọc nhật ký bài làm cục bộ của sinh viên tại `client/data/logs/student/`.
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `roomService.getRoomLogsText` và đồng bộ nền `syncTeacherRoomLogSnapshot` sau các thao tác quản trị phòng.
    * [client/src/types.ts](client/src/types.ts) — `RoomLogsTextResponse`.
  * **Backend C & SQLite:**
    * [server/src/audit/log_history.c](server/src/audit/log_history.c) — `log_activity()`, `log_activity_idemp()` (ring-buffer chống trùng `event_id`), `log_set_dir()`, `presence_touch()`, `log_student_online_if_needed()`, `handle_get_audit_logs()` đọc file theo byte offset.
    * [server/src/core/main.c](server/src/core/main.c) — Ghi log `OFFLINE` và đồng bộ `room_client_presence` trong `client_thread_fn()` khi sinh viên ngắt kết nối lúc đang làm bài `EXAM` `IN_PROGRESS`.
    * [server/src/room/room_manager.c](server/src/room/room_manager.c), [server/src/room/room_monitor.c](server/src/room/room_monitor.c), [server/src/auth/student_admin.c](server/src/auth/student_admin.c) — Ghi hành vi quản trị phòng của giáo viên (`ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`, `FORCE_SUBMIT`, `AUTO_ZERO`).
    * [server/src/exam/exam_session.c](server/src/exam/exam_session.c) & [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) — Ghi `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH` (tăng `exam_attempts.tab_switch_count`), `ONLINE`, `SUBMIT_EXAM` chỉ cho chế độ `EXAM`.
    * **Bảng SQLite liên quan ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts` (`tab_switch_count`), `room_client_presence`, `users` (không còn bảng `audit_logs`).

### 1.7. Lưu trữ thông tin bài thi & Lịch sử làm bài (0,5 điểm)
* **Tab liên quan:** `http://localhost:5173/student/history`
* **Mô tả:** Lưu trữ và hiển thị danh sách lịch sử thi chính thức & luyện tập của sinh viên kèm nút xem lại chi tiết từng lượt làm bài (đã bỏ phần tính KPI tổng hợp, lọc theo môn và biểu đồ).
* **Các file xử lý:**
  * **Frontend:**
    * [client/src/pages/student/StudentHistoryPage.tsx](client/src/pages/student/StudentHistoryPage.tsx) — Trang lịch sử làm bài.
    * [client/src/pages/student/StudentHistoryTable.tsx](client/src/pages/student/StudentHistoryTable.tsx) — Bảng danh sách các lần làm bài & liên kết xem lại/chi tiết.
  * **Hooks, Service & Types:**
    * [client/src/api.ts](client/src/api.ts) — `useMyAttemptsQuery`, `attemptService.getMyAttempts`.
    * [client/src/types.ts](client/src/types.ts) — `AttemptHistoryResponse`, `AttemptHistoryItem`.
  * **Backend C & SQLite:**
    * [server/src/audit/log_history.c](server/src/audit/log_history.c) — `handle_get_my_attempts()` (trả về danh sách `items` lịch sử làm bài).
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_attempts`, `exam_rooms`.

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

### 2.2. Xem danh sách & Tạo/Sửa phòng thi (2,0 điểm)
* **Tab liên quan:**
  * `http://localhost:5173/teacher/rooms`
  * `http://localhost:5173/teacher/rooms/create`
  * `http://localhost:5173/teacher/rooms/:roomId/edit`
* **Mô tả:** Xem danh sách phòng thi, tìm theo tên/mã/chủ phòng và lọc theo trạng thái; tạo mới một hoặc nhiều phòng thi, chỉnh sửa cấu hình hoặc xóa phòng thi.
* **Các file xử lý:**
  * **Frontend:**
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
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `handle_room_start()` (chuyển trạng thái mở phòng & gửi broadcast `EXAM_STARTED` qua `broadcast_all`).
    * [server/src/bank/question_bank.c](server/src/bank/question_bank.c) — `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `questions`, `question_options`.

### 2.4. Giám sát phòng thi & Xem kết quả phòng thi (1,5 điểm)
* **Tab liên quan:** `http://localhost:5173/teacher/rooms/:roomId/monitor`, `http://localhost:5173/teacher/rooms/:roomId/results`
* **Mô tả:** Theo dõi trực tiếp trạng thái phòng thi, danh sách thí sinh đã vào, thời gian làm bài còn lại theo đồng hồ máy chủ (**đã xóa hoàn toàn luồng giáo viên đóng/ngắt phòng thi sớm**); xem bảng tổng hợp kết quả + 4 thẻ KPI (tính sẵn từ Server C) và xuất file Excel (`.xlsx`).
* **Các file xử lý:**
  * **Frontend & Utils:**
    * [client/src/pages/teacher/TeacherRoomMonitorPage.tsx](client/src/pages/teacher/TeacherRoomMonitorPage.tsx) — Theo dõi trạng thái phòng realtime qua TCP Push (`PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`), hiển thị bảng `monitorRows` (tiến độ câu, cảnh báo rời tab, điểm), đồng hồ đếm ngược đồng bộ `serverNow`/`endsAt` (không còn nút đóng phòng sớm).
    * [client/src/pages/teacher/TeacherRoomResultsPage.tsx](client/src/pages/teacher/TeacherRoomResultsPage.tsx) — Hiển thị 4 thẻ KPI từ `summary` của Server C (`submittedCount`/`totalStudents`, `averageScore10`, `highestScore10`, `passRate`), bảng kết quả `rows` và xuất Excel `.xlsx`.
    * [client/src/utils/excel.ts](client/src/utils/excel.ts) — `downloadExcelFile`.
  * **Hooks & Service ([client/src/api.ts](client/src/api.ts)):**
    * `useRoomDetailQuery`, `useRoomResultsQuery`, `roomService.getRoomResults`.
  * **Backend C & SQLite:**
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `finish_room_by_code()`, `auto_finish_expired_rooms()` (tự đóng phòng khi hết giờ, phát broadcast `EXAM_ENDED` + `FORCE_SUBMIT`; đã xóa `handle_room_finish()`), `handle_room_results()` (tính sẵn `summary` KPI cho phòng).
    * [server/src/room/room_manager.c](server/src/room/room_manager.c) — `handle_room_list()` trả `monitorRows` chi tiết trạng thái, tiến độ (dùng `grade_attempt_summary_locked()`), điểm và `tabSwitchCount` từng thí sinh.
    * **Bảng SQLite ([server/sql/schema.sql](server/sql/schema.sql)):** `exam_rooms`, `room_members`, `exam_attempts`, `users`.

### 2.5. Giao diện đồ họa — Ngân hàng đề & Quản lý phòng thi giáo viên (1,0 điểm)
* **Các file xử lý (Tiếng Việt, hộp thoại xác nhận, chọn ngày giờ, thông báo thao tác):**
  * Cụm trang quản lý ngân hàng đề: [TeacherQuestionBanksPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx), [TeacherQuestionBankDetailPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx), [TeacherQuestionFormPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx), [TeacherQuestionEditPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx), [TeacherQuestionImportPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx), [QuestionOptionsFieldset.tsx](client/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx), [QuestionTopicFieldset.tsx](client/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx).
  * Cụm trang quản lý phòng thi: [TeacherRoomsPage.tsx](client/src/pages/teacher/TeacherRoomsPage.tsx), [TeacherApiRoomCard.tsx](client/src/pages/teacher/TeacherApiRoomCard.tsx), [TeacherRoomCreatePage.tsx](client/src/pages/teacher/TeacherRoomCreatePage.tsx), [TeacherRoomQuestionsPage.tsx](client/src/pages/teacher/TeacherRoomQuestionsPage.tsx), [TeacherRoomMonitorPage.tsx](client/src/pages/teacher/TeacherRoomMonitorPage.tsx), [TeacherRoomResultsPage.tsx](client/src/pages/teacher/TeacherRoomResultsPage.tsx).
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
* **Mô tả:** Nộp bài chủ động (có hộp thoại xác nhận) hoặc tự động thu bài khi hết giờ (`FORCE_SUBMIT` / `EXAM_ENDED`); server đối chiếu đáp án chấm điểm; hiển thị trang tóm tắt điểm số và trang xem lại chi tiết từng câu hỏi.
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
    * [server/src/room/room_monitor.c](server/src/room/room_monitor.c) — `finish_room_by_code()`, `auto_finish_expired_rooms()` (tự thu bài & chấm khi hết giờ).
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
