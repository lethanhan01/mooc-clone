# Phân công công việc & Ánh xạ file theo chức năng

Tài liệu này phân chia công việc cho **3 thành viên (HƯNG, AN, KIÊN — mỗi người 7,5 điểm)** bám sát mã nguồn thực tế trên nhánh `main` (commit `0789dbc`, Frontend Electron + React kết nối TCP qua Client Native C11 tới Server thuần C11 + Jansson JSON + SQLite3 WAL **schema v4**).

---

## 0. Kiến trúc tổng quan & Hạ tầng dùng chung

### 0.1. Luồng kết nối mạng (100% không HTTP, Jansson JSON qua TCP)

`Electron Desktop UI` ([client/electron/main.cjs](client/electron/main.cjs) + `client/dist/index.html`) <-> (IPC `window.gatewayApi` + `stdin`/`stdout` `RPC`/`READY`/`RES`/`PUSH`) <-> `Client Native C11` ([client/native/src/main.c](client/native/src/main.c), đơn luồng `select()`) <-> (TCP `127.0.0.1:8080`, khung `[4 byte Big-Endian][JSON UTF-8]`) <-> `Server C11` ([server/src/core/main.c](server/src/core/main.c), đa luồng `pthread`) <-> `SQLite3 WAL v4` ([server/sql/schema.sql](server/sql/schema.sql), 12 bảng) + tệp log thuần `UTC+7` (`server/logs/room_<roomId>.log`, `server/logs/server.log`).

### 0.2. Các file hạ tầng dùng chung

| Tầng | File | Vai trò & Thành phần chính |
| :--- | :--- | :--- |
| **C Server - Entry & Socket** | [server/src/core/main.c](server/src/core/main.c) (283 dòng) | Khởi tạo `srand(time(NULL))`, `SIGPIPE` ignore, `g_clients[256]`, `g_sessions[512]`, mở DB `db_init()`, vòng `accept()` tạo detached `pthread` theo từng client; khi `STUDENT` rớt socket sẽ ghi log `OFFLINE`, cập nhật `room_client_presence` và broadcast `PRESENCE_UPDATED` ngoài `g_db_mutex`; luồng nền `timer_thread_fn` 1 giây gọi `auto_finish_expired_rooms()`. |
| **C Server - Framing & Protocol** | [server/include/protocol.h](server/include/protocol.h) (148), [server/src/core/protocol.c](server/src/core/protocol.c) (168) | Bảng opcode (`0x01`..`0xFF`, `OP_SERVER_BROADCAST = 0x80`), khung `[4 byte Big-Endian][JSON UTF-8]` (`MAX_FRAME_SIZE = 4 MiB`): `send_all`, `recv_all`, `send_frame` (khóa `send_lock`), `recv_frame`, `format_client_addr`. |
| **C Server - Session & Router** | [server/include/server.h](server/include/server.h) (272), [server/include/handlers.h](server/include/handlers.h) (537), [server/src/core/session.c](server/src/core/session.c) (287), [server/src/core/router.c](server/src/core/router.c) (220) | 8 hàm JSON inline trong `server.h`; quản lý phiên (`session_save`, `session_lookup`, `session_remove`), phân quyền (`resolve_actor_user`, `require_uid`, `require_teacher`); hàng đợi broadcast (`session_queue_broadcast` -> `session_flush_broadcasts` -> `broadcast_all` ngoài `g_db_mutex`); `server_handle_client` & `dispatch_opcode` trong `router.c`. |
| **C Server - SQLite & Schema v4** | [server/include/db.h](server/include/db.h) (255), [server/src/core/db.c](server/src/core/db.c) (448), [server/sql/schema.sql](server/sql/schema.sql) (331), [server/sql/seed.sql](server/sql/seed.sql) (843) | `DB_SCHEMA_VERSION = 4`, `PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`, `sqlite3_busy_timeout = 5000`; **12 bảng** (đã bỏ `audit_logs`), **10 index**, **1 trigger** (`trg_exam_attempts_one_per_exam`); bộ helper prepared-statement (`db_prepare`, `db_next_row`, `db_close_stmt`, `db_run_sql`, `db_run_and_close`, `db_insert_and_close`, `db_get_int_and_close`, `db_set_*`, `db_read_*`, `db_is_null`, `db_get_user_version`), `format_iso_utc`, `now_iso_utc`, `parse_iso_utc` (Howard Hinnant), `round2`. |
| **C Server - Build & Test** | [server/Makefile](server/Makefile) (128), [server/tests/test_server.c](server/tests/test_server.c) (2.691) | GCC C11 (`-Wall -Wextra -Werror -std=c11 -lsqlite3 -ljansson -lcrypto -pthread`); target `all`, `test` (**15 test functions**), `seed`, `run`, `clean`. |
| **Client Native (C11)** | [client/native/Makefile](client/native/Makefile) (56), [client/native/include/client.h](client/native/include/client.h) (159), [client/native/src/protocol.c](client/native/src/protocol.c) (204), [client/native/src/main.c](client/native/src/main.c) (387), [client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c) (230) | Đơn luồng `select()` (không `pthread`, link `-ljansson`), kết nối `127.0.0.1:8080`, ghép mảnh/tách dính gói `stdin` & TCP, tự reconnect mỗi 2s khi mất kết nối (`SERVER_DISCONNECTED`/`SERVER_RECONNECTED`), 2 unit test dùng `socketpair`. |
| **Electron & Core Frontend** | [client/electron/main.cjs](client/electron/main.cjs), [client/electron/preload.cjs](client/electron/preload.cjs), [client/src/App.tsx](client/src/App.tsx), [client/src/main.tsx](client/src/main.tsx), [client/src/api.ts](client/src/api.ts), [client/src/routes.tsx](client/src/routes.tsx), [client/src/store.ts](client/src/store.ts), [client/src/types.ts](client/src/types.ts) | IPC `gateway:request`, `gateway:push`, `exam-session:{read,write,delete}` (`active_exam_session.json`), `role-log:{append,write,read}` (`client/data/logs/{student,teacher}/*.txt`). `App.tsx` kiểm tra `OP_PING` lúc mở app và giữ giao diện làm bài bằng banner vàng khi mất mạng giữa giờ thi. Tổng `client/src/`: **108 file**. |
| **UI & Utils dùng chung** | [PageStateCard.tsx](client/src/components/shared/PageStateCard.tsx), [SearchFilterBar.tsx](client/src/components/shared/SearchFilterBar.tsx), [ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx), [PlainTextLogViewer.tsx](client/src/components/shared/PlainTextLogViewer.tsx), [excel.ts](client/src/utils/excel.ts), [date.ts](client/src/utils/date.ts), [room-status.ts](client/src/utils/room-status.ts), [student-exam-log.ts](client/src/utils/student-exam-log.ts), [toast.tsx](client/src/utils/toast.tsx), [tone-styles.ts](client/src/utils/tone-styles.ts) | 16 UI primitives trong `client/src/components/ui/`; khung xem/lọc/tải log `.txt` dùng chung; 3 template Excel mẫu tĩnh tại `client/templates/` (`mau-nhap-cau-hoi.xlsx`, `mau-nhap-sinh-vien.xlsx`, `mau-phan-cong-sinh-vien.xlsx`); cấm `.csv`. |

