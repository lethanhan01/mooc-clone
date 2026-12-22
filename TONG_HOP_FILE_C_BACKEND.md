# Tổng hợp toàn bộ file thuần C (Server & Client) để học & bảo vệ

Tài liệu này tổng hợp **toàn bộ mã nguồn viết bằng ngôn ngữ C** của dự án ở cả hai đầu kết nối TCP (**100% không dùng HTTP**; khung gói tin `[4 byte độ dài big-endian][JSON UTF-8]` dùng **Jansson `-ljansson`**, viết tối giản bằng **8 hàm JSON**, **13 hàm SQLite**, **0% `json_pack`/`json_unpack`**, **0% toán tử `?:`** — tất cả đều dùng `if / else` tường minh và comment tiếng Việt):

* **`server/` (16 file `.c`, 4.077 dòng mã nguồn + 5 file `.h`, 243 dòng):** Server xử lý nghiệp vụ, phân quyền, timer 1 giây, chấm điểm 3 dạng câu hỏi, giám sát phòng thi (đã bỏ luồng giáo viên đóng phòng sớm), ghi log **chỉ cho sinh viên đang thi chính thức (`EXAM`)**, băm mật khẩu trực tiếp bằng OpenSSL `SHA256()`, và truy vấn SQLite3 qua 13 hàm helper trong [db.c](server/src/core/db.c) (đóng gói theo mô hình `fopen`/`fgets`/`fclose`). Link `-lsqlite3 -ljansson -lcrypto -pthread`.
* **`client/native/` (2 file `.c`, 305 dòng mã nguồn + 1 file `.h`, 20 dòng):** Cầu nối Client Native đơn luồng dùng **`select()`** (không dùng `pthread`), kết nối cố định tới `127.0.0.1:8080`, nhận lệnh `RPC` từ Electron qua `stdin`, đóng gói/gửi TCP sang Server C và trả `RES`/`PUSH` qua `stdout`. Link `-ljansson`.

---

## Tổng quan bản đồ toàn bộ file C trong dự án

