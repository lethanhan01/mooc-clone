# Tổng hợp toàn bộ file thuần C (Server & Client Native) để học & bảo vệ

Tài liệu này tổng hợp **toàn bộ mã nguồn viết bằng ngôn ngữ C11** của dự án ở cả hai đầu kết nối TCP (commit `0789dbc`, **100% không dùng HTTP**; khung gói tin `[4 byte độ dài Big-Endian][JSON UTF-8]` dùng **Jansson `-ljansson`**):

- **`server/` (16 file `.c` + 5 file `.h`):** xử lý nghiệp vụ, phân quyền, đồng bộ lịch trình & timer 1 giây, chấm điểm `SINGLE_CHOICE`/`MULTIPLE_CHOICE` bằng so khớp tập hợp chính xác, giám sát hiện diện trong RAM `g_presence[1024]` (heartbeat timeout `35s`), nhật ký thuần tệp theo giờ Việt Nam `UTC+7` (`logs/room_<roomId>.log`, `logs/server.log`, đã bỏ bảng `audit_logs`), băm mật khẩu bằng OpenSSL `SHA256()`, và truy vấn SQLite3 WAL **schema v5** (11 bảng, 9 index, 1 trigger). Liên kết `-lsqlite3 -ljansson -lcrypto -pthread`.
- **`client/native/` (2 file `.c`, 591 dòng + 1 file `.h`, 159 dòng):** cầu nối đơn luồng dùng **`select()`** (không dùng `pthread`), kết nối cố định `127.0.0.1:8080` (tự reconnect mỗi 2 giây), nhận lệnh `RPC` từ Electron qua `stdin`, đóng gói TCP sang Server C và trả `READY`/`RES`/`PUSH` qua `stdout`. Liên kết `-ljansson`.

---

## Bản đồ toàn bộ file C trong dự án