### 0.3. Tóm tắt phạm vi theo thành viên

| Thành viên | Trọng tâm phân hệ | File Backend C chính | Cụm Frontend chính |
| :--- | :--- | :--- | :--- |
| **NGƯỜI 1 — HƯNG (7,5đ)** | Tài khoản, Phân quyền, Hồ sơ, Nhập/Phân sinh viên, Nhật ký thuần tệp (`room_<id>.log` / `server.log`, presence/heartbeat) & Lịch sử làm bài | [auth.h](server/include/auth.h) (61), [auth_crypto.c](server/src/auth/auth_crypto.c) (93), [auth_account.c](server/src/auth/auth_account.c) (410), [student_admin.c](server/src/auth/student_admin.c) (333), [log_history.c](server/src/audit/log_history.c) (677) — **1.513 dòng `.c` (+61 `.h`)** | `pages/auth/*`, `pages/ProfilePage.tsx`, `pages/StudentPasswordChangeSection.tsx`, `pages/teacher/TeacherStudentsImportPage.tsx`, `TeacherRoomAssignPage.tsx`, `TeacherRoomLogsPanel.tsx`, `room-logs.utils.ts`, `pages/student/StudentHistory*`, `components/shared/{ProtectedRoute,Sidebar,StudentTaskbar,PlainTextLogViewer,Topbar,ErrorBoundary,NotificationUI,Spinner}`, `layouts/DashboardLayout.tsx` |
| **NGƯỜI 2 — AN (7,5đ)** | Học kỳ & Môn học (1-1 ngân hàng đề), Ngân hàng câu hỏi & Nhập Excel (`.xlsx`), Tạo/Sửa/Xóa phòng riêng tư + `DifficultyMixControl`, Giám sát & Kết quả hợp nhất (xuất Excel, xem bài làm SV, đóng phòng) | [bank_manager.c](server/src/bank/bank_manager.c) (709), [question_bank.c](server/src/bank/question_bank.c) (549), [room_manager.c](server/src/room/room_manager.c) (917), [room_monitor.c](server/src/room/room_monitor.c) (662) — **2.837 dòng `.c`** | `pages/teacher/TeacherAcademicPage.tsx`, `pages/teacher/question-banks/*`, `TeacherRoomsPage.tsx`, `TeacherApiRoomCard.tsx`, `TeacherRoomCreatePage.tsx`, `DifficultyMixControl.tsx`, `difficulty-mix.utils.ts`, `TeacherRoomQuestionsPage.tsx`, `TeacherRoomMonitorPage.tsx`, `TeacherRoomMonitorTable.tsx`, `room-monitor.utils.ts`, `TeacherStudentAttemptDetailPage.tsx` |
| **NGƯỜI 3 — KIÊN (7,5đ)** | Danh sách phòng SV được phân công, Phòng chờ realtime, Làm bài thi live (vào muộn 50%, offline queue + `useExamOfflineSync`, đồng bộ đồng hồ, heartbeat 15s, log `.txt`), Chấm điểm/Xem lại & Phòng Luyện tập | [exam_waiting.c](server/src/exam/exam_waiting.c) (186), [exam_session.c](server/src/exam/exam_session.c) (690), [exam_grading.c](server/src/exam/exam_grading.c) (637) — **1.513 dòng `.c`** | `pages/student/StudentDashboardPage.tsx`, `StudentWaitingRoomPage.tsx`, `StudentLiveExamPage.tsx`, `StudentExamSummaryPage.tsx`, `StudentExamReviewPage.tsx`, `components/exam/*` (gồm `useExamOfflineSync.ts`, `StudentAttemptLogPanel.tsx`), `components/student/*`, `utils/student-exam-log.ts`, `store.ts`, `layouts/ExamLayout.tsx` |