```text
mooc-clone/
|-- Makefile                         # (21 dòng)  Gọi tắt all/server/client-native/test/clean cho 2 khối C
|-- server/                          # === ĐẦU SERVER THUẦN C (16 file .c, 4.077 dòng) ===
|   |-- Makefile                     # (56 dòng)  GCC (-Wall -Wextra -Werror -std=c11 -lsqlite3 -ljansson -lcrypto -pthread) -> server/build/
|   |-- build/                       # [ignored]  exam_server, unit_tests, obj/...
|   |-- include/                     # 5 file header (.h, 243 dòng)
|   |   |-- protocol.h               # (40 dòng)  Danh sách opcode + send_all/recv_all/send_frame/recv_frame
|   |   |-- server.h                 # (90 dòng)  ClientSession, AuthSession, mutex toàn cục, broadcast_all & 8 hàm JSON inline
|   |   |-- db.h                     # (44 dòng)  g_db, 13 hàm helper SQLite, hàm UTC & round2()
|   |   |-- auth.h                   # (8 dòng)   3 hàm mật mã: auth_random_hex, auth_hash_password, auth_verify_password
|   |   |-- handlers.h               # (61 dòng)  Khai báo toàn bộ handler nghiệp vụ 3 phân hệ & helper dùng chung
|   |-- sql/
|   |   |-- schema.sql               # 12 bảng SQLite3 (schema v4: users, semesters, subjects, question_banks, questions,
|   |                                #   question_options, exam_rooms, room_members, exam_attempts, attempt_answers,
|   |                                #   attempt_answer_options, room_client_presence; đã bỏ audit_logs)
|   |-- src/                         # (16 file .c chia 6 thư mục domain, 4.077 dòng)
|   |   |-- core/                    # [CHUNG] (5 file .c, 690 dòng)
|   |   |   |-- main.c               # (165 dòng) Mở socket TCP, pthread per-client, ghi log OFFLINE khi SV rớt mạng, timer 1s
|   |   |   |-- protocol.c           # (69 dòng)  send_all/recv_all/send_frame/recv_frame (khung 4 byte big-endian)
|   |   |   |-- db.c                 # (159 dòng) Mở SQLite WAL + schema.sql (tái dùng db_run_sql) + 13 hàm SQLite + UTC + round2()
|   |   |   |-- session.c            # (157 dòng) Session token, xác thực quyền, broadcast_all() & handle_server_stats
|   |   |   |-- router.c             # (140 dòng) Vòng lặp đọc gói JSON, khóa g_db_mutex 1 chỗ & điều phối opcode
|   |   |-- auth/                    # [HƯNG]  (3 file .c, 562 dòng)
|   |   |   |-- auth_crypto.c        # (45 dòng)  Sinh hex bằng rand(), băm SHA-256 trực tiếp bằng OpenSSL SHA256()
|   |   |   |-- auth_account.c       # (306 dòng) Đăng ký, đăng nhập, hồ sơ, đổi mật khẩu, đăng xuất
|   |   |   |-- student_admin.c      # (211 dòng) Danh sách, import/thêm SV (bắt buộc đủ 3 trường), xóa SV & phân SV vào phòng
|   |   |-- audit/                   # [HƯNG]  (1 file .c)
|   |   |   |-- log_history.c        # Ghi log thuần tệp (logs/room_<id>.log, logs/server.log), presence ONLINE/OFFLINE, đọc theo byte offset & lịch sử làm bài
|   |   |-- bank/                    # [AN]    (2 file .c, 672 dòng)
|   |   |   |-- bank_manager.c       # (369 dòng) Kỳ học, môn học, CRUD & nhân bản ngân hàng (INSERT ... SELECT)
|   |   |   |-- question_bank.c      # (303 dòng) CRUD câu hỏi (SINGLE/MULTI/FILL) & import hàng loạt (bắt buộc hợp lệ)
|   |   |-- room/                    # [AN]    (2 file .c, 836 dòng)
|   |   |   |-- room_manager.c       # (560 dòng) CRUD phòng (1 hoặc batch 1–20), validate chặt, PUBLIC/PRIVATE, UNION & monitorRows
|   |   |   |-- room_monitor.c       # (276 dòng) Mở phòng, tự thu bài hết giờ & KPI kết quả (đã bỏ đóng phòng sớm)
|   |   |-- exam/                    # [KIÊN]  (3 file .c, 1.107 dòng)
|   |       |-- exam_waiting.c       # (129 dòng) Vào/rời phòng chờ SV, kiểm tra phòng PRIVATE & phát broadcast
|   |       |-- exam_session.c       # (506 dòng) Bốc đề đều độ khó (rand()), lưu đáp án, gắn cờ & báo chuyển tab
|   |       |-- exam_grading.c       # (472 dòng) Chấm điểm 3 dạng (strcasecmp), nộp bài, remainingSeconds & xem lại
|   |-- tests/
|       |-- test_server.c            # (659 dòng) Bộ unit test C phía Server (3/3 suites, kèm test báo lỗi dữ liệu thiếu/sai)
|
|-- client/native/                   # === ĐẦU CLIENT NATIVE THUẦN C (2 file .c, 305 dòng; select() không pthread) ===
    |-- Makefile                     # (25 dòng)  GCC (-Wall -Wextra -Werror -std=c11 -ljansson) -> client/native/build/
    |-- build/                       # [ignored]  exam_client, client_unit_tests
    |-- include/
    |   |-- client.h                 # (20 dòng)  SERVER_HOST/PORT, OP_SERVER_BROADCAST, prototype mạng & handler stdin/packet
    |-- src/
    |   |-- main.c                   # [CHUNG] (224 dòng) Vòng lặp select() giữa stdin (Electron) & TCP server, tự reconnect mỗi 2s
    |   |-- protocol.c               # [CHUNG] (81 dòng)  tcp_connect, send_all, recv_all, send_frame, recv_frame
    |-- tests/
        |-- test_client_backend.c    # (138 dòng) Unit test C phía Client Native (2/2 suites)
```

---

## Phần 0 — Khung lõi dùng chung (5 file `.c` hạ tầng, 690 dòng)

Mỗi thành viên chỉ cần nắm luồng đi qua 5 file hạ tầng sau để trả lời *"Gói tin từ Electron đi qua Socket tới SQLite ở Server như thế nào?"*:

1. [server/src/core/main.c](server/src/core/main.c) *(165 dòng)*
   * Khởi tạo `srand(time(NULL))`, mảng `g_clients` / `g_sessions`, mở DB bằng `db_init("data/exam_system.db", "sql/schema.sql")`, mở socket TCP lắng nghe cổng `8080` (hoặc `argv[1]`; ngoài `1..65535` thì dùng `8080`).
   * Mỗi kết nối mới tạo 1 thread chạy `client_thread_fn()` -> gọi `server_handle_client()`. Khi socket đóng, nếu là **`STUDENT` đang có bài `EXAM` ở trạng thái `IN_PROGRESS`**, tự động ghi log **`OFFLINE`** vào `logs/room_<roomId>.log` và cập nhật `room_client_presence`.
   * Luồng nền `timer_thread_fn()` chạy mỗi `1 giây` gọi `auto_finish_expired_rooms()` để tự đóng phòng thi hết giờ.
2. [server/src/core/protocol.c](server/src/core/protocol.c) *(69 dòng)* & [server/include/protocol.h](server/include/protocol.h) *(40 dòng)*
   * Đóng khung gói tin: `[4 byte độ dài big-endian][chuỗi JSON UTF-8]` để tránh dính/cắt gói trên TCP.
   * 4 hàm cơ bản: `send_all()`, `recv_all()`, `send_frame()` (khóa `send_lock` tránh 2 luồng ghi chồng lên 1 socket), `recv_frame()`.
3. [server/src/core/db.c](server/src/core/db.c) *(159 dòng)* & [server/include/db.h](server/include/db.h) *(44 dòng)*
   * `db_init()`: bật `PRAGMA journal_mode=WAL;`, `PRAGMA foreign_keys=ON;`, `sqlite3_busy_timeout(g_db, 5000)`, nạp `sql/schema.sql` qua `db_run_sql()` nếu chưa có bảng `users`.
   * Đúng **13 hàm helper SQLite** (dễ nhớ như thao tác đọc file):
     * Mở / lặp dòng / đóng: `db_prepare()`, `db_next_row()`, `db_close_stmt()`
     * Chạy nhanh tự đóng: `db_run_sql()`, `db_run_and_close()`, `db_insert_and_close()`, `db_get_int_and_close()`
     * Gán tham số `?` (đếm từ 1): `db_set_int()`, `db_set_int_or_null()`, `db_set_text()`
     * Đọc cột (đếm từ 0): `db_read_int()`, `db_read_text()`, `db_is_null()`
   * Tiện ích: `format_iso_utc()`, `now_iso_utc()`, `round2()`, `db_close()`.
   * Toàn bộ lệnh gốc `sqlite3_step()` và `sqlite3_finalize()` chỉ nằm gọn bên trong `db.c`.
4. [server/src/core/session.c](server/src/core/session.c) *(157 dòng)* & [server/include/server.h](server/include/server.h) *(90 dòng)*
   * **8 hàm JSON inline trong `server.h`** (không dùng `json_pack`/`json_unpack`):
     * Đọc: `jstr()`, `jint()`, `jhas()`
     * Ghi: `jset_int()`, `jset_real()`, `jset_bool()`, `jset_str()` *(truyền `NULL` để ghi JSON `null`)*, `jset_obj()`
   * Quản lý phiên: `session_save()`, `session_lookup()`, `session_remove()`.
   * Xác thực người gửi: `resolve_actor_user()` (ưu tiên socket `cli` -> `token`; khi tìm thấy qua `token` sẽ lưu ngược vào `cli->user_id`/`cli->role` để lần rớt mạng sau vẫn ghi được log `OFFLINE`), `require_uid()`, `require_teacher()`.
   * Push realtime: `broadcast_all()` (gửi thẳng tới mọi client đang online và tự giải phóng `event_payload`).
   * Thống kê socket/phiên: `handle_server_stats()` (`OP_PING` + `action="stats"`).
