# Tổng hợp toàn bộ file thuần C (Server & Client) để học & bảo vệ

Tài liệu này tổng hợp **toàn bộ mã nguồn viết bằng ngôn ngữ C** của dự án ở cả hai đầu kết nối TCP (**100% không dùng HTTP, 100% không dùng `cJSON` — truyền trực tiếp `char buf[]` thuần theo chuẩn IT4062**):
* **`server/` (17 file `.c`, 3.613 dòng mã nguồn C):** Server xử lý nghiệp vụ, phân quyền, timer, chấm điểm, thống kê KPI, log và SQLite3 qua bộ helper prepared-statement (`db_query`, `db_exec`, `db_exec_insert`, `db_scalar_long`), gom `pthread_mutex_lock/unlock(&g_db_mutex)` về 1 chỗ ở `route_by_opcode()`, băm SHA-256 bằng `popen("sha256sum")` & `/dev/urandom` (chỉ link `-lsqlite3 -pthread`), tổ chức theo 6 thư mục domain dưới `server/src/` và chia gọn theo 3 thành viên.
* **`client/native/` (4 file `.c`, 442 dòng mã nguồn C):** Lớp Client Native thuần C đặt tại `client/native/` bên trong ứng dụng Desktop Electron + React tại gốc `client/`, dùng **`select()` đơn luồng (0% `pthread`)** kế thừa phong cách IT4062 (`protocol.h` / `protocol.c` chỉ dùng `socket()` + `inet_pton()` + `connect()`, `send_all()`, `recv_all()`, `send_buf()`, `recv_buf()`, `parse_and_validate_ip()`, `parse_and_validate_port()`, `trim_newline()`), giữ 1 `AgentSession` + `PendingReq[32]` + `DynBuf` dùng chung cho `rx` và `stdin`, và chuyển tiếp `char buf[]` trực tiếp qua `stdin`/`stdout` với Electron Desktop (`encodeMsgBuf` / `decodeMsgBuf`).

---

## Tổng quan bản đồ toàn bộ file C trong dự án