---

## 1. NGƯỜI 1 — Tài khoản, Phân quyền, Quản lý sinh viên, Nhật ký & Lịch sử (Tổng: 7,5 điểm) — HƯNG

### 1.1. Đăng ký & Đăng nhập (1,0 điểm)

- **Route:** `/register`, `/login`
- **Mô tả:** Đăng ký tài khoản `STUDENT` (họ tên, tên đăng nhập, email có `@`, mật khẩu >= 6 ký tự, xác nhận khớp mật khẩu, chặn trùng username/email); đăng nhập bằng username hoặc email (không phân biệt hoa/thường), kiểm tra trạng thái `ACTIVE`, cấp token phiên hex 64 ký tự và điều hướng theo vai trò.
- **Các file xử lý:**
  - Frontend: [RegisterPage.tsx](client/src/pages/auth/RegisterPage.tsx), [LoginPage.tsx](client/src/pages/auth/LoginPage.tsx), [AuthLayout.tsx](client/src/layouts/AuthLayout.tsx), [App.tsx](client/src/App.tsx), [routes.tsx](client/src/routes.tsx), [store.ts](client/src/store.ts) (`useAuthStore`, `onLogout`, `mapAuthResponseToUser`), [api.ts](client/src/api.ts) (`authService`).
  - Backend C & DB: [auth.h](server/include/auth.h), [auth_crypto.c](server/src/auth/auth_crypto.c) (`auth_random_hex`, `auth_hash_password` dùng OpenSSL `SHA256()`, `auth_verify_password`), [auth_account.c](server/src/auth/auth_account.c) (`handle_auth_register`, `handle_auth_login`, `action="logout"`), [session.c](server/src/core/session.c) (`session_save`, `session_lookup`, `session_remove`); bảng `users`.

### 1.2. Kiểm soát quyền truy cập theo vai trò (1,0 điểm)

- **Route:** toàn bộ `/teacher/*` và `/student/*`
- **Mô tả:** Chặn truy cập khi chưa đăng nhập (đợi `hasHydrated` từ `sessionStorage`, chuyển về `/login` kèm `state.from`); chặn chéo vai trò (báo toast lỗi 1 lần qua `warnedRef` và đưa về trang chủ tương ứng).
- **Các file xử lý:** [ProtectedRoute.tsx](client/src/components/shared/ProtectedRoute.tsx), [routes.tsx](client/src/routes.tsx) (`RoleHomeRedirect`), [session.c](server/src/core/session.c) (`resolve_actor_user`, `require_uid`, `require_teacher`), [router.c](server/src/core/router.c).

### 1.3. Quản lý hồ sơ cá nhân & Đổi mật khẩu (1,0 điểm)