```text
mooc-clone/
|-- Makefile                         # (39 dòng)    Điều phối all/server/client-native/test/clean
|-- server/                          # === SERVER C11 (16 file .c, 7.269 dòng; 5 file .h, 1.273 dòng) ===
|   |-- Makefile                     # (128 dòng)   GCC (-Wall -Wextra -Werror -std=c11 -lsqlite3 -ljansson -lcrypto -pthread)
|   |-- include/                     # 5 header (.h, 1.273 dòng)
|   |   |-- protocol.h               # [KIÊN] (148 dòng)  Opcode (0x01..0xFF), MAX_FRAME_SIZE & hàm framing/format IP
|   |   |-- server.h                 # [HƯNG] (272 dòng)  ClientSession, AuthSession, mutex, broadcast & 8 hàm JSON inline
|   |   |-- db.h                     # [AN]   (255 dòng)  DB_SCHEMA_VERSION=4, g_db, helper SQLite, UTC & round2()
|   |   |-- auth.h                   # [HƯNG] (61 dòng)   auth_random_hex, auth_hash_password, auth_verify_password
|   |   |-- handlers.h               # [KIÊN] (537 dòng)  Khai báo toàn bộ handler & helper điều phối
|   |-- sql/                         # [AN]
|   |   |-- schema.sql               # 11 bảng SQLite3 (v5), 9 index, 1 trigger, user admin
|   |   |-- seed.sql                 # (843 dòng)   6 user demo, 4 học kỳ, 6 môn/bank 1-1, 144 câu hỏi ACTIVE
|   |-- src/                         # 16 file .c chia 6 nhóm domain (7.269 dòng)
|   |   |-- core/                    # (5 file .c, 1.406 dòng — đã phân riêng từng người, không còn file chung)
|   |   |   |-- main.c               # [HƯNG] (283 dòng)   Socket TCP, detached pthread, OFFLINE/presence, timer 1s
|   |   |   |-- protocol.c           # [KIÊN] (168 dòng)   send_all/recv_all/send_frame/recv_frame, format_client_addr
|   |   |   |-- db.c                 # [AN]   (448 dòng)   SQLite WAL v4, helper prepared-statement, parse_iso_utc, round2
|   |   |   |-- session.c            # [HƯNG] (287 dòng)   Token RAM, phân quyền, queue/flush broadcast, broadcast_all
|   |   |   |-- router.c             # [KIÊN] (220 dòng)   Vòng lặp đọc JSON, khóa g_db_mutex 1 chỗ & dispatch_opcode
|   |   |-- auth/                    # [HƯNG]  (3 file .c, 836 dòng)
|   |   |   |-- auth_crypto.c        # (93 dòng)    Sinh hex bằng rand(), SHA-256 trực tiếp bằng OpenSSL SHA256()
|   |   |   |-- auth_account.c       # (410 dòng)   Đăng ký, đăng nhập, me, sửa hồ sơ, đổi mật khẩu, đăng xuất
|   |   |   |-- student_admin.c      # (333 dòng)   Danh sách, import, xóa SV & phân công vào phòng (ghi ROOM_ASSIGN)
|   |   |-- audit/                   # [HƯNG]  (1 file .c, 677 dòng)
|   |   |   |-- log_history.c        # (677 dòng)   Log thuần tệp UTC+7, dedup RAM 256, byte-offset read, ping, lịch sử
|   |   |-- bank/                    # [AN]    (2 file .c, 1.258 dòng)
|   |   |   |-- bank_manager.c       # (709 dòng)   CRUD kỳ/môn/ngân hàng (1-1), từ chối clone-bank
|   |   |   |-- question_bank.c      # (549 dòng)   CRUD & import câu hỏi (SINGLE/MULTI, bỏ FILL, Clone-on-Edit)
|   |   |-- room/                    # [AN]    (2 file .c, 1.579 dòng)
|   |   |   |-- room_manager.c       # (917 dòng)   CRUD phòng riêng tư, validate khung giờ, monitorRows chống N+1
|   |   |   |-- room_monitor.c       # (662 dòng)   Timer 1s, đồng bộ lịch, AUTO_ZERO, heartbeat timeout 35s, results
|   |   |-- exam/                    # [KIÊN]  (3 file .c, 1.513 dòng)
|   |       |-- exam_waiting.c       # (186 dòng)   Vào/rời phòng chờ (bảo toàn is_assigned=1), JOIN/LEAVE_ROOM
|   |       |-- exam_session.c       # (690 dòng)   Bốc đề cân bằng độ khó, vào muộn 50%, F5, lưu ĐA, cờ, TAB_SWITCH
|   |       |-- exam_grading.c       # (637 dòng)   Chấm tập hợp chính xác, snapshot điểm, nộp bài & xem lại
|   |-- tests/
|       |-- test_server.c            # (2.691 dòng) 15 hàm test phía Server (cô lập log sang thư mục tạm)
|
|-- client/native/                   # === CLIENT NATIVE C11 (2 file .c, 591 dòng; 1 file .h, 159 dòng) ===
    |-- Makefile                     # (56 dòng)    GCC (-Wall -Wextra -Werror -std=c11 -ljansson)
|   |-- include/
|   |   |-- client.h                 # [KIÊN] (159 dòng)  SERVER_HOST/PORT, OP_SERVER_BROADCAST, prototype
|   |-- src/
|   |   |-- main.c                   # [HƯNG] (387 dòng)  select() giữa stdin & TCP server, tự reconnect mỗi 2s
|   |   |-- protocol.c               # [KIÊN] (204 dòng)  tcp_connect, send_all, recv_all, send_frame, recv_frame
|   |-- tests/
|       |-- test_client_backend.c    # [KIÊN] (230 dòng)  2 hàm test dùng socketpair (framing & RPC/PUSH)
```

---

## Phần 0 — Phân công khung lõi `server/src/core/` (5 file `.c`, 1.406 dòng — không còn file chung)

1. **[HƯNG] [server/src/core/main.c](server/src/core/main.c) (283 dòng):**
   - `srand(time(NULL))`, bỏ qua `SIGPIPE`, khởi tạo `g_clients[256]` (mỗi ô có `send_lock`), mở `data/exam_system.db` với `sql/schema.sql`, bind `0.0.0.0:8080` (`SO_REUSEADDR`, backlog `64`, đổi port qua `argv[1]`).
   - `timer_thread_fn()` (detached): mỗi `1 giây` gọi `auto_finish_expired_rooms()`.
   - `client_thread_fn()` (detached): gọi `server_handle_client()`. Khi `STUDENT` ngắt kết nối: khóa `g_db_mutex`, ghi log `OFFLINE` nếu đang có bài `EXAM` `IN_PROGRESS`, chuyển các phòng `ONLINE` sang `OFFLINE` trong RAM `g_presence` qua `presence_mark_user_offline()`, mở khóa rồi mới broadcast `PRESENCE_UPDATED`; cuối cùng đóng `fd` và gọi `reset_client_slot()`.