```text
mooc-clone/
|-- Makefile                         # (21 dòng)  Điều phối all/server/client-native/test/clean cho 2 khối C
|-- server/                          # === ĐẦU SERVER THUẦN C (17 file .c, 3.613 dòng) ===
|   |-- Makefile                     # (57 dòng)  Biên dịch GCC (-std=c11 -Wall -Wextra -Werror, -lsqlite3 -pthread) -> server/build/
|   |-- build/                       # [ignored]  exam_server, unit_tests, obj/...
|   |-- include/                     # Các file header (.h, 274 dòng — giữ phẳng)
|   |   |-- protocol.h               # (47 dòng)  Đóng khung TCP 4-byte + send_all/recv_all/send_buf/recv_buf
|   |   |-- msg_buf.h                # (56 dòng)  Cấu trúc & API parser/builder buffer text MsgBuf (key=type:val)
|   |   |-- server.h                 # (55 dòng)  Struct ClientSession, AuthSession, mutex toàn cục & helper quyền/broadcast
|   |   |-- db.h                     # (26 dòng)  SQLite3 (g_db), helper prepared statements, UTC & round2() số nguyên
|   |   |-- auth.h                   # (25 dòng)  Sinh salt (/dev/urandom), băm SHA-256 (popen sha256sum) & build user MsgBuf [HƯNG]
|   |   |-- handlers.h               # (65 dòng)  Khai báo các hàm xử lý nghiệp vụ 3 phân hệ & grade_attempt_summary_locked()
|   |-- sql/
|   |   |-- schema.sql               # (405 dòng) 11 bảng SQLite3 + dữ liệu mẫu khởi tạo
|   |-- src/                         # (17 file .c chia 6 thư mục domain, 3.613 dòng)
|   |   |-- core/                    # [CHUNG] (6 file .c, 1.006 dòng)
|   |   |   |-- main.c               # (175 dòng) Mở socket TCP, signal(), pthread per-client & timer 1s
|   |   |   |-- protocol.c           # (94 dòng)  Gửi/nhận đủ byte chống dính/cắt gói TCP + parser IT4062
|   |   |   |-- msg_buf.c            # (195 dòng) Đọc/ghi khung văn bản key=type:val\n & mảng phân cấp (0% cJSON)
|   |   |   |-- db.c                 # (169 dòng) Mở SQLite WAL + schema.sql + helper va_list & round2()
|   |   |   |-- session.c            # (176 dòng) Token session, require_uid/require_teacher, hàng đợi broadcast & PING stats
|   |   |   |-- router.c             # (197 dòng) Khóa/mở g_db_mutex tập trung, flush broadcast & điều phối opcode 3 phân hệ
|   |   |-- auth/                    # [HƯNG]  (3 file .c, 471 dòng)
|   |   |   |-- auth_crypto.c        # (86 dòng)  Sinh salt từ /dev/urandom & băm SHA-256 qua popen("sha256sum")
|   |   |   |-- auth_account.c       # (222 dòng) Đăng ký, đăng nhập, hồ sơ, đổi mật khẩu, đăng xuất thu hồi token
|   |   |   |-- student_admin.c      # (163 dòng) Quản lý, import CSV sinh viên & phân sinh viên vào phòng
|   |   |-- audit/                   # [HƯNG]  (1 file .c, 256 dòng)
|   |   |   |-- log_history.c        # (256 dòng) Ghi log SQLite + server.log, xem log & tính KPI/biểu đồ lịch sử theo môn
|   |   |-- bank/                    # [AN]    (2 file .c, 482 dòng)
|   |   |   |-- bank_manager.c       # (231 dòng) Môn học, kỳ học, CRUD & nhân bản ngân hàng câu hỏi
|   |   |   |-- question_bank.c      # (251 dòng) CRUD câu hỏi (1/nhiều đáp án, điền từ), lọc độ khó/chủ đề & import CSV câu hỏi
|   |   |-- room/                    # [AN]    (2 file .c, 577 dòng)
|   |   |   |-- room_manager.c       # (377 dòng) Dashboard GV, CRUD phòng (PUBLIC/PRIVATE), giờ mở/đóng & monitorRows
|   |   |   |-- room_monitor.c       # (200 dòng) Mở/đóng phòng, tự thu bài hết giờ & tính KPI kết quả phòng thi
|   |   |-- exam/                    # [KIÊN]  (3 file .c, 821 dòng)
|   |       |-- exam_waiting.c       # (94 dòng)  Vào/rời phòng chờ SV, chặn phòng PRIVATE chưa gán & đẩy broadcast
|   |       |-- exam_session.c       # (351 dòng) Bốc đề ngẫu nhiên, vào/F5 bài thi, lưu đáp án, gắn cờ & báo chuyển tab
|   |       |-- exam_grading.c       # (376 dòng) Nộp bài, chấm điểm 3 dạng (dùng eq_ci), trả remainingSeconds & xem lại
|   |-- tests/
|       |-- test_server.c            # (507 dòng) Bộ unit test C phía Server
|
|-- client/native/                   # === ĐẦU CLIENT NATIVE THUẦN C (4 file .c, 442 dòng; select() 0% pthread, 0% cJSON) ===
    |-- Makefile                     # (41 dòng)  Biên dịch GCC (-std=c11 -Wall -Wextra -Werror, 0 thư viện ngoài) -> client/native/build/
    |-- build/                       # [ignored]  exam_client, client_unit_tests, obj/...
    |-- include/
    |   |-- protocol.h               # (33 dòng)  send_all/recv_all/send_buf/recv_buf, tcp_connect_host(), IP/Port validator, trim_newline
    |   |-- client_agent.h           # (69 dòng)  Struct DynBuf, PendingReq[32], AgentSession duy nhất & API select()
    |-- src/
    |   |-- main.c                   # [CHUNG] (37 dòng)  Kiểm tra IP/Port IT4062 và chạy stdio_bridge_run()
    |   |-- protocol.c               # [CHUNG] (89 dòng)  socket() + inet_pton() + connect() + send_all/recv_all + IT4062 helpers
    |   |-- tcp_session.c            # [CHUNG] (206 dòng) DynBuf dùng chung, 1 AgentSession, khớp @msg/@seq & timeout trong select()
    |   |-- stdio_bridge.c           # [CHUNG] (110 dòng) Vòng lặp select() trên STDIN_FILENO + socket, đọc CFG/STS/RPC & xuất RES/PUSH
    |-- tests/
        |-- test_client_backend.c    # (144 dòng) Unit test C (framing, fork mock server + agent_send_async()/agent_step_select() + Push 0x80)
```