5. [server/src/core/router.c](server/src/core/router.c) *(140 dòng)* & [server/include/handlers.h](server/include/handlers.h) *(61 dòng)*
   * `server_handle_client()`: vòng lặp `recv_frame()` -> `json_loadb()` -> khóa `g_db_mutex` đúng 1 chỗ quanh `dispatch_opcode()` -> nhả khóa -> trả kết quả (`msg_type + 1`) qua `send_json_reply()` / `send_error_reply()`.

---

## Phần 1 — NGƯỜI 1: HƯNG (4 file `.c` + 1 header `.h`, 772 dòng `.c`)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/include/auth.h](server/include/auth.h) | 8 dòng | Khai báo đúng 3 hàm mật mã dùng chung |
| [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c) | 45 dòng | Sinh hex ngẫu nhiên bằng `rand()`, băm/kiểm tra SHA-256 trực tiếp bằng OpenSSL `SHA256()` (`-lcrypto`) |
| [server/src/auth/auth_account.c](server/src/auth/auth_account.c) | 306 dòng | Đăng ký, đăng nhập, xem/sửa hồ sơ, đổi mật khẩu, đăng xuất (không ghi log tài khoản) |
| [server/src/auth/student_admin.c](server/src/auth/student_admin.c) | 211 dòng | Danh sách SV, import/thêm SV (bắt buộc đủ `username`, `fullName`, `email` có `@`), xóa SV & phân SV vào phòng |
| [server/src/audit/log_history.c](server/src/audit/log_history.c) | — | Ghi log thuần tệp (`logs/room_<id>.log` & `logs/server.log`), presence `ONLINE`/`OFFLINE`, đọc log phòng theo byte offset & lịch sử làm bài |

### Chi tiết các hàm Hưng cần nắm
1. **[auth_crypto.c](server/src/auth/auth_crypto.c):**
   * `auth_random_hex()`: gọi `rand() % 256` rồi xuất hex bằng `sprintf("%02x")` (đã `srand(time(NULL))` trong `main.c`).
   * `auth_hash_password()`: ghép `salt + password` bằng `memcpy()`, gọi trực tiếp `SHA256()` của OpenSSL (`-lcrypto`, không cần `popen()` hay mã hóa shell octal) rồi đổi 32 byte sang 64 ký tự hex.
   * `auth_verify_password()`: băm lại và so bằng `strcmp`.
2. **[auth_account.c](server/src/auth/auth_account.c):**
   * Helper nội bộ (`static`): `build_user_profile_json()`, `user_exists()`, `load_user_json()`, `save_client_session()`, `handle_change_password()`, `handle_update_profile()`.
   * Handler chính: `handle_auth_register()`, `handle_auth_login()` (điều phối `me`, `update-profile`, `change-password`, `logout`, và đăng nhập thường).
3. **[student_admin.c](server/src/auth/student_admin.c):**
   * Helper nội bộ: `build_students_array()`, `import_one_student()`, `add_room_member()`.
   * Handler chính: `handle_student_admin()` (kiểm tra `require_teacher()`, xử lý `list`, `import`, `delete`, `assign`/`assign-room`, `import-assign`).