2. **[KIÊN] [server/src/core/protocol.c](server/src/core/protocol.c) (168 dòng) & [server/include/protocol.h](server/include/protocol.h) (148 dòng):**
   - Đóng khung `[4 byte độ dài Big-Endian][JSON UTF-8]`, `MAX_FRAME_SIZE = 4 MiB`.
   - `send_all()` (`MSG_NOSIGNAL`, retry `EINTR`), `recv_all()` (phân biệt `0` EOF sạch và `-1` lỗi/cụt gói), `send_frame()` (giữ `send_lock` trọn header + payload), `recv_frame()` (cấp phát heap `len + 1` có `'\0'`, caller phải `free()`), `format_client_addr()` (`"a.b.c.d:port"`).
3. **[AN] [server/src/core/db.c](server/src/core/db.c) (448 dòng) & [server/include/db.h](server/include/db.h) (255 dòng) & `server/sql/{schema,seed}.sql`:**
   - `DB_SCHEMA_VERSION = 4`. `db_init()` tạo `data/` và `logs/`, đặt `busy_timeout = 5000`, `PRAGMA journal_mode=WAL`, `PRAGMA foreign_keys=ON`; chưa có bảng `users` thì chạy `sql/schema.sql`, nếu đã có thì đối chiếu `db_get_user_version() == 4` (không tự `ALTER TABLE`).
   - Helper prepared-statement: `db_prepare`, `db_next_row`, `db_close_stmt`, `db_run_sql`, `db_run_and_close`, `db_insert_and_close`, `db_get_int_and_close`, `db_set_int`, `db_set_int_or_null` (`<= 0` -> `NULL`), `db_set_double`, `db_set_text` (`SQLITE_TRANSIENT`), `db_read_int`, `db_read_double`, `db_read_text`, `db_is_null`, `db_get_user_version`.
   - Tiện ích thời gian/điểm: `format_iso_utc()` (`gmtime_r`), `now_iso_utc()`, `parse_iso_utc()` (thuật toán Howard Hinnant `days_from_civil()`, bắt buộc `'Z'`, kiểm tra round-trip chống ngày ảo), `round2()` (ép `int` trung gian — chỉ dùng cho điểm/phần trăm nhỏ).
4. **[HƯNG] [server/src/core/session.c](server/src/core/session.c) (287 dòng) & [server/include/server.h](server/include/server.h) (272 dòng):**
   - **8 hàm JSON inline trong `server.h`:** `jstr`, `jint`, `jhas`, `jset_int`, `jset_real`, `jset_bool`, `jset_str`, `jset_obj`.
   - Quản lý phiên: `session_save()`, `session_lookup()`, `session_remove()`.
   - Xác thực: `resolve_actor_user()` (ưu tiên socket `cli` -> fallback `req["token"]` và gắn ngược vào `cli`), `require_uid()`, `require_teacher()` (*lưu ý hiện trạng:* chỉ chặn khi `cli->user_id > 0 && role != "TEACHER"`).
   - Broadcast ngoài khóa DB: `session_queue_broadcast()` (tối đa `MAX_PENDING_BROADCASTS = 32`/client) -> `session_flush_broadcasts()` -> `broadcast_all()` (nhận quyền sở hữu JSON, tự `json_decref()`).
   - **Thứ tự khóa mutex bắt buộc:** `g_db_mutex` -> `g_clients_mutex` -> `cli->send_lock`.
5. **[KIÊN] [server/src/core/router.c](server/src/core/router.c) (220 dòng) & [server/include/handlers.h](server/include/handlers.h) (537 dòng):**
   - `server_handle_client()`: (1) `recv_frame()` -> (2) `json_loadb()` + `free(raw)` -> (3) đọc `msg/seq/data` -> (4) khóa `g_db_mutex` gọi `dispatch_opcode()` -> (4.5) mở khóa rồi `session_flush_broadcasts()` -> (5) `send_json_reply()` (`msg + 1`) hoặc `send_error_reply()` -> (6) `json_decref(out)` và `json_decref(frame)`.
   - Chú ý thứ tự `if` trong `OP_EXAM_SUBMIT_REQ`: `toggle-flag` -> `tab-switch` -> `attemptId + questionId` (lưu đáp án) -> `attemptId + action="result"` -> `attemptId` (nộp bài) -> `roomId` (`handle_room_finish`).