---

## Phần 0 — Khung lõi dùng chung (6 file `.c` hạ tầng, 1.006 dòng)

Mỗi thành viên chỉ cần nắm luồng đi của 6 file hạ tầng sau để trả lời câu hỏi *"Gói tin TCP từ Client đi qua Socket và CSDL ở Server như thế nào?"*:

1. [server/src/core/main.c](server/src/core/main.c) *(175 dòng)*
   * Mở TCP Socket bằng `socket()`, `bind()`, `listen()` (kiểm tra port qua `parse_and_validate_port()`), bắt tín hiệu dừng gọn bằng `signal()`.
   * Vòng lặp `accept()` tạo 1 thread riêng (`pthread_create`) chạy `server_handle_client()` cho mỗi kết nối.
   * Tạo thêm 1 background timer thread chạy chu kỳ `1 giây/lần` gọi `auto_finish_expired_rooms()` để tự động đóng và thu bài phòng thi hết giờ.
2. [server/src/core/protocol.c](server/src/core/protocol.c) *(94 dòng)* & [server/include/protocol.h](server/include/protocol.h) *(47 dòng)*
   * Quy tắc khung gói tin: `[4 byte độ dài Big-Endian][chuỗi char buf[] UTF-8]` (chỉ giữ `<stdint.h>` cho `uint32_t` để cố định đúng 4 byte mạng).
   * Hàm `send_all()` (`MSG_NOSIGNAL`), `recv_all()`, `parse_and_validate_port()` và `trim_newline()` kế thừa chuẩn môn **IT4062**.
   * Hàm `send_buf()` khóa `send_lock` trước khi ghi để các thread không ghi đè lên cùng 1 socket.
3. [server/src/core/msg_buf.c](server/src/core/msg_buf.c) *(195 dòng)* & [server/include/msg_buf.h](server/include/msg_buf.h) *(56 dòng)*
   * Định dạng gói văn bản siêu gọn tự viết bằng C thuần (không thư viện ngoài): tiêu đề `@msg=<opcode>\n@seq=<seqId>\n`, theo sau bởi từng dòng `key=<type>:<giá trị>\n` (trong đó `type` là `s` chuỗi đã escape `\n`/`\r`/`\\`, `i` số nguyên, `f` số thực, `b` boolean, `z` null, `#` độ dài mảng, hỗ trợ mảng rỗng `#=0`).
   * Các hàm đọc/ghi đồng nhất: `msg_parse()`, `msg_serialize()`, `msg_str()`, `msg_int()`, `msg_long()`, `msg_double()`, `msg_bool()`, `msg_arr_len()`, `msg_add_*()`.
4. [server/src/core/db.c](server/src/core/db.c) *(169 dòng)*, [server/include/db.h](server/include/db.h) *(26 dòng)* & [server/sql/schema.sql](server/sql/schema.sql) *(405 dòng)*
   * `db_init()`: mở `SQLite3`, bật `PRAGMA journal_mode=WAL;`, `PRAGMA foreign_keys=ON;`, đặt `sqlite3_busy_timeout(g_db, 5000);`, nạp `schema.sql` và tự động nâng cấp cột mới (như `attempt_answers.is_flagged`) an toàn khi khởi động lại DB cũ.
   * Bộ helper prepared statements dùng `stdarg.h` (`va_list`, 100% chống SQL Injection): `db_query()`, `db_exec()`, `db_exec_insert()`, `db_scalar_long()`.
   * `stmt_str()`, `now_iso_utc()`, `format_iso_utc()`, `round2()` (làm tròn 2 chữ số thập phân bằng ép kiểu số nguyên), `db_close()`.