- **Route:** `/profile`
- **Mô tả:** Xem thông tin tài khoản, vai trò; sửa họ tên hiển thị và email; đổi mật khẩu (kiểm tra mật khẩu cũ) cho sinh viên.
- **Các file xử lý:** [ProfilePage.tsx](client/src/pages/ProfilePage.tsx), [StudentPasswordChangeSection.tsx](client/src/pages/StudentPasswordChangeSection.tsx), [api.ts](client/src/api.ts) (`authService.updateProfile`, `authService.changePassword`), [auth_account.c](server/src/auth/auth_account.c) (`me`, `update-profile`, `change-password`); bảng `users`.

### 1.4. Nhập danh sách sinh viên hàng loạt từ Excel (`.xlsx`) (0,5 điểm)

- **Route:** `/teacher/students/import`
- **Mô tả:** Thêm tay hoặc nhập hàng loạt từ `.xlsx` (cấm `.csv`), tải mẫu tĩnh `client/templates/mau-nhap-sinh-vien.xlsx`, bắt buộc đủ `username`, `fullName`, `email` có `@`; tự sinh mật khẩu tạm ngẫu nhiên 8 ký tự (`users.temp_password` phục vụ demo) và xóa/liệt kê sinh viên.
- **Các file xử lý:** [TeacherStudentsImportPage.tsx](client/src/pages/teacher/TeacherStudentsImportPage.tsx), [ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx), [excel.ts](client/src/utils/excel.ts), [api.ts](client/src/api.ts) (`studentAdminService`), [student_admin.c](server/src/auth/student_admin.c) (`list`, `import`, `delete`); bảng `users`.

### 1.5. Phân danh sách sinh viên vào phòng thi (1,0 điểm)

- **Route:** `/teacher/rooms/:roomId/assign`
- **Mô tả:** Tìm kiếm và gán sinh viên vào phòng thi riêng tư (`is_assigned = 1`), nhập nhanh từ Excel `.xlsx` (`mau-phan-cong-sinh-vien.xlsx`, tự tạo tài khoản nếu chưa tồn tại), hoặc xóa sinh viên.
- **Các file xử lý:** [TeacherRoomAssignPage.tsx](client/src/pages/teacher/TeacherRoomAssignPage.tsx), [ExcelFileUpload.tsx](client/src/components/shared/ExcelFileUpload.tsx), [excel.ts](client/src/utils/excel.ts), [api.ts](client/src/api.ts) (`roomService.assignStudentsToRoom`, `roomService.importAssignStudentsToRoom`), [student_admin.c](server/src/auth/student_admin.c) (`assign`, `import-assign`, ghi `ROOM_ASSIGN`), [router.c](server/src/core/router.c); bảng `room_members`, `exam_rooms`, `users`.

### 1.6. Nhật ký thuần tệp (UTC+7), Presence/Heartbeat & Tải `.txt` (1,5 điểm)

- **Route:** tab `Log` trong `/teacher/rooms/:roomId/monitor?tab=logs` (route cũ `/teacher/rooms/:roomId/logs` tự redirect vào tab này; đã gỡ bỏ `TeacherRoomLogsPage.tsx` và `TeacherSystemLogsPage.tsx`).
- **Mô tả:** Schema v4 **đã bỏ hoàn toàn bảng `audit_logs`**. Server ghi thẳng ra `server/logs/room_<roomId>.log` (hoặc `server/logs/server.log` khi `room_id <= 0`) theo giờ Việt Nam `UTC+7` (`[YYYY-MM-DD HH:mm:ss] [ACTION] <actor> | <ip> | <meta>`), lọc ký tự điều khiển & cắt UTF-8 an toàn (`sanitize_log_field`), chống trùng `event_id` bằng ring-buffer RAM 256 phần tử (`g_dedup_ring`). Đọc tăng dần theo **byte offset** (`afterId`/`lastId`, tối đa `10000` dòng / ngắt lô `1 MiB`).
- **Sự kiện Server ghi:** `ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`, `JOIN_ROOM`, `LEAVE_ROOM`, `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH` (idempotent), `OFFLINE`, `ONLINE`, `HEARTBEAT_TIMEOUT`, `SUBMIT_EXAM`, `FORCE_SUBMIT`, `AUTO_ZERO`.
- **Các file xử lý:**
  - Frontend: [TeacherRoomLogsPanel.tsx](client/src/pages/teacher/TeacherRoomLogsPanel.tsx), [room-logs.utils.ts](client/src/pages/teacher/room-logs.utils.ts) (lưu đồng bộ vào `client/data/logs/teacher/room-<roomId>.txt` qua IPC `role-log:write`, tải `.txt`), [PlainTextLogViewer.tsx](client/src/components/shared/PlainTextLogViewer.tsx), [api.ts](client/src/api.ts) (`roomService.getRoomLogsText`, `roomService.heartbeat`).
  - Backend C: [log_history.c](server/src/audit/log_history.c) (`log_activity`, `log_activity_idemp`, `log_set_dir`, `log_reset_dedup_cache`, `presence_touch`, `handle_ping`, `log_student_online_if_needed`, `handle_get_audit_logs`), [main.c](server/src/core/main.c) (ghi `OFFLINE` khi rớt socket), [room_monitor.c](server/src/room/room_monitor.c) (ghi `HEARTBEAT_TIMEOUT` sau 35s, `FORCE_SUBMIT`, `AUTO_ZERO`, `ROOM_END`), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c), [exam_waiting.c](server/src/exam/exam_waiting.c); bảng `room_client_presence`.