---

## Phần 1 — NGƯỜI 1: HƯNG (Server: 6 file `.c` + 2 `.h`, 2.083 dòng; Client Native: 1 file `.c`, 387 dòng)

| File | Độ dài | Nội dung cốt lõi |
| :--- | :---: | :--- |
| [server/include/auth.h](server/include/auth.h) | 61 | Khai báo 3 hàm mật mã dùng chung |
| [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c) | 93 | `auth_random_hex()`, `auth_hash_password()` (OpenSSL `SHA256()`), `auth_verify_password()` |
| [server/src/auth/auth_account.c](server/src/auth/auth_account.c) | 410 | `handle_auth_register()`, `handle_auth_login()` (`me`, `change-password`, `update-profile`, `logout`) |
| [server/src/auth/student_admin.c](server/src/auth/student_admin.c) | 333 | `handle_student_admin()` (`list`, `import`, `delete`, `assign`, `import-assign`; ghi `ROOM_ASSIGN`) |
| [server/src/audit/log_history.c](server/src/audit/log_history.c) | 677 | Nhật ký thuần tệp UTC+7, dedup RAM 256, đọc tăng dần byte offset, presence/heartbeat, `OP_PING`, lịch sử thi |

**Điểm mới cần nắm trong [log_history.c](server/src/audit/log_history.c):**
- Bảng `audit_logs` **đã bị gỡ bỏ ở schema v4**. Log được ghi nối trực tiếp vào `<log_dir>/room_<roomId>.log` (hoặc `server.log` khi `room_id <= 0`) với định dạng `[YYYY-MM-DD HH:mm:ss] [ACTION] <actor> | <ip> | <meta>` theo giờ `UTC+7`.
- `sanitize_log_field()` thay ký tự điều khiển `< 0x20` bằng khoảng trắng và lùi khỏi byte UTF-8 cắt dở để `json_string()` luôn hợp lệ.
- `log_activity_idemp()` kiểm tra chống trùng `event_id` trên ring-buffer RAM `g_dedup_ring[256][96]` (chỉ ghi vào ring-buffer sau khi ghi file thành công; trả `1` mới ghi, `-1` trùng, `0` lỗi/thiếu action).
- `log_set_dir()` & `log_reset_dedup_cache()` phục vụ cô lập log trong unit test.
- `presence_touch()` cập nhật mảng RAM `g_presence[1024]` và chỉ ghi `ONLINE` đúng 1 lần khi chuyển `OFFLINE -> ONLINE` trong phòng `EXAM` `RUNNING`.
- `handle_ping()` xử lý `OP_PING` (`0xFE`), trả `status`/`serverNow` và broadcast `PRESENCE_UPDATED` nếu sinh viên đổi trạng thái kết nối.
- `handle_get_audit_logs()` yêu cầu quyền giáo viên, đọc file tăng dần theo **byte offset** `afterId` (`limit` `1..10000`, ngắt lô `1 MiB`), trả `{ text, lastId, count, hasMore }`.
- `handle_get_my_attempts()` đồng bộ trước phòng/bài quá hạn của sinh viên rồi trả `{ items: [...] }` bằng 1 câu SQL (tránh N+1; ẩn điểm nếu bài chưa chốt).

---

## Phần 2 — NGƯỜI 2: AN (Server: 5 file `.c` + 1 `.h` + 2 `.sql`, 3.285 dòng `.c`)