5. [server/src/core/session.c](server/src/core/session.c) *(176 dòng)* & [server/include/server.h](server/include/server.h) *(55 dòng)*
   * `session_save()`, `session_lookup()`, `session_remove()`, `resolve_actor_user_locked()`, `require_uid()`, `require_teacher()`: quản lý `session_token` trong bộ nhớ và xác thực nhanh danh tính/vai trò (`TEACHER` / `STUDENT`).
   * `push_broadcast_all()`, `session_queue_broadcast()`, `session_flush_broadcasts()`: xếp hàng và phát sự kiện Push Broadcast realtime (`ROOM_CREATED`, `PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`, `EXAM_STARTED`, `EXAM_ENDED`, `FORCE_SUBMIT`) sau khi đã mở khóa `g_db_mutex`.
   * `handle_server_stats()`: xử lý lệnh thống kê nhanh (`PING` + `action="stats"`), trả về số socket TCP đang mở (`onlineSockets`), số phiên đăng nhập (`activeSessions`) và tổng bản ghi log (`totalAuditLogs`).
6. [server/src/core/router.c](server/src/core/router.c) *(197 dòng)* & [server/include/handlers.h](server/include/handlers.h) *(65 dòng)*
   * `server_handle_client()`: vòng lặp đọc liên tục từ socket của 1 client qua `recv_buf()`, parse bằng `msg_parse()` và gọi `route_by_opcode()`.
   * `route_by_opcode()` gom `pthread_mutex_lock/unlock(&g_db_mutex)` về đúng 1 chỗ quanh `dispatch_opcode()`, rồi gọi `session_flush_broadcasts()` khi đã nhả mutex để đẩy gói tới 3 phân hệ của Hưng, An và Kiên.

---

## Phần 1 — NGƯỜI 1: HƯNG (4 file `.c` + 1 header `.h`, 727 dòng `.c`, tổng 752 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/include/auth.h](server/include/auth.h) | 25 dòng | Khai báo hàm sinh hex `/dev/urandom`, SHA-256 (`sha256sum`), `user_exists_locked()`, `build_user_profile_msg()` |
| [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c) | 86 dòng | Sinh salt & token từ `/dev/urandom`, băm/kiểm tra SHA-256 qua `popen("sha256sum")` |
| [server/src/auth/auth_account.c](server/src/auth/auth_account.c) | 222 dòng | Đăng ký, Đăng nhập, Đăng xuất thu hồi token (`LOGOUT`), Hồ sơ & Đổi mật khẩu |
| [server/src/auth/student_admin.c](server/src/auth/student_admin.c) | 163 dòng | Quản lý sinh viên, import CSV hàng loạt & phân danh sách sinh viên vào phòng |
| [server/src/audit/log_history.c](server/src/audit/log_history.c) | 256 dòng | Ghi log SQLite + `logs/server.log`, xem log & tính KPI/điểm TB theo môn (`subjectAverages`) cho lịch sử thi |

### Chi tiết các hàm Hưng cần nắm
1. **Trong [server/src/auth/auth_crypto.c](server/src/auth/auth_crypto.c):**
   * `auth_random_hex()` (đọc `/dev/urandom`), `auth_hash_password()` (chuyển `salt + password` sang escape bát phân và gọi `popen("printf '%b' '...' | sha256sum", "r")`), `auth_verify_password()`, `build_user_profile_msg()`, `user_exists_locked()`.
2. **Trong [server/src/auth/auth_account.c](server/src/auth/auth_account.c):**
   * `handle_auth_register()`: kiểm tra trùng username/email qua `user_exists_locked()`, băm mật khẩu + lưu bảng `users` bằng `db_exec_insert()` + ghi log `REGISTER`.
   * `handle_auth_login()`: hỗ trợ đăng nhập (`usernameOrEmail`), `action="me"`, `action="update-profile"`, `action="change-password"`, và `action="logout"` (gọi `session_remove()` thu hồi token + ghi log `LOGOUT`).