4. **[log_history.c](server/src/audit/log_history.c):**
   * `log_activity()` / `log_activity_idemp()`: ghi thuần tệp theo chuẩn ISO UTC `[YYYY-MM-DDTHH:mm:ssZ] [ACTION] <actor> | <ip> | <meta>` vào `logs/room_<roomId>.log` (hoặc `logs/server.log` nếu `room_id <= 0`), kèm ring-buffer 256 `event_id` chống trùng `TAB_SWITCH` và `log_set_dir()` cô lập log khi chạy `make test`.
   * `presence_touch()` & `log_student_online_if_needed()`: theo dõi `ONLINE`/`OFFLINE` qua `room_client_presence` để ghi đúng 1 dòng `ONLINE` khi sinh viên quay lại bài `EXAM IN_PROGRESS` sau khi mất kết nối.
   * **Quy tắc ghi log hiện tại (Schema v4 — đã bỏ bảng `audit_logs`):** ghi hành vi quản trị phòng của giáo viên (`ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`) cho mọi phòng; ghi hành vi sinh viên (`JOIN_ROOM`, `LEAVE_ROOM`, `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `HEARTBEAT_TIMEOUT`, `SUBMIT_EXAM`, `FORCE_SUBMIT`, `AUTO_ZERO`) chỉ cho phòng `EXAM`. Số lần `TAB_SWITCH` được đếm trực tiếp ở `exam_attempts.tab_switch_count`.
   * `handle_get_audit_logs()`: yêu cầu quyền giáo viên, đọc tăng dần trực tiếp từ `logs/room_<roomId>.log` theo byte offset (`afterId` -> `lastId`, giới hạn 1 MiB/batch) trả về `{ text, lastId, count, hasMore }`.
   * `handle_get_my_attempts()`: trả danh sách cơ bản `{ "items": [...] }` các bài thi/luyện tập của sinh viên.
* **Bảng SQLite liên quan:** `users`, `room_members`, `exam_attempts` (`tab_switch_count`), `room_client_presence`.

---

## Phần 2 — NGƯỜI 2: AN (4 file `.c`, 1.508 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/bank/bank_manager.c](server/src/bank/bank_manager.c) | 369 dòng | Danh mục kỳ/môn, tạo/sửa/xóa và nhân bản ngân hàng câu hỏi (`INSERT ... SELECT`) |
| [server/src/bank/question_bank.c](server/src/bank/question_bank.c) | 303 dòng | CRUD câu hỏi (`SINGLE_CHOICE`/`MULTI`/`FILL`) & import hàng loạt (kiểm tra chặt bằng `is_valid_question`) |
| [server/src/room/room_manager.c](server/src/room/room_manager.c) | 560 dòng | Tạo 1/nhiều phòng (1–20), validate chặt, `PUBLIC`/`PRIVATE`, `EXAM`/`PRACTICE`, `UNION` & `monitorRows` |
| [server/src/room/room_monitor.c](server/src/room/room_monitor.c) | 276 dòng | Mở phòng, timer tự thu bài hết giờ & KPI kết quả phòng thi (đã bỏ `handle_room_finish`) |

### Chi tiết các hàm An cần nắm
1. **[bank_manager.c](server/src/bank/bank_manager.c):**
   * `parse_tags_to_csv()`, `build_bank_json()`.
   * `handle_bank_list()`: lấy danh mục kỳ/môn (`semesters-subjects`), danh sách bộ đề, hoặc chi tiết bộ đề (gọi `list_bank_questions_json()`).
   * `handle_bank_mutate()`: `create-subject`, `update-subject`, `create-bank`/`create`, `update-bank`, `clone-bank`, `delete-bank`.
2. **[question_bank.c](server/src/bank/question_bank.c):**
   * `build_question_json()`, `read_questions_array()`, `load_question_by_id()`, `list_bank_questions_json()`, `save_question_to_db()`.
   * `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`, `handle_question_import()`.
3. **[room_manager.c](server/src/room/room_manager.c):**
   * `split_equal_counts()`: tự chia đều số câu vào 3 mức `EASY`/`MEDIUM`/`HARD`.
   * `build_room_summary_by_id()`, `collect_room_participant_ids()`, `build_monitor_rows()`, `build_room_detail_by_code()`.
   * `handle_room_list()`: trả danh sách phòng (ẩn phòng `PRIVATE` với SV chưa được phân công) hoặc chi tiết phòng kèm `monitorRows`. *(Đã bỏ hoàn toàn trang Tổng quan Giáo viên theo học kỳ ở frontend.)*
   * `handle_room_create_or_update()`: tạo 1 hoặc batch `1..20` phòng, sửa cấu hình, xóa phòng.
4. **[room_monitor.c](server/src/room/room_monitor.c):**
   * `finish_room_by_code()`, `broadcast_room_ended()`, `auto_finish_expired_rooms()` (được timer thread 1 giây gọi).
   * `handle_room_start()` *(đã xóa `handle_room_finish()` — giáo viên không thể ngắt/đóng phòng thi sớm)*.
   * `handle_room_results()`: tổng hợp `rows[]` và 4 chỉ số KPI kết quả phòng thi (`submittedCount`, `totalStudents`, `averageScore10`, `highestScore10`, `passRate`) để frontend hiển thị và xuất Excel `.xlsx`.
* **Bảng SQLite liên quan:** `semesters`, `subjects`, `question_banks`, `questions`, `question_options`, `exam_rooms`, `room_members`.

---

## Phần 3 — NGƯỜI 3: KIÊN (3 file `.c`, 1.107 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/exam/exam_waiting.c](server/src/exam/exam_waiting.c) | 129 dòng | Vào/rời phòng chờ SV, chặn phòng `PRIVATE` chưa gán & phát broadcast |
| [server/src/exam/exam_session.c](server/src/exam/exam_session.c) | 506 dòng | Bốc đề đều độ khó (`rand()`), vào/khôi phục bài, lưu đáp án, gắn cờ & chuyển tab |
| [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) | 472 dòng | Chấm điểm 3 dạng (`strcasecmp`), nộp bài, trả `remainingSeconds` & xem lại |

### Chi tiết các hàm Kiên cần nắm
1. **[exam_waiting.c](server/src/exam/exam_waiting.c):**
   * `handle_room_join_or_leave()`: kiểm tra phòng tồn tại/hết giờ/sức chứa/quyền `PRIVATE`, thêm hoặc xóa `room_members`, phát broadcast `PARTICIPANT_JOINED` / `STUDENT_LEFT` (không ghi log phòng chờ).
2. **[exam_session.c](server/src/exam/exam_session.c):**
   * `pick_questions()`, `shuffle_qids()` (trộn ngẫu nhiên bằng `rand() % (i + 1)`), `check_active_attempt()`.
   * `handle_attempt_start()`: nếu có bài `IN_PROGRESS` thì khôi phục (và gọi `log_student_online_if_needed()` nếu là `EXAM`); nếu chưa có thì bốc đề `EASY`/`MEDIUM`/`HARD`, tạo `exam_attempts` + `attempt_answers`, ghi `START_EXAM` (chỉ khi `EXAM`).
   * `handle_attempt_submit_answer()`: lưu/đổi đáp án xuống SQLite, phát `ANSWER_PROGRESS`; chỉ khi `EXAM` mới gọi `log_student_online_if_needed()` và ghi `ANSWER_CHANGE` (kèm `answer=...` cắt gọn tối đa 120 ký tự).
   * `handle_attempt_toggle_flag()`: lưu `attempt_answers.is_flagged`.
   * `handle_attempt_tab_switch()`: chỉ khi `EXAM` mới ghi log `TAB_SWITCH` và phát cảnh báo realtime cho giáo viên.
3. **[exam_grading.c](server/src/exam/exam_grading.c):**
   * `trim_copy()` (vòng lặp cắt khoảng trắng đơn giản), `parse_option_ids()` (dùng `strtok`), `topic_stat_record()`, `topic_stats_to_json()`.
   * `grade_attempt_question()` (chấm `MULTI`, `FILL` dùng `strcasecmp`, `SINGLE`), `grade_attempt_summary()`.
   * `build_question_for_attempt()`, `build_attempt_result()`: ẩn `isCorrect` khi bài `EXAM` đang `IN_PROGRESS`; trả `remainingSeconds` chuẩn theo giờ server và `topicBreakdowns` khi bài đã nộp.
   * `handle_attempt_submit_exam()`: cập nhật `SUBMITTED`, ghi `SUBMIT_EXAM` (chỉ khi `EXAM`), phát `STUDENT_SUBMITTED`.
   * `handle_attempt_get_result()`: kiểm tra quyền xem, gọi `log_student_online_if_needed()` khi SV tải lại bài đang làm dở, trả `build_attempt_result()`.
* **Bảng SQLite liên quan:** `exam_rooms`, `room_members`, `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

---

## Phần 4 — Client Native thuần C (`client/native/`, 2 file `.c`, 305 dòng)

| File | Độ dài | Chức năng chính |
| :--- | :---: | :--- |
| [client/native/include/client.h](client/native/include/client.h) | 20 dòng | Khai báo `SERVER_HOST` (`127.0.0.1`), `SERVER_PORT` (`8080`), `OP_SERVER_BROADCAST` (`0x80`) và các hàm cầu nối |
| [client/native/src/protocol.c](client/native/src/protocol.c) | 81 dòng | `tcp_connect()`, `send_all()`, `recv_all()`, `send_frame()`, `recv_frame()` (khung 4 byte big-endian giống server; đã bỏ nhánh `"localhost"` & `#ifndef MSG_NOSIGNAL`) |
| [client/native/src/main.c](client/native/src/main.c) | 224 dòng | `send_push()`, `send_res()`, `close_server()`, `handle_server_packet()`, `handle_stdin_command()`, vòng lặp `select()` nghe đồng thời `stdin` và socket TCP (mất mạng thì tự thử nối lại mỗi 2 giây và báo `SERVER_DISCONNECTED`/`SERVER_RECONNECTED`) |
| [client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c) | 138 dòng | Unit test C với `socketpair`: kiểm tra framing phân mảnh/dính gói và luồng `RPC`/`RES`/`PUSH` |

---

## Bảng tóm tắt "Mỗi người cầm đúng file nào khi vấn đáp?"

| Thành viên | File C chính phải nắm | Điểm nối hạ tầng cần biết |
| :--- | :--- | :--- |
| **HƯNG** | [auth.h](server/include/auth.h), [auth_crypto.c](server/src/auth/auth_crypto.c), [auth_account.c](server/src/auth/auth_account.c), [student_admin.c](server/src/auth/student_admin.c), [log_history.c](server/src/audit/log_history.c) | [session.c](server/src/core/session.c) (`session_*`, `resolve_actor_user`, `require_uid`, `require_teacher`, `handle_server_stats`) & [main.c](server/src/core/main.c) (ghi `OFFLINE` khi ngắt socket) |
| **AN** | [bank_manager.c](server/src/bank/bank_manager.c), [question_bank.c](server/src/bank/question_bank.c), [room_manager.c](server/src/room/room_manager.c), [room_monitor.c](server/src/room/room_monitor.c) | [main.c](server/src/core/main.c) (timer 1 giây gọi `auto_finish_expired_rooms`) & [session.c](server/src/core/session.c) (`broadcast_all`) |
| **KIÊN** | [exam_waiting.c](server/src/exam/exam_waiting.c), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c) | [log_history.c](server/src/audit/log_history.c) (`log_activity`, `log_student_online_if_needed`) & [room_monitor.c](server/src/room/room_monitor.c) (`finish_room_by_code`) |
| **Cả 3 người** | **Server:** [main.c](server/src/core/main.c), [protocol.c](server/src/core/protocol.c), [db.c](server/src/core/db.c), [session.c](server/src/core/session.c), [router.c](server/src/core/router.c), [schema.sql](server/sql/schema.sql) <br> **Client Native:** [main.c](client/native/src/main.c), [protocol.c](client/native/src/protocol.c) | [test_server.c](server/tests/test_server.c), [test_client_backend.c](client/native/tests/test_client_backend.c) |

