# Thiết kế Cơ sở dữ liệu & Kiến trúc Lưu trữ SQLite3 — `mooc-clone`

Tài liệu kỹ thuật mô tả thiết kế cơ sở dữ liệu SQLite3 chuẩn hóa **12 bảng (1NF–3NF, strict DAG 7 tầng không phụ thuộc vòng tròn)**, trạng thái hiện diện `g_presence[1024]` trong RAM và hệ thống lưu nhật ký thuần tệp của dự án `mooc-clone` (1 phiên bản schema duy nhất).

Tham chiếu nguồn trong kho mã:
- Schema đích & seed `admin`: [server/sql/schema.sql](../server/sql/schema.sql)
- Lớp truy cập SQLite3 (DAL): [server/include/db.h](../server/include/db.h), [server/src/core/db.c](../server/src/core/db.c)
- Ghi/đọc nhật ký thuần tệp & presence: [server/src/audit/log_history.c](../server/src/audit/log_history.c)
- Điều phối luồng, khóa DB & hàng đợi broadcast: [server/src/core/main.c](../server/src/core/main.c), [server/src/core/router.c](../server/src/core/router.c), [server/src/core/session.c](../server/src/core/session.c)

---

## Mục lục

1. [Tổng quan kiến trúc lưu trữ & đồng bộ](#1-tổng-quan-kiến-trúc-lưu-trữ--đồng-bộ)
2. [Sơ đồ ERD 12 bảng & Kiểm chứng DAG 7 tầng](#2-sơ-đồ-erd-12-bảng--kiểm-chứng-dag-7-tầng)
3. [Chuẩn hóa 1NF–3NF & Bất biến lịch sử thi](#3-chuẩn-hóa-1nf3nf--bất-biến-lịch-sử-thi)
4. [Từ điển dữ liệu (12 bảng nghiệp vụ)](#4-từ-điển-dữ-liệu-12-bảng-nghiệp-vụ)
5. [Chiến lược chỉ mục & Kết quả EXPLAIN QUERY PLAN](#5-chiến-lược-chỉ-mục--kết-quả-explain-query-plan)
6. [Cơ chế khởi tạo CSDL & Các điểm giữ đơn giản (shortcut)](#6-cơ-chế-khởi-tạo-csdl--các-điểm-giữ-đơn-giản-shortcut)

---

## 1. Tổng quan kiến trúc lưu trữ & đồng bộ

Chỉ tiến trình Server C11 (`server/build/exam_server`) truy cập trực tiếp tệp SQLite3 `server/data/exam_system.db` qua `libsqlite3` (`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; sqlite3_busy_timeout=5000`).

Các nguyên tắc tinh gọn lưu trữ trong thiết kế hiện hành:
- **Tách log và presence khỏi SQLite:** Không lưu bảng `audit_logs` hay `room_client_presence` trong DB; toàn bộ audit log và operational log ghi chung vào **1 tệp duy nhất** `server/logs/server.log` (ISO-8601 `+07:00`, bảo vệ bằng `g_log_mutex`), còn trạng thái `ONLINE`/`OFFLINE` lưu trong mảng RAM `g_presence[1024]` để tránh ghi đĩa theo nhịp heartbeat 15 giây.
- **Lược bỏ cột dư thừa:** Không giữ `exam_attempts.tab_switch_count` hay 2 cột khóa ngoại write-only (`question_banks.owner_id`, `questions.created_by`), vì mọi tài khoản `TEACHER` đồng quyền quản lý chung bộ đề và truy vết thao tác nằm trong `server/logs/server.log`.
- **Chống trùng câu hỏi ở tầng DB:** Trigger `trg_questions_ignore_duplicate` tự bỏ qua câu hỏi `ACTIVE` trùng nội dung trong cùng ngân hàng.
- **Gộp báo cáo sự cố & quên mật khẩu:** Bảng `student_reports` (tầng 5) lưu chung báo cáo có phân loại (`SYSTEM` / `QUESTION` / `EXAM`, gắn tùy chọn `room_id`, `question_id` với `ON DELETE SET NULL`, 3 trạng thái `OPEN` / `RESOLVED` / `REJECTED`, `teacher_note` bắt buộc khi `REJECTED`, `resolved_at`, cập nhật qua `action="update-report"`) và yêu cầu quên mật khẩu (`category = 'PASSWORD_RESET'`, ẩn khỏi `list-reports`/`update-report` và chỉ hiển thị thành cờ `resetPending` tại Quản lý sinh viên), kèm 2 chỉ mục `ix_student_reports_user` và `ix_student_reports_status_cat`.

| Vùng lưu trữ | Vị trí | Nội dung | Bền vững |
| :--- | :--- | :--- | :--- |
| **SQLite3 WAL** | `server/data/exam_system.db` (`-wal`, `-shm`) | 12 bảng nghiệp vụ, 11 index, 2 trigger | Có |
| **RAM (Server)** | `g_clients[256]`, `g_sessions[512]`, `g_presence[1024]` | Kết nối TCP, phiên đăng nhập token, hàng đợi `pending_broadcasts[32]` và trạng thái kết nối `ONLINE`/`OFFLINE` theo cặp `(room_id, user_id)` | Mất khi restart |
| **Log text (Server)** | `server/logs/server.log` | Tệp nhật ký duy nhất chứa cả audit log (`log_activity`) và operational log (`log_server_event`), ghi theo con trỏ `FILE*` dưới `g_log_mutex`, đọc tăng dần theo byte offset | Có (`append`) |
| **Log text (Client)** | `client/data/logs/student/student.log` | 1 tệp nhật ký duy nhất phía Sinh viên (lọc trên UI theo `username + roomId + attemptId`); máy Giáo viên không lưu tệp log cục bộ mà đọc trực tiếp từ `server/logs/server.log` qua TCP rồi lọc theo `roomId=<id>` | Có (`append`) |

```mermaid
flowchart LR
    C["Desktop Client (Electron + React)"] -->|"TCP 4B Len + JSON"| S["exam_server (C11)"]
    subgraph Server["Tiến trình exam_server"]
        R["router.c (lock g_db_mutex -> dispatch -> unlock -> flush broadcasts)"]
        T["timer_thread (1s -> auto_finish_expired_rooms)"]
        DAL["db.c (sqlite3 *g_db, prepared statements)"]
        LOG["log_history.c (server.log + byte offset + g_presence)"]
        R --> DAL
        T --> DAL
        R --> LOG
        T --> LOG
    end
    S --> R
    DAL -->|"libsqlite3 WAL"| DB[("server/data/exam_system.db")]
    LOG -->|"append / read"| LF["server/logs/server.log"]
```

**Tách Broadcast ra ngoài `g_db_mutex`:** Trong `dispatch_opcode()`, các handler xếp sự kiện realtime vào `ClientSession.pending_broadcasts` bằng `session_queue_broadcast()`. `router.c` chỉ gọi `session_flush_broadcasts(cli)` **sau khi** `pthread_mutex_unlock(&g_db_mutex)`, tránh giữ khóa SQLite trong lúc gửi I/O socket TCP.

---

## 2. Sơ đồ ERD 12 bảng & Kiểm chứng DAG 7 tầng

Mọi khóa ngoại chỉ trỏ từ tầng cao xuống tầng thấp hơn (0 phụ thuộc vòng tròn, 0 nhánh kim cương do đã bỏ cột bắc cầu `exam_rooms.subject_id` và 2 cạnh FK thừa `question_banks.owner_id`, `questions.created_by`):

| Tầng | Bảng | Khóa ngoại đi ra (chỉ trỏ về tầng `< k`) |
| :--- | :--- | :--- |
| **Tầng 1** | `users`, `semesters` | Không có |
| **Tầng 2** | `subjects` | `semester_id -> semesters` (`CASCADE`) |
| **Tầng 3** | `question_banks` | `subject_id -> subjects` (`CASCADE`, `UNIQUE`) |
| **Tầng 4** | `questions`, `exam_rooms` | `questions`: `bank_id -> question_banks` (`SET NULL`); `exam_rooms`: `owner_id -> users` (`RESTRICT`), `bank_id -> question_banks` (`RESTRICT`, `NOT NULL`) |
| **Tầng 5** | `question_options`, `room_members`, `exam_attempts`, `student_reports` | `question_options`: `question_id -> questions` (`CASCADE`); `room_members`: `room_id -> exam_rooms` (`CASCADE`), `user_id -> users` (`CASCADE`); `exam_attempts`: `user_id -> users` (`RESTRICT`), `room_id -> exam_rooms` (`RESTRICT`, `NOT NULL`); `student_reports`: `user_id -> users` (`CASCADE`), `room_id -> exam_rooms` (`SET NULL`), `question_id -> questions` (`SET NULL`) |
| **Tầng 6** | `attempt_answers` | `attempt_id -> exam_attempts` (`CASCADE`), `question_id -> questions` (`RESTRICT`) |
| **Tầng 7** | `attempt_answer_options` | `(attempt_id, question_id) -> attempt_answers` (`CASCADE`), `(option_id, question_id) -> question_options(id, question_id)` (`RESTRICT`) |

```mermaid
erDiagram
    users ||--o{ exam_rooms : "owner_id (RESTRICT)"
    users ||--o{ room_members : "user_id (CASCADE)"
    users ||--o{ exam_attempts : "user_id (RESTRICT)"
    users ||--o{ student_reports : "user_id (CASCADE)"

    semesters ||--o{ subjects : "semester_id (CASCADE)"
    subjects ||--|| question_banks : "subject_id UNIQUE (CASCADE)"

    question_banks ||--o{ questions : "bank_id (SET NULL)"
    question_banks ||--o{ exam_rooms : "bank_id NOT NULL (RESTRICT)"

    questions ||--o{ question_options : "question_id (CASCADE)"
    questions ||--o{ attempt_answers : "question_id (RESTRICT)"
    questions ||--o{ student_reports : "question_id (SET NULL)"

    exam_rooms ||--o{ room_members : "room_id (CASCADE)"
    exam_rooms ||--o{ exam_attempts : "room_id NOT NULL (RESTRICT)"
    exam_rooms ||--o{ student_reports : "room_id (SET NULL)"

    exam_attempts ||--o{ attempt_answers : "attempt_id (CASCADE)"

    attempt_answers ||--o{ attempt_answer_options : "attempt_id + question_id (CASCADE)"
    question_options ||--o{ attempt_answer_options : "option_id + question_id (RESTRICT)"
```

---

## 3. Chuẩn hóa 1NF–3NF & Bất biến lịch sử thi

1. **1NF tuyệt đối cho phương án trả lời (`attempt_answer_options`):** Cả `SINGLE_CHOICE` và `MULTIPLE_CHOICE` dùng chung bảng `attempt_answer_options(attempt_id, question_id, option_id)` với khóa ngoại kép `(option_id, question_id) -> question_options(id, question_id)` chống chọn phương án của câu hỏi khác ở tầng CSDL.
2. **1NF tự nhiên cho chủ đề (`questions.topic`):** Mỗi câu hỏi mang đúng 1 chủ đề nguyên tử.
3. **3NF loại bỏ phụ thuộc bắc cầu, cột thừa và tách log ra khỏi CSDL giao dịch:**
   - Bỏ `exam_rooms.subject_id` (suy ra duy nhất qua `exam_rooms.bank_id -> question_banks.subject_id`, quan hệ 1-1 `subject_id UNIQUE`).
   - Bỏ `exam_attempts.mode` (suy ra qua `exam_attempts.room_id -> exam_rooms.mode`).
   - Bỏ `question_banks.owner_id` và `questions.created_by`: 2 cột write-only không phục vụ truy vấn hay phân quyền; mọi `TEACHER` đồng quyền quản lý chung bộ đề và câu hỏi.
   - Bỏ bảng `audit_logs`, bảng `room_client_presence` và cột `exam_attempts.tab_switch_count`: nhật ký tuần tự ghi chung vào 1 tệp `server/logs/server.log`; trạng thái `ONLINE`/`OFFLINE` lưu tạm trong RAM `g_presence[1024]`.
4. **Bất biến lịch sử thi (Clone-on-Edit + Score Snapshot + `ON DELETE RESTRICT`):**
   - **Clone-on-Edit (`question_bank.c`):** Khi sửa câu hỏi đã xuất hiện trong `attempt_answers`, server chuyển câu cũ sang `status = 'ARCHIVED'` và `INSERT` bản mới `status = 'ACTIVE'`.
   - **Score Snapshot (`exam_grading.c`):** Khi nộp bài (`SUBMITTED`) hoặc hết giờ (`AUTO_SUBMITTED`), `finalize_and_snapshot_attempt()` chốt `attempt_answers.is_correct` và 3 cột `exam_attempts.{score10, correct_count, total_questions}` trong cùng transaction.
   - **`ON DELETE RESTRICT`:** Chặn ở cả tầng handler lẫn SQLite khi xóa bộ đề đang gắn phòng, xóa phòng đã có lượt thi, xóa giáo viên đang sở hữu phòng, hoặc xóa sinh viên đã có lượt thi.
5. **2 Trigger toàn vẹn nghiệp vụ ở tầng CSDL:**
   - `trg_exam_attempts_one_per_exam`: chặn `INSERT` lượt thi thứ 2 cho cùng `(user_id, room_id)` khi `exam_rooms.mode = 'EXAM'`, vẫn cho phép nhiều lượt khi `PRACTICE`.
   - `trg_questions_ignore_duplicate`: dùng `RAISE(IGNORE)` tự động bỏ qua `INSERT` câu hỏi `ACTIVE` trùng `lower(trim(content))` trong cùng `bank_id` (tầng C kiểm tra `sqlite3_changes() == 0` để tăng `skippedCount` và không chèn nhầm `question_options`).

---

## 4. Từ điển dữ liệu (12 bảng nghiệp vụ)

Tất cả cột thời gian dùng chuẩn ISO-8601 UTC `(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`.

| Bảng | Khóa chính | Ràng buộc chính (`CHECK` / `UNIQUE` / `COLLATE`) |
| :--- | :--- | :--- |
| `users` | `id` | `username UNIQUE COLLATE NOCASE`, `email UNIQUE COLLATE NOCASE`, `system_role IN ('TEACHER','STUDENT')`, `status IN ('ACTIVE','SUSPENDED')` |
| `semesters` | `id` | `code UNIQUE COLLATE NOCASE`, `is_current IN (0,1)` |
| `subjects` | `id` | `UNIQUE (semester_id, code)`, `code COLLATE NOCASE`, `semester_id -> semesters(id) CASCADE` |
| `question_banks` | `id` | `subject_id UNIQUE -> subjects(id) CASCADE` |
| `questions` | `id` | `bank_id -> question_banks(id) SET NULL`, `difficulty IN ('EASY','MEDIUM','HARD')`, `question_type IN ('SINGLE_CHOICE','MULTIPLE_CHOICE')`, `status IN ('ACTIVE','DRAFT','ARCHIVED')` |
| `question_options` | `id` | `question_id -> questions(id) CASCADE`, `position >= 1`, `is_correct IN (0,1)`, `UNIQUE (question_id, position)`, `UNIQUE (id, question_id)` |
| `exam_rooms` | `id` | `bank_id NOT NULL RESTRICT`, `owner_id NOT NULL RESTRICT`, `mode IN ('EXAM','PRACTICE')`, `status IN ('WAITING','RUNNING','ENDED','CANCELLED')`, `max_participants IS NULL OR >= 1`, `CHECK (ends_epoch > starts_epoch AND 2 * (ends_epoch - starts_epoch) > 3 * duration_seconds)` |
| `room_members` | `(room_id, user_id)` | `room_id -> exam_rooms(id) CASCADE`, `user_id -> users(id) CASCADE`, `is_assigned IN (0,1)`, `joined_at` nullable (tách rạch ròi phân công vs vào phòng chờ) |
| `exam_attempts` | `id` | `user_id NOT NULL RESTRICT`, `room_id NOT NULL RESTRICT`, `status IN ('IN_PROGRESS','SUBMITTED','AUTO_SUBMITTED','ABANDONED')`, snapshot `score10 REAL`, `correct_count INTEGER`, `total_questions INTEGER` |
| `attempt_answers` | `(attempt_id, question_id)` | `attempt_id -> exam_attempts(id) CASCADE`, `question_id -> questions(id) RESTRICT`, `position >= 1`, `UNIQUE (attempt_id, position)`, `is_flagged IN (0,1)`, `is_correct IS NULL OR IN (0,1)` |
| `attempt_answer_options` | `(attempt_id, question_id, option_id)` | FK kép `(attempt_id, question_id) -> attempt_answers CASCADE`, FK kép `(option_id, question_id) -> question_options(id, question_id) RESTRICT` |
| `student_reports` | `id` | `user_id -> users(id) CASCADE`, `room_id -> exam_rooms(id) SET NULL`, `question_id -> questions(id) SET NULL`, `category IN ('SYSTEM','QUESTION','EXAM','PASSWORD_RESET')`, `status IN ('OPEN','RESOLVED','REJECTED')` |

---

## 5. Chiến lược chỉ mục & Kết quả EXPLAIN QUERY PLAN

Ngoài các autoindex từ `PRIMARY KEY` và `UNIQUE COLLATE NOCASE`, schema khai báo **11 chỉ mục tường minh**:

- `ix_subjects_semester (semester_id)`
- `ix_questions_bank_status (bank_id, status)`
- `ix_exam_rooms_bank (bank_id)`
- `ix_exam_rooms_status_starts (status, starts_epoch)`
- `ix_exam_rooms_status_ends (status, ends_epoch)`
- `ix_room_members_user (user_id)`
- `ix_exam_attempts_room_status (room_id, status)`
- `ix_exam_attempts_user_id (user_id, id DESC)`
- `ix_attempt_answer_options_opt (option_id)`
- `ix_student_reports_user (user_id, id DESC)`
- `ix_student_reports_status_cat (status, category, id DESC)`

Kết quả đo `EXPLAIN QUERY PLAN` thực tế trên `sqlite3` `3.37.2` với [server/sql/schema.sql](../server/sql/schema.sql) và [server/sql/seed.sql](../server/sql/seed.sql):

```text
-- Quét phòng WAITING tới giờ mở (timer 1s)
SEARCH exam_rooms USING COVERING INDEX ix_exam_rooms_status_starts (status=? AND starts_epoch<?)

-- Quét phòng hết giờ (timer 1s)
SEARCH exam_rooms USING COVERING INDEX ix_exam_rooms_status_ends (status=? AND ends_epoch<?)

-- Đăng nhập theo username (COLLATE NOCASE, không bọc lower())
SEARCH users USING INDEX sqlite_autoindex_users_1 (username=?)

-- Lấy phương án của 1 câu hỏi theo thứ tự position
SEARCH question_options USING INDEX sqlite_autoindex_question_options_1 (question_id=?)

-- Lấy lịch sử làm bài mới nhất của sinh viên
SEARCH exam_attempts USING INDEX ix_exam_attempts_user_id (user_id=?)

-- Đếm/liệt kê câu hỏi ACTIVE trong 1 ngân hàng
SEARCH questions USING INDEX ix_questions_bank_status (bank_id=? AND status=?)
```

Các truy vấn tổng hợp (`handle_room_results`, `build_monitor_rows`, `handle_get_my_attempts`) đọc trực tiếp các cột snapshot trên `exam_attempts` kèm subquery trên `attempt_answer_options` trong **1 câu SQL duy nhất**; luồng nhật ký (`handle_get_audit_logs`) đọc thẳng theo byte offset từ tệp `server/logs/server.log`, không truy vấn SQLite.

---

## 6. Cơ chế khởi tạo CSDL & Các điểm giữ đơn giản (shortcut)

- **Mô hình 1 schema duy nhất (`db.c`):** Server không sử dụng `PRAGMA user_version` hay cơ chế auto-migration. Khi khởi động, `db_init()` bật `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`; nếu chưa có bảng `users` thì thực thi [server/sql/schema.sql](../server/sql/schema.sql), ngược lại mở và sử dụng trực tiếp tệp `.db` hiện có. Khi thay đổi schema trong tương lai, cần xóa `server/data/exam_system.db*` rồi chạy lại `make run` hoặc `make seed`.
- **Các đánh đổi có chủ đích (`shortcut:`):**
  - `users.temp_password`: vẫn lưu plaintext trong DB/API phục vụ demo tài khoản sinh viên (tự xóa khi SV tự đổi mật khẩu; UI danh sách SV `/teacher/students/import` đã bỏ hiển thị plaintext). Cần gỡ bỏ hoàn toàn nếu triển khai production.
  - Hồ sơ cố định (`auth_account.c`): `handle_update_profile` bị khóa ở tầng ứng dụng (không cho sửa `display_name`/`email` dù schema SQLite vẫn cho phép `UPDATE`).
  - `g_presence[1024]` (`log_history.c`): lưu trạng thái kết nối `ONLINE`/`OFFLINE` theo cặp `(room_id, user_id)` trong mảng tĩnh RAM dưới khóa `g_db_mutex`, tự ghi đè slot `OFFLINE` cũ nhất khi đầy 1024 phần tử và xóa trắng khi server khởi động lại.
  - `g_db` + `g_db_mutex`: giữ 1 kết nối SQLite toàn cục bảo vệ bằng mutex, đủ đáp ứng quy mô lớp học/đồ án; có thể tách read-pool nếu cần đọc đồng thời cao hơn.