3. **Trong [server/src/auth/student_admin.c](server/src/auth/student_admin.c):**
   * `handle_student_admin()`: dùng `require_teacher()`, xử lý `list`, `import` (hàng loạt qua CSV), `delete`, và `assign`/`import-assign` phân sinh viên trực tiếp vào bảng `room_members`.
4. **Trong [server/src/audit/log_history.c](server/src/audit/log_history.c):**
   * `log_activity_locked()`: ghi song song vào bảng `audit_logs` (`db_exec()`) và file văn bản `logs/server.log`.
   * `handle_get_audit_logs()`: lấy nhật ký toàn hệ thống hoặc lọc riêng theo phòng thi.
   * `handle_get_my_attempts()`: lọc theo `subject`, dùng chung `grade_attempt_summary_locked()` để tính sẵn `summary.*` (`totalCount`, `examCount`, `practiceCount`, `averageScore10`, `highestScore10`, `averageAccuracy`), `availableSubjects[]` và `subjectAverages[]` (`utf8_short_label`) cùng breakdown theo chủ đề để Frontend vẽ biểu đồ trực tiếp.
* **Bảng SQLite liên quan:** `users`, `room_members`, `audit_logs`, `exam_attempts`.

---

## Phần 2 — NGƯỜI 2: AN (4 file `.c`, 1.059 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/bank/bank_manager.c](server/src/bank/bank_manager.c) | 231 dòng | Danh mục kỳ/môn, tạo/sửa/xóa và nhân bản ngân hàng đề (`clone-bank`) |
| [server/src/bank/question_bank.c](server/src/bank/question_bank.c) | 251 dòng | CRUD câu hỏi (1/nhiều đáp án, điền từ), lọc độ khó/chủ đề & import CSV |
| [server/src/room/room_manager.c](server/src/room/room_manager.c) | 377 dòng | Tạo 1/nhiều phòng, quyền `PUBLIC`/`PRIVATE`, `openAt`/`closeAt` & `monitorRows` |
| [server/src/room/room_monitor.c](server/src/room/room_monitor.c) | 200 dòng | Mở/đóng phòng, timer tự thu bài hết giờ & tính KPI kết quả phòng thi |

### Chi tiết các hàm An cần nắm
1. **Trong [server/src/bank/bank_manager.c](server/src/bank/bank_manager.c):**
   * `handle_bank_list()`: lấy danh sách kỳ học, môn học, bộ đề và chi tiết bộ đề (kèm danh sách câu hỏi qua `list_bank_questions_locked()`).
   * `handle_bank_mutate()`: xử lý `create-bank`/`create`, `update-bank`, `delete-bank`, nhân bản (`clone-bank`) bộ đề và `update-subject`.
2. **Trong [server/src/bank/question_bank.c](server/src/bank/question_bank.c):**
   * `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`, `handle_question_import()`: lưu và lọc câu hỏi 1 đáp án (`SINGLE_CHOICE`), nhiều đáp án (`MULTI`), điền từ (`FILL`), gắn độ khó & chủ đề, nhập hàng loạt CSV (không còn `<strings.h>`).
3. **Trong [server/src/room/room_manager.c](server/src/room/room_manager.c):**
   * `lazy_evaluate_room_locked()` & `build_room_summary_by_id_locked()`: tổng hợp thông tin phòng (gồm `openAt`, `closeAt`, `visibility`).
   * `handle_room_list()`: trả danh sách phòng (lọc ẩn phòng `PRIVATE` nếu người gọi là sinh viên chưa được gán vào `room_members`) và chi tiết phòng gồm `monitorRows` (dùng chung `grade_attempt_summary_locked()` để tính tiến độ, điểm và `tabSwitchCount`).
   * `handle_room_create_or_update()`: tạo 1 hoặc batch nhiều phòng, sửa cấu hình, xóa phòng.