### 1.7. Lịch sử làm bài sinh viên (0,5 điểm)

- **Route:** `/student/history`
- **Mô tả:** Liệt kê các lượt thi/luyện tập của chính sinh viên trong 1 truy vấn SQL (tránh N+1), đồng bộ trước các phòng `EXAM` quá giờ / lượt `IN_PROGRESS` hết hạn, ẩn điểm nếu bài chưa chốt kết thúc.
- **Các file xử lý:** [StudentHistoryPage.tsx](client/src/pages/student/StudentHistoryPage.tsx), [StudentHistoryTable.tsx](client/src/pages/student/StudentHistoryTable.tsx), [api.ts](client/src/api.ts) (`useMyAttemptsQuery`), [log_history.c](server/src/audit/log_history.c) (`handle_get_my_attempts`); bảng `exam_attempts`, `exam_rooms`.

### 1.8. Giao diện & Khung điều hướng chung (1,0 điểm)

- [DashboardLayout.tsx](client/src/layouts/DashboardLayout.tsx), [Sidebar.tsx](client/src/components/shared/Sidebar.tsx), [StudentTaskbar.tsx](client/src/components/shared/StudentTaskbar.tsx), [Topbar.tsx](client/src/components/shared/Topbar.tsx), [TopbarAvatarDropdown.tsx](client/src/components/shared/TopbarAvatarDropdown.tsx), [ErrorBoundary.tsx](client/src/components/shared/ErrorBoundary.tsx), [NotificationUI.tsx](client/src/components/shared/NotificationUI.tsx), [Spinner.tsx](client/src/components/shared/Spinner.tsx), [globals.css](client/src/styles/globals.css), [tokens.css](client/src/styles/tokens.css).

---

## 2. NGƯỜI 2 — Học vụ, Ngân hàng câu hỏi & Quản lý/Giám sát phòng thi (Tổng: 7,5 điểm) — AN

### 2.1. Học kỳ, Môn học & Ngân hàng câu hỏi (2,0 điểm)

- **Route:** `/teacher/academic`, `/teacher/question-banks`, `/teacher/question-banks/:bankId`, `/questions/new`, `/questions/:questionId`, `/import`
- **Mô tả:**
  - Mô hình quan hệ **Học kỳ 1 — N Môn học 1 — 1 Ngân hàng câu hỏi** (`question_banks.subject_id UNIQUE`); thêm môn học tự tạo kèm đúng 1 ngân hàng; thao tác `clone-bank` đã bị từ chối ở backend để giữ bất biến 1-1.
  - Quản lý câu hỏi `SINGLE_CHOICE` và `MULTIPLE_CHOICE` (đã bỏ `FILL`), 2–8 phương án, gắn độ khó (`EASY` / `MEDIUM` / `HARD`) và chủ đề; áp dụng **Clone-on-Edit** (chuyển bản cũ sang `ARCHIVED`, tạo bản mới `ACTIVE`) khi sửa câu hỏi đã xuất hiện trong đề thi.
  - Nhập hàng loạt câu hỏi từ `.xlsx` (`client/templates/mau-nhap-cau-hoi.xlsx`, cấm `.csv`, import all-or-nothing, hỗ trợ 2–8 cột đáp án `A..H`).