| File | Độ dài | Nội dung cốt lõi |
| :--- | :---: | :--- |
| [server/src/bank/bank_manager.c](server/src/bank/bank_manager.c) | 709 | `handle_bank_list()`, `handle_bank_mutate()` (`create/update/delete-semester`, `create/update/delete-subject`, `create/update/delete-bank`, từ chối `clone-bank` để giữ bất biến 1 môn = 1 ngân hàng) |
| [server/src/bank/question_bank.c](server/src/bank/question_bank.c) | 549 | `is_valid_question()`, `bank_exists()`, `save_question_to_db()`, `list_bank_questions_json()`, `handle_question_query()`, `handle_question_create()` (Clone-on-Edit nếu câu đã thi), `handle_question_delete()`, `handle_question_import()` (all-or-nothing; đã bỏ `FILL`) |
| [server/src/room/room_manager.c](server/src/room/room_manager.c) | 917 | `split_equal_counts()`, `collect_room_participant_ids()`, `student_can_access_room()`, `build_room_summary_by_id()`, `handle_room_list()` (`monitorRows` chống N+1), `validate_room_window()` (`ends > starts`, `2*(ends-starts) > 3*duration`), `handle_room_update()`, `handle_room_create_or_update()` (mọi phòng riêng tư, định danh bằng `id`, ghi `ROOM_CREATE`/`ROOM_UPDATE`/`ROOM_START`/`ROOM_DELETE`, broadcast `ROOM_CREATED`) |
| [server/src/room/room_monitor.c](server/src/room/room_monitor.c) | 662 | `finish_room_with_actor()`, `finish_room_by_id()`, `sync_room_schedule_by_id()`, `auto_finish_expired_rooms()` (tự mở phòng, đóng phòng hết giờ, `AUTO_ZERO` cho SV vắng mặt, nộp bài cá nhân hết hạn, quét mất heartbeat quá `HEARTBEAT_TIMEOUT_SEC = 35`), `handle_room_finish()`, `auto_submit_expired_attempts_for_room()`, `handle_room_results()` |

---

## Phần 3 — NGƯỜI 3: KIÊN (Server: 5 file `.c` + 2 `.h`, 1.901 dòng; Client Native: 1 file `.c` + 1 `.h` + test, 204 dòng)

| File | Độ dài | Nội dung cốt lõi |
| :--- | :---: | :--- |
| [server/src/exam/exam_waiting.c](server/src/exam/exam_waiting.c) | 186 | `handle_room_join_or_leave()`: kiểm tra quyền phòng riêng tư (`is_assigned`), trạng thái & sức chứa; khi rời phòng vẫn bảo toàn `is_assigned = 1`; ghi `JOIN_ROOM`/`LEAVE_ROOM`; phát `PARTICIPANT_JOINED`/`STUDENT_LEFT` |
| [server/src/exam/exam_session.c](server/src/exam/exam_session.c) | 690 | `pick_questions()`, `shuffle_qids()`, `handle_attempt_start()` (kiểm tra vào muộn 50%, F5 khôi phục, `deadline_epoch`, ghi `START_EXAM`), `check_active_attempt()`, `handle_attempt_submit_answer()` (lưu `attempt_answer_options`, ghi `ANSWER_CHANGE`, phát `ANSWER_PROGRESS`), `handle_attempt_toggle_flag()`, `handle_attempt_tab_switch()` (`log_activity_idemp` chống trùng theo `eventId`, phát `TAB_SWITCH`) |
| [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) | 637 | `topic_stat_record()`, `topic_stats_to_json()`, `grade_attempt_question()` (so khớp tập hợp chính xác cho `SINGLE_CHOICE`/`MULTIPLE_CHOICE`, đã bỏ `FILL`), `grade_attempt_summary()`, `finalize_and_snapshot_attempt()`, `build_attempt_result()` (ẩn `isCorrect` khi đang thi `EXAM`), `handle_attempt_submit_exam()` (ghi `SUBMIT_EXAM`, phát `STUDENT_SUBMITTED`), `handle_attempt_get_result()` |

---

## Phần 4 — Client Native C11 (`client/native/`, 2 file `.c`, 591 dòng)