4. **Trong [server/src/room/room_monitor.c](server/src/room/room_monitor.c):**
   * `handle_room_start()`: giáo viên mở phòng (`RUNNING`), lưu `ends_epoch` và đẩy broadcast `EXAM_STARTED` qua `session_queue_broadcast()`.
   * `handle_room_finish()`, `finish_room_by_code_locked()`, `auto_finish_expired_rooms()`: đóng phòng sớm hoặc đóng tự động từ timer 1 giây, tự động chấm điểm mọi bài đang làm dở bằng `grade_attempt_summary_locked()` và phát `EXAM_ENDED` + `FORCE_SUBMIT`.
   * `handle_room_results()`: tổng hợp mảng `rows[]` và tính sẵn 4 chỉ số KPI phòng thi `summary.*` (`submittedCount`, `totalStudents`, `averageScore10`, `highestScore10`, `passRate`).
* **Bảng SQLite liên quan:** `semesters`, `subjects`, `question_banks`, `questions`, `question_options`, `exam_rooms`, `room_members`.

---

## Phần 3 — NGƯỜI 3: KIÊN (3 file `.c`, 821 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/exam/exam_waiting.c](server/src/exam/exam_waiting.c) | 94 dòng | Vào/rời phòng chờ SV, kiểm tra phòng `PRIVATE` & phát broadcast `PARTICIPANT_JOINED`/`STUDENT_LEFT` |
| [server/src/exam/exam_session.c](server/src/exam/exam_session.c) | 351 dòng | Bốc đề (`ORDER BY RANDOM()`), vào/F5 thi & luyện tập, lưu đáp án, gắn cờ & báo chuyển tab |
| [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c) | 376 dòng | Chấm điểm 3 dạng (`grade_attempt_summary_locked`), nộp bài, trả `remainingSeconds` & xem lại (`isFlagged`) |

### Chi tiết các hàm Kiên cần nắm
1. **Trong [server/src/exam/exam_waiting.c](server/src/exam/exam_waiting.c):**
   * `handle_room_join_or_leave()`: sinh viên tham gia phòng chờ (`INSERT OR IGNORE INTO room_members`, chặn nếu phòng `PRIVATE` mà sinh viên chưa được gán, kiểm tra `max_participants`, phát broadcast `PARTICIPANT_JOINED`) hoặc rời phòng (`leave` + phát `STUDENT_LEFT`).
2. **Trong [server/src/exam/exam_session.c](server/src/exam/exam_session.c):**
   * `select_exam_questions_locked()` & `append_filtered_questions_locked()`: gộp chung chọn câu hỏi theo `bank_id` hoặc `topic` với `ORDER BY RANDOM()`.
   * `handle_attempt_start()`: bốc câu hỏi ngẫu nhiên hoặc khôi phục lượt thi `IN_PROGRESS` khi F5/mất mạng (ẩn hoàn toàn `isCorrect` trong lúc đang thi, khôi phục cả đáp án lẫn cờ `isFlagged`).
   * `handle_attempt_submit_answer()`: lưu/đổi đáp án tức thì vào SQLite và phát broadcast `ANSWER_PROGRESS` (cập nhật tiến độ lên màn hình giám sát của GV).
   * `handle_attempt_toggle_flag()`: lưu trạng thái đánh dấu cờ `attempt_answers.is_flagged` bền vững xuống SQLite.
   * `handle_attempt_tab_switch()`: ghi nhật ký `TAB_SWITCH` và phát cảnh báo realtime `TAB_SWITCH` tới màn hình giám sát của giáo viên.
3. **Trong [server/src/exam/exam_grading.c](server/src/exam/exam_grading.c):**
   * `grade_attempt_question_locked()`, `grade_attempt_summary_locked()` & `eq_ci()`: chấm điểm tự động dùng chung cho 3 dạng `SINGLE_CHOICE`, `MULTI` và `FILL` (không còn `<strings.h>`).
   * `build_attempt_result_locked()`: dựng phản hồi `MsgBuf` kết quả chi tiết kèm `isFlagged` trên từng câu trả lời và `remainingSeconds` chuẩn theo giờ server.
   * `handle_attempt_submit_exam()` & `handle_attempt_get_result()`: khóa lượt thi `SUBMITTED`, tính điểm thang 10, phát broadcast `STUDENT_SUBMITTED` và trả chi tiết xem lại từng câu hỏi.