- **Các file xử lý:**
  - Frontend: [TeacherAcademicPage.tsx](client/src/pages/teacher/TeacherAcademicPage.tsx), [TeacherQuestionBanksPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBanksPage.tsx), [TeacherQuestionBankDetailPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionBankDetailPage.tsx), [TeacherQuestionFormPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionFormPage.tsx), [TeacherQuestionEditPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionEditPage.tsx), [QuestionEditorForm.tsx](client/src/pages/teacher/question-banks/QuestionEditorForm.tsx), [QuestionOptionsFieldset.tsx](client/src/pages/teacher/question-banks/QuestionOptionsFieldset.tsx), [QuestionTopicFieldset.tsx](client/src/pages/teacher/question-banks/QuestionTopicFieldset.tsx), [question-editor.utils.ts](client/src/pages/teacher/question-banks/question-editor.utils.ts), [TeacherQuestionImportPage.tsx](client/src/pages/teacher/question-banks/TeacherQuestionImportPage.tsx), [excel.ts](client/src/utils/excel.ts), [api.ts](client/src/api.ts) (`academicService`, `questionService`).
  - Backend C & DB: [bank_manager.c](server/src/bank/bank_manager.c) (`handle_bank_list`, `handle_bank_mutate`: `create/update/delete-semester`, `create/update/delete-subject`, `create/update/delete-bank`, từ chối `clone-bank`), [question_bank.c](server/src/bank/question_bank.c) (`handle_question_query`, `handle_question_create`, `handle_question_delete`, `handle_question_import`); bảng `semesters`, `subjects`, `question_banks`, `questions`, `question_options`.

### 2.2. Danh sách & Tạo/Sửa/Xóa phòng thi (2,0 điểm)

- **Route:** `/teacher/rooms`, `/teacher/rooms/create`, `/teacher/rooms/:roomId/edit`
- **Mô tả:** Định danh phòng bằng `id` (đã bỏ `room_code`), **mọi phòng đều riêng tư** (`is_assigned`), bắt buộc gắn `bank_id` và khung giờ `starts_at`/`ends_at` thỏa `ends_epoch > starts_epoch` và `2 * (ends_epoch - starts_epoch) > 3 * duration_seconds`. Hỗ trợ **tùy chỉnh cơ cấu độ khó** qua `DifficultyMixControl` (mặc định `50% Dễ - 30% TB - 20% Khó`, chia bằng phương pháp Phần dư lớn nhất / Hamilton).
- **Các file xử lý:**
  - Frontend: [TeacherRoomsPage.tsx](client/src/pages/teacher/TeacherRoomsPage.tsx), [TeacherApiRoomCard.tsx](client/src/pages/teacher/TeacherApiRoomCard.tsx), [TeacherRoomCreatePage.tsx](client/src/pages/teacher/TeacherRoomCreatePage.tsx), [DifficultyMixControl.tsx](client/src/pages/teacher/DifficultyMixControl.tsx), [difficulty-mix.utils.ts](client/src/pages/teacher/difficulty-mix.utils.ts), [date.ts](client/src/utils/date.ts), [api.ts](client/src/api.ts) (`roomService`).
  - Backend C & DB: [room_manager.c](server/src/room/room_manager.c) (`split_equal_counts`, `collect_room_participant_ids`, `student_can_access_room`, `handle_room_list`, `validate_room_window`, `handle_room_update`, `handle_room_create_or_update`, broadcast `ROOM_CREATED`, ghi `ROOM_CREATE`/`ROOM_UPDATE`/`ROOM_START`/`ROOM_DELETE`); bảng `exam_rooms`, `room_members`.

### 2.3. Quản lý câu hỏi gắn phòng thi (1,0 điểm)

- **Route:** `/teacher/rooms/:roomId/questions`
- **Mô tả:** Lọc, thêm nhanh hoặc xóa câu hỏi liên quan tới phòng thi; chuyển trạng thái mở phòng theo lịch hoặc thủ công.
- **Các file xử lý:** [TeacherRoomQuestionsPage.tsx](client/src/pages/teacher/TeacherRoomQuestionsPage.tsx), [question_bank.c](server/src/bank/question_bank.c), [room_manager.c](server/src/room/room_manager.c).

### 2.4. Giám sát trực tuyến, Kết quả hợp nhất & Chi tiết bài làm SV (1,5 điểm)