| File | Độ dài | Chức năng chính |
| :--- | :---: | :--- |
| [client/native/include/client.h](client/native/include/client.h) | 159 | `SERVER_HOST` (`"127.0.0.1"`), `SERVER_PORT` (`8080`), `MAX_FRAME_SIZE` (`4 MiB`), `OP_SERVER_BROADCAST` (`0x80`), `g_server_fd`, prototype mạng & handler |
| [client/native/src/protocol.c](client/native/src/protocol.c) | 204 | `tcp_connect()` (`inet_pton`, chỉ nhận IP số), `send_all()`, `recv_all()`, `send_frame()` (không cần mutex vì đơn luồng), `recv_frame()` |
| [client/native/src/main.c](client/native/src/main.c) | 387 | `send_push()`, `send_res()`, `close_server()`, `handle_server_packet()`, `handle_stdin_command()`, vòng lặp `select()` theo dõi `STDIN_FILENO` và `g_server_fd` (mất mạng thì timeout `2s`, tự reconnect và phát `SERVER_RECONNECTED`). Macro `#ifndef UNIT_TEST` ẩn `main()`/`on_signal()` khi biên dịch test |
| [client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c) | 230 | 2 test functions dùng `socketpair`: `test_tcp_framing_fragmented_and_sticky`, `test_rpc_and_push_flow` |

---

## Phần 5 — Danh sách Unit Test C hiện có

- **Server ([server/tests/test_server.c](server/tests/test_server.c), 2.691 dòng — 15 test functions):**
  1. `test_protocol_framing_and_sticky_stream`
  2. `test_sha256_hashing`
  3. `test_business_modules_and_timer`
  4. `test_db_schema_v2_constraints_and_version`
  5. `test_question_clone_on_edit_and_validation`
  6. `test_room_transactions_security_and_members`
  7. `test_attempt_options_snapshot_and_auto_submit`
  8. `test_audit_logs_and_no_n_plus_1_consistency`
  9. `test_semester_subject_bank_1to1_and_import_all_or_nothing`
  10. `test_room_schedule_constraints_and_late_entry`
  11. `test_format_client_addr`
  12. `test_per_question_grading_and_submit_modes`
  13. `test_room_end_grading_all_cases`
  14. `test_seed_sql_integrity`
  15. `test_audit_logs_text_incremental_and_index`
- **Client Native ([client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c), 230 dòng — 2 test functions):**
  1. `test_tcp_framing_fragmented_and_sticky`
  2. `test_rpc_and_push_flow`

Chạy toàn bộ trên Linux/WSL: `make all && make test`.

---

## Bảng tóm tắt "Mỗi người cầm file nào khi vấn đáp?"

| Thành viên | File C chính phụ trách | Ghi chú điểm nối |
| :--- | :--- | :--- |
| **HƯNG (2.083 + 387 dòng `.c`)** | **Hạ tầng socket:** [main.c](server/src/core/main.c), [server.h](server/include/server.h), [session.c](server/src/core/session.c), [client/native/src/main.c](client/native/src/main.c) / **Nghiệp vụ:** [auth.h](server/include/auth.h), [auth_crypto.c](server/src/auth/auth_crypto.c), [auth_account.c](server/src/auth/auth_account.c), [student_admin.c](server/src/auth/student_admin.c), [log_history.c](server/src/audit/log_history.c) | Gọi `db_*` của An, `send_frame`/`recv_frame` của Kiên; timer 1s gọi `auto_finish_expired_rooms` của An |
| **AN (3.285 dòng `.c` + SQL)** | **Database:** [db.h](server/include/db.h), [db.c](server/src/core/db.c), [schema.sql](server/sql/schema.sql), [seed.sql](server/sql/seed.sql) / **Nghiệp vụ:** [bank_manager.c](server/src/bank/bank_manager.c), [question_bank.c](server/src/bank/question_bank.c), [room_manager.c](server/src/room/room_manager.c), [room_monitor.c](server/src/room/room_monitor.c) | Dùng `session_queue_broadcast` của Hưng, `log_activity` của Hưng, được gọi từ `router.c` của Kiên |
| **KIÊN (1.901 + 204 dòng `.c`)** | **Truyền dòng & điều phối:** [protocol.h](server/include/protocol.h), [protocol.c](server/src/core/protocol.c), [handlers.h](server/include/handlers.h), [router.c](server/src/core/router.c), [client.h](client/native/include/client.h), [client/native/src/protocol.c](client/native/src/protocol.c), [test_client_backend.c](client/native/tests/test_client_backend.c) / **Nghiệp vụ:** [exam_waiting.c](server/src/exam/exam_waiting.c), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c) | Gọi `session_flush_broadcasts` của Hưng, `log_activity_idemp`/`presence_touch` của Hưng, `db_*` & `finish_room_by_id` của An |