* **Bảng SQLite liên quan:** `exam_rooms`, `room_members`, `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

---

## Bảng tóm tắt "Mỗi người cầm đúng file nào khi vấn đáp?"

| Thành viên | File C chính phải thuộc | Điểm nối hạ tầng cần biết (khi hỏi luồng đi) |
| :--- | :--- | :--- |
| **HƯNG** | [auth_crypto.c](server/src/auth/auth_crypto.c), [auth_account.c](server/src/auth/auth_account.c), [student_admin.c](server/src/auth/student_admin.c), [log_history.c](server/src/audit/log_history.c), [auth.h](server/include/auth.h) | [session.c](server/src/core/session.c) (`session_*`, `resolve_actor_user_locked`, `require_uid`, `require_teacher`, `handle_server_stats`) & [router.c](server/src/core/router.c) (`route_by_opcode`) |
| **AN** | [bank_manager.c](server/src/bank/bank_manager.c), [question_bank.c](server/src/bank/question_bank.c), [room_manager.c](server/src/room/room_manager.c), [room_monitor.c](server/src/room/room_monitor.c) | [main.c](server/src/core/main.c) (timer thread 1s gọi `auto_finish_expired_rooms`) & [session.c](server/src/core/session.c) (`session_queue_broadcast`, `push_broadcast_all`) |
| **KIÊN** | [exam_waiting.c](server/src/exam/exam_waiting.c), [exam_session.c](server/src/exam/exam_session.c), [exam_grading.c](server/src/exam/exam_grading.c) | [room_manager.c](server/src/room/room_manager.c) (`handle_room_list`, `monitorRows`) & [room_monitor.c](server/src/room/room_monitor.c) (`finish_room_by_code_locked`) |
| **Cả 3 người** | **Server:** [main.c](server/src/core/main.c), [protocol.c](server/src/core/protocol.c), [msg_buf.c](server/src/core/msg_buf.c), [db.c](server/src/core/db.c), [session.c](server/src/core/session.c), [router.c](server/src/core/router.c), [schema.sql](server/sql/schema.sql) <br> **Client Native:** [main.c](client/native/src/main.c), [protocol.c](client/native/src/protocol.c), [tcp_session.c](client/native/src/tcp_session.c), [stdio_bridge.c](client/native/src/stdio_bridge.c) | [test_server.c](server/tests/test_server.c), [test_client_backend.c](client/native/tests/test_client_backend.c) |

---

## Phần 4 — Client Native thuần C (`client/native/`, `select()` đơn luồng, chuẩn IT4062, 0% `cJSON`)

Phía Client trên máy trạm kế thừa trọn vẹn style môn **IT4062** (`protocol.h`/`protocol.c`, kiểm tra IP/Port, `send_all`/`recv_all`, `send_buf`/`recv_buf`, **`select()` I/O multiplexing**, 0% `pthread`, 0 thư viện ngoài), gọn trong `client/native/` gồm 4 file `.c` (**442 dòng**):

| File C phía Client Native | Độ dài | Chức năng chính |
| :--- | :---: | :--- |
| [client/native/include/protocol.h](client/native/include/protocol.h), [client/native/src/protocol.c](client/native/src/protocol.c) | 33 + 89 dòng | `tcp_connect_host()` dùng thuần `socket()` + `inet_pton()` + `connect()`, `send_all()`, `recv_all()`, `send_buf()`, `recv_buf()`, `parse_and_validate_port()`, `parse_and_validate_ip()`, `trim_newline()`. |
| [client/native/include/client_agent.h](client/native/include/client_agent.h), [client/native/src/tcp_session.c](client/native/src/tcp_session.c) | 69 + 206 dòng | 1 kết nối `AgentSession` duy nhất (giữ `session_id` để xuất `PUSH <session> ...`), `PendingReq[32]`, bộ đệm động `DynBuf` dùng chung (`dynbuf_append`/`dynbuf_consume`/`dynbuf_free`), đóng gói `@msg=`/`@seq=`, tách khung phi-chặn trong `select()`, timeout 10s và Push `0x80`. |
| [client/native/src/stdio_bridge.c](client/native/src/stdio_bridge.c) | 110 dòng | Vòng lặp `select()` giám sát đồng thời `STDIN_FILENO` và socket TCP; dùng chung `DynBuf` đọc thô `CFG`/`STS`/`RPC ... <byteLen>`, đẩy thẳng qua `agent_send_async()` và xuất `READY`/`RES`/`PUSH` ra `stdout`. |
| [client/native/src/main.c](client/native/src/main.c) | 37 dòng | Kiểm tra tham số IP/Port kiểu IT4062 và chạy `stdio_bridge_run()`. |
| [client/native/tests/test_client_backend.c](client/native/tests/test_client_backend.c) | 144 dòng | Unit test C với `socketpair` + `fork()` mock server (0% `pthread`): framing phân mảnh/dính gói `send_buf`/`recv_buf`, RPC bất đồng bộ qua `agent_send_async()` + `agent_step_select()`, Push `0x80` và `stdio_bridge_process_command`. |

---

## Phần 5 — Kết quả kiểm chứng sau chuẩn hóa

* **Biên dịch & Unit test toàn bộ từ root (`make clean && make all && make test`):** Hoặc chạy riêng từng khối:
  * **Server C (`cd server && make clean && make all && make test`):** Sạch 0 cảnh báo với `-Wall -Wextra -Werror -std=c11` (chỉ link `-lsqlite3 -pthread`), xuất sản phẩm vào `server/build/`; **3/3 test suites PASS** (`test_protocol_framing_and_sticky_stream`, `test_sha256_hashing`, `test_business_modules_and_timer`).
  * **Client Native C (`cd client/native && make clean && make all && make test`):** Sạch 0 cảnh báo với `-Wall -Wextra -Werror -std=c11` (0 cờ thư viện ngoài), xuất sản phẩm vào `client/native/build/`; **2/2 test suites PASS** (`test_tcp_framing_fragmented_and_sticky`, `test_async_select_broadcast_and_stdio`).
* **Kiểm tra ràng buộc thư viện & header:** Đã gỡ bỏ hoàn toàn `<stddef.h>`, `<strings.h>`, `<math.h>`, `strcasecmp()`, thư viện băm crypto ngoài và cờ toán học ở `server/`; gỡ bỏ hoàn toàn `pthread`, `<stddef.h>`, `<fcntl.h>`, `<netdb.h>` và `netinet/tcp.h` ở `client/native/`; `<stdint.h>` chỉ giữ lại ở `server/include/msg_buf.h`, `server/include/protocol.h` và `client/native/include/protocol.h` để cố định kích thước 4 byte (`uint32_t` cho header `htonl`/`ntohl` và `@seq`, `uint16_t` cho cổng `htons`).
* **Kiểm thử E2E thực tế (1 tiến trình `./build/exam_server 8080` chạy từ `server/` + 3 cửa sổ Electron Desktop song song, mỗi cửa sổ gắn 1 `native/build/exam_client` nối TCP tới `127.0.0.1:8080`):** PASS 100% (`ALL E2E ASSERTIONS PASSED!`, 0 lỗi console/Electron/`[CLIENT-C]`/HTTP/CORS) qua đầy đủ 3 phân hệ: đăng ký/đăng nhập/đổi IP TCP/RBAC/hồ sơ, quản lý SV + ngân hàng đề (`SINGLE`/`MULTI`/`FILL`/CSV), phòng `PUBLIC`/`PRIVATE` + gán SV, phòng chờ (`Vào phòng chờ`/`Rời phòng` realtime), Push `EXAM_STARTED`, đồng hồ đồng bộ & `remainingSeconds` từ C, ẩn `isCorrect`, đổi đáp án + gắn cờ + F5 khôi phục từ SQLite, cảnh báo `TAB_SWITCH` realtime, nộp bài & đóng phòng sớm (`FORCE_SUBMIT`), bảng kết quả KPI + xuất CSV UTF-8 BOM, log hệ thống (đủ 3 kết nối TCP), lịch sử biểu đồ Recharts từ KPI Server C & làm bài luyện tập.