- **Route:** `/teacher/rooms/:roomId/monitor`, `/teacher/rooms/:roomId/monitor/:attemptId` (đã hợp nhất `TeacherRoomResultsPage.tsx` cũ vào màn hình Giám sát).
- **Mô tả:**
  - Khi phòng `WAITING`/`RUNNING`: hiển thị tiêu đề Giám sát, 3 KPI live (thí sinh, tổng câu hỏi, thời gian còn lại theo `serverNow`).
  - Khi phòng `ENDED`: chuyển sang tiêu đề Kết quả phòng thi, 4 KPI tổng kết (đã nộp, điểm TB, cao nhất, tỷ lệ đạt).
  - Bảng 9 cột cố định (trạng thái kết nối `ONLINE`/`OFFLINE`, tiến độ/đúng-sai, số lần rời tab, điểm, thời điểm nộp, nút xem bài làm), tìm kiếm/lọc, xuất Excel `ket-qua-phong-<id>.xlsx`, và trang xem chi tiết từng câu hỏi của bài làm thí sinh.
  - Tự động mở/đóng phòng, thu bài cá nhân hết giờ và quét mất heartbeat (`HEARTBEAT_TIMEOUT_SEC = 35`) mỗi 1 giây; hỗ trợ giáo viên đóng phòng sớm (`handle_room_finish()`).
- **Các file xử lý:**
  - Frontend: [TeacherRoomMonitorPage.tsx](client/src/pages/teacher/TeacherRoomMonitorPage.tsx), [TeacherRoomMonitorTable.tsx](client/src/pages/teacher/TeacherRoomMonitorTable.tsx), [room-monitor.utils.ts](client/src/pages/teacher/room-monitor.utils.ts), [TeacherStudentAttemptDetailPage.tsx](client/src/pages/teacher/TeacherStudentAttemptDetailPage.tsx), [excel.ts](client/src/utils/excel.ts).
  - Backend C: [room_monitor.c](server/src/room/room_monitor.c) (`finish_room_with_actor`, `finish_room_by_id`, `sync_room_schedule_by_id`, `auto_finish_expired_rooms`, `handle_room_finish`, `auto_submit_expired_attempts_for_room`, `handle_room_results`), [room_manager.c](server/src/room/room_manager.c) (trả `monitorRows` chống N+1).

### 2.5. Giao diện đồ họa — Học vụ, Ngân hàng đề & Phòng thi giáo viên (1,0 điểm)

- Toàn bộ cụm trang thuộc mục `2.1`–`2.4`, dùng UI primitives từ `client/src/components/ui/` và thông báo từ [toast.tsx](client/src/utils/toast.tsx).

---

## 3. NGƯỜI 3 — Luồng thi trực tiếp, Chấm điểm, Log client & Luyện tập (Tổng: 7,5 điểm) — KIÊN

### 3.1. Danh sách phòng được phân công & Phòng chờ thi (2,0 điểm)

- **Route:** `/student/dashboard`, `/student/rooms/:roomId/waiting`
- **Mô tả:** Chỉ hiển thị các phòng riêng tư mà sinh viên đã được phân công (`is_assigned = 1`); vào/rời phòng chờ (rời phòng giữ nguyên `is_assigned = 1`), cập nhật tức thì qua TCP Push (`EXAM_STARTED`, `PARTICIPANT_JOINED`, `STUDENT_LEFT`) kết hợp polling thích ứng (`WAITING`: 2s, `RUNNING`: 3s, kết thúc: tắt).
- **Các file xử lý:** [StudentDashboardPage.tsx](client/src/pages/student/StudentDashboardPage.tsx), [StudentWaitingRoomPage.tsx](client/src/pages/student/StudentWaitingRoomPage.tsx), [CourseCard.tsx](client/src/components/student/CourseCard.tsx), [InfoNoticeBanner.tsx](client/src/components/student/InfoNoticeBanner.tsx), [api.ts](client/src/api.ts) (`computeAdaptiveRoomPollingInterval`, `roomService.joinRoom`/`leaveRoom`), [exam_waiting.c](server/src/exam/exam_waiting.c) (`handle_room_join_or_leave`, ghi `JOIN_ROOM`/`LEAVE_ROOM`); bảng `exam_rooms`, `room_members`.

### 3.2. Làm bài thi trực tiếp, Đồng bộ offline & Chống gian lận (2,0 điểm)

- **Route:** `/student/rooms/:roomId/exam`
- **Mô tả:**
  - Bốc đề ngẫu nhiên `ACTIVE` riêng từng thí sinh theo cấu hình `easy_count`/`medium_count`/`hard_count`, trộn thứ tự, kiểm tra vào muộn 50% và tính `deadline_epoch = min(ends_epoch, started + duration_seconds)`.
  - Lưu bền vững vào `client/data/active_exam_session.json` (Electron IPC `exam-session:*`, fallback `localStorage`; tự xóa khi `activeAttemptId` rỗng), bù độ lệch đồng hồ server (`clockOffsetMs`), hàng đợi offline (**Answers -> Flags -> Pending Submit** + `pendingEvents` tối đa 50 mục).
  - Gửi heartbeat `OP_PING` (`0xFE`) mỗi 15 giây kèm `roomId`; báo rời tab `TAB_SWITCH` kèm `eventId` chống trùng; lưu log client append-only vào `client/data/logs/student/<username>_attempt-<id>.txt` theo giờ `UTC+7`.