---

## Phần 5 — Kiểm chứng hiện tại

* **Server C (`make -C server all test`):** Biên dịch sạch 0 cảnh báo với `-Wall -Wextra -Werror -std=c11` (link `-lsqlite3 -ljansson -lcrypto -pthread`, yêu cầu `libssl-dev`), **3/3 test suites PASS** (`test_protocol_framing_and_sticky_stream`, `test_sha256_hashing`, `test_business_modules_and_timer`).
* **Client Native C (`make -C client/native all test`):** Biên dịch sạch 0 cảnh báo với `-Wall -Wextra -Werror -std=c11`, **2/2 test suites PASS** (`test_tcp_framing_fragmented_and_sticky`, `test_rpc_and_push_flow`).
* **Frontend (`npm --prefix client run build`):** `tsc && vite build` sạch 0 lỗi (đã gỡ hoàn toàn nút/luồng giáo viên đóng phòng sớm).
* **Rà soát code dễ đọc:** 0 toán tử `?:` trong toàn bộ file `.c`/`.h`, 0 `json_pack`/`json_unpack`, 0 hàm SQLite rò rỉ ra ngoài `db.c` (mọi thao tác `sqlite3_step`/`sqlite3_finalize` chỉ ở `db.c`), không còn code tự điền/đoán dữ liệu giả (trừ khoa `"CNTT"` và học kỳ `'HK1'` vì giao diện thêm môn chưa có ô nhập riêng).