- **Các file xử lý:**
  - Frontend: [StudentLiveExamPage.tsx](client/src/pages/student/StudentLiveExamPage.tsx), [ExamRunner.tsx](client/src/components/exam/ExamRunner.tsx), [useExamOfflineSync.ts](client/src/components/exam/useExamOfflineSync.ts), [ExamShell.tsx](client/src/components/exam/ExamShell.tsx), [QuestionNavigator.tsx](client/src/components/exam/QuestionNavigator.tsx), [QuestionRenderer.tsx](client/src/components/exam/QuestionRenderer.tsx), [exam-session.utils.ts](client/src/components/exam/exam-session.utils.ts), [student-exam-log.ts](client/src/utils/student-exam-log.ts), [store.ts](client/src/store.ts) (`useExamStore`), [ExamLayout.tsx](client/src/layouts/ExamLayout.tsx).
  - Backend C & DB: [exam_session.c](server/src/exam/exam_session.c) (`pick_questions`, `shuffle_qids`, `handle_attempt_start`, `check_active_attempt`, `handle_attempt_submit_answer`, `handle_attempt_toggle_flag`, `handle_attempt_tab_switch`); bảng `exam_attempts`, `attempt_answers`, `attempt_answer_options` (composite FK).

### 3.3. Nộp bài, Chấm điểm, Số liệu bài làm & Xem lại (2,0 điểm)

- **Route:** `/student/rooms/:roomId/summary`, `/student/rooms/:roomId/review`
- **Mô tả:** Nộp bài chủ động hoặc tự động (`autoSubmit`, `FORCE_SUBMIT`, `EXAM_ENDED`), chấm so khớp tập hợp chính xác cho `SINGLE_CHOICE` và `MULTIPLE_CHOICE`, lưu snapshot kết quả vào `exam_attempts`, thống kê `topicBreakdowns`; hiển thị bảng điểm, đáp án chi tiết và tab nhật ký bài làm cục bộ (`.txt`).
- **Các file xử lý:**
  - Frontend: [StudentExamSummaryPage.tsx](client/src/pages/student/StudentExamSummaryPage.tsx), [StudentExamReviewPage.tsx](client/src/pages/student/StudentExamReviewPage.tsx), [AttemptSummaryParts.tsx](client/src/components/exam/AttemptSummaryParts.tsx), [AttemptQuestionReviewCard.tsx](client/src/components/exam/AttemptQuestionReviewCard.tsx), [StudentAttemptLogPanel.tsx](client/src/components/exam/StudentAttemptLogPanel.tsx), [PlainTextLogViewer.tsx](client/src/components/shared/PlainTextLogViewer.tsx).
  - Backend C: [exam_grading.c](server/src/exam/exam_grading.c) (`topic_stat_record`, `topic_stats_to_json`, `grade_attempt_question`, `grade_attempt_summary`, `finalize_and_snapshot_attempt`, `build_attempt_result`, `handle_attempt_submit_exam`, `handle_attempt_get_result`), [room_monitor.c](server/src/room/room_monitor.c) (`finish_room_by_id`, `auto_finish_expired_rooms`).

### 3.4. Chế độ Phòng Luyện tập (0,5 điểm)

- **Mô tả:** Sử dụng chung luồng `/student/rooms/:roomId/{waiting,exam,summary,review}` cho phòng `mode = PRACTICE` do giáo viên tạo và phân công: không giới hạn thời gian (`duration_seconds = 0`, `deadline_epoch = 0`), không ghi lỗi chuyển tab, cho phép làm lại vô số lần (trigger `trg_exam_attempts_one_per_exam` chỉ chặn `EXAM`).
- **Các file xử lý:** [ExamRunner.tsx](client/src/components/exam/ExamRunner.tsx), [QuestionRenderer.tsx](client/src/components/exam/QuestionRenderer.tsx), [StudentExamSummaryPage.tsx](client/src/pages/student/StudentExamSummaryPage.tsx), [StudentExamReviewPage.tsx](client/src/pages/student/StudentExamReviewPage.tsx), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c).

### 3.5. Giao diện đồ họa — Trải nghiệm thi & luyện tập sinh viên (1,0 điểm)

- Toàn bộ cụm trang thuộc mục `3.1`–`3.4`, dùng [ExamLayout.tsx](client/src/layouts/ExamLayout.tsx) tập trung khi làm bài và `client/src/components/ui/`.
