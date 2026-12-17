# Tổng hợp toàn bộ file thuần C (Server & Client) để học & bảo vệ

Tài liệu này tổng hợp **toàn bộ mã nguồn viết bằng ngôn ngữ C** của dự án ở cả hai đầu kết nối TCP (**100% không dùng HTTP, 100% không dùng `cJSON` — truyền trực tiếp `char buf[]` thuần theo chuẩn IT4062**):
* **`server/` (17 file `.c`):** Server xử lý nghiệp vụ, phân quyền, timer, chấm điểm, log và SQLite3 — chia gọn theo 3 thành viên.
* **`client/backend/` (4 file `.c`):** Client Backend đặt tại `client/backend/` (tách rõ với giao diện React + Electron tại `client/frontend/`), dùng **`select()` đơn luồng (0% `pthread`)** kế thừa phong cách IT4062 (`protocol.h` / `protocol.c`, `send_all()`, `recv_all()`, `send_buf()`, `recv_buf()`, `parse_and_validate_ip()`, `parse_and_validate_port()`, `trim_newline()`), vẫn giữ đầy đủ `AgentSession` / `PendingReq` / `@msg` / `@seq` và chuyển tiếp `char buf[]` trực tiếp qua `stdin`/`stdout` với Electron Desktop (`encodeMsgBuf` / `decodeMsgBuf`).

---

## Tổng quan bản đồ toàn bộ file C trong dự án

```text
mooc-clone/
|-- server/                          # === ĐẦU SERVER THUẦN C (17 file .c) ===
|   |-- Makefile                     # (52 dòng)  Biên dịch GCC (-std=c11 -Wall -Wextra -Werror) & chạy test
|   |-- include/                     # Các file header (.h)
|   |   |-- protocol.h               # (47 dòng)  Đóng khung TCP 4-byte + send_all/recv_all/send_buf/recv_buf
|   |   |-- msg_buf.h                # (67 dòng)  Cấu trúc & API parser/builder buffer text MsgBuf (key=type:val)
|   |   |-- server.h                 # (50 dòng)  Struct ClientSession, AuthSession, mutex toàn cục
|   |   |-- db.h                     # (25 dòng)  Kết nối SQLite3 (g_db) & helper thời gian UTC
|   |   |-- auth.h                   # (25 dòng)  Hàm băm SHA-256 + salt (OpenSSL), kiểm tra & build user MsgBuf [HƯNG]
|   |   |-- handlers.h               # (57 dòng)  Khai báo các hàm xử lý nghiệp vụ 3 phân hệ
|   |-- sql/
|   |   |-- schema.sql               # (405 dòng) 11 bảng SQLite3 + dữ liệu mẫu khởi tạo
|   |-- src/
|   |   |-- main.c                   # [CHUNG] (175 dòng) Mở socket TCP, pthread per-client & timer 1s
|   |   |-- protocol.c               # [CHUNG] (94 dòng)  Gửi/nhận đủ byte chống dính/cắt gói TCP + parser IT4062
|   |   |-- msg_buf.c                # [CHUNG] (396 dòng) Đọc/ghi khung văn bản key=type:val\n & mảng phân cấp (0% cJSON)
|   |   |-- db.c                     # [CHUNG] (104 dòng) Mở SQLite WAL + schema.sql + nâng cấp cột an toàn
|   |   |-- session.c                # [CHUNG] (164 dòng) Token session, push broadcast & thống kê socket (PING stats)
|   |   |-- router.c                 # [CHUNG] (189 dòng) Ánh xạ opcode, điều phối lệnh thẳng vào 3 phân hệ
|   |   |-- auth_crypto.c            # [HƯNG]  (73 dòng)  Băm mật khẩu SHA-256 + salt ngẫu nhiên bằng OpenSSL
|   |   |-- auth_account.c           # [HƯNG]  (346 dòng) Đăng ký, đăng nhập, hồ sơ, đổi mật khẩu, đăng xuất thu hồi token
|   |   |-- student_admin.c          # [HƯNG]  (251 dòng) Quản lý, import CSV sinh viên & phân sinh viên vào phòng
|   |   |-- log_history.c            # [HƯNG]  (272 dòng) Ghi log SQLite + server.log, xem log hệ thống/phòng & lịch sử điểm
|   |   |-- bank_manager.c           # [AN]    (376 dòng) Môn học, kỳ học, CRUD & nhân bản ngân hàng câu hỏi
|   |   |-- question_bank.c          # [AN]    (390 dòng) CRUD câu hỏi (1/nhiều đáp án, điền từ), lọc & import CSV câu hỏi
|   |   |-- room_manager.c           # [AN]    (558 dòng) Dashboard GV, CRUD phòng (PUBLIC/PRIVATE), giờ mở/đóng & monitorRows
|   |   |-- room_monitor.c           # [AN]    (314 dòng) Mở/đóng phòng, tự thu bài hết giờ & xuất bảng kết quả phòng
|   |   |-- exam_waiting.c           # [KIÊN]  (156 dòng) Vào/rời phòng chờ SV, chặn phòng PRIVATE chưa gán & đẩy broadcast
|   |   |-- exam_session.c           # [KIÊN]  (559 dòng) Bốc đề ngẫu nhiên, vào/F5 bài thi, lưu đáp án, gắn cờ & báo chuyển tab
|   |   |-- exam_grading.c           # [KIÊN]  (430 dòng) Nộp bài, chấm điểm tự động 3 dạng câu hỏi, xem lại bài (có isFlagged)
|   |-- tests/
|       |-- test_server.c            # (497 dòng) Bộ unit test C phía Server
|
|-- client/backend/                  # === ĐẦU CLIENT THUẦN C (4 file .c, select() 0% pthread, 0% cJSON) ===
    |-- Makefile                     # (28 dòng)  Biên dịch GCC (-std=c11 -Wall -Wextra -Werror) & chạy test
    |-- include/
    |   |-- protocol.h               # (33 dòng)  send_all/recv_all/send_buf/recv_buf, IP/Port validator, trim_newline
    |   |-- client_agent.h           # (95 dòng)  Struct AgentSession, PendingReq & vòng lặp select() ghép kênh
    |-- src/
    |   |-- main.c                   # [CHUNG] (45 dòng)  Kiểm tra IP/Port IT4062 và chạy stdio_bridge_run()
    |   |-- protocol.c               # [CHUNG] (162 dòng) getaddrinfo + connect timeout 3s + send_all/recv_all + IT4062 helpers
    |   |-- tcp_session.c            # [CHUNG] (446 dòng) Tách khung rx_buf không khóa, khớp @msg/@seq & xử lý timeout trong select()
    |   |-- stdio_bridge.c           # [CHUNG] (228 dòng) Vòng lặp select() trên STDIN_FILENO + socket, đọc CFG/STS/RPC & xuất RES/PUSH
    |-- tests/
        |-- test_client_backend.c    # (154 dòng) Unit test C (framing, fork mock server + select() RPC/Push 0x80, stdio)
```

---

## Phần 0 — Khung lõi dùng chung (6 file `.c` hạ tầng, 1.122 dòng)

Mỗi thành viên chỉ cần nắm luồng đi của 6 file hạ tầng sau để trả lời câu hỏi *"Gói tin TCP từ Client đi qua Socket và CSDL ở Server như thế nào?"*:

1. [server/src/main.c](server/src/main.c) *(175 dòng)*
   * Mở TCP Socket bằng `socket()`, `bind()`, `listen()` (kiểm tra port qua `parse_and_validate_port()`).
   * Vòng lặp `accept()` tạo 1 thread riêng (`pthread_create`) chạy `server_handle_client()` cho mỗi kết nối.
   * Tạo thêm 1 background timer thread chạy chu kỳ `1 giây/lần` gọi `auto_finish_expired_rooms()` để tự động đóng và thu bài phòng thi hết giờ.
2. [server/src/protocol.c](server/src/protocol.c) *(94 dòng)* & [server/include/protocol.h](server/include/protocol.h) *(47 dòng)*
   * Quy tắc khung gói tin: `[4 byte độ dài Big-Endian][chuỗi char buf[] UTF-8]`.
   * Hàm `send_all()` (`MSG_NOSIGNAL`), `recv_all()`, `parse_and_validate_port()` và `trim_newline()` kế thừa chuẩn môn **IT4062**.
   * Hàm `send_buf()` khóa `send_lock` trước khi ghi để các thread không ghi đè lên cùng 1 socket.
3. [server/src/msg_buf.c](server/src/msg_buf.c) *(396 dòng)* & [server/include/msg_buf.h](server/include/msg_buf.h) *(67 dòng)*
   * Định dạng gói văn bản siêu gọn tự viết bằng C thuần (không thư viện ngoài): tiêu đề `@msg=<opcode>\n@seq=<seqId>\n`, theo sau bởi từng dòng `key=<type>:<giá trị>\n` (trong đó `type` là `s` chuỗi đã escape `\n`/`\r`/`\\`, `i` số nguyên, `f` số thực, `b` boolean, `z` null, `#` độ dài mảng).
   * Các hàm đọc/ghi đồng nhất: `msg_parse()`, `msg_serialize()`, `msg_str()`, `msg_int()`, `msg_long()`, `msg_double()`, `msg_bool()`, `msg_arr_len()`, `msg_add_*()`.
4. [server/src/db.c](server/src/db.c) *(104 dòng)*, [server/include/db.h](server/include/db.h) *(25 dòng)* & [server/sql/schema.sql](server/sql/schema.sql) *(405 dòng)*
   * `db_init()`: mở `SQLite3`, bật `PRAGMA journal_mode=WAL;`, `PRAGMA foreign_keys=ON;`, đặt `sqlite3_busy_timeout(g_db, 5000);`, nạp `schema.sql` và tự động nâng cấp cột mới (như `attempt_answers.is_flagged`) an toàn khi khởi động lại DB cũ.
   * `stmt_str()`, `now_iso_utc()`, `format_iso_utc()`, `db_close()`: helper đọc chuỗi SQLite và xử lý thời gian chuẩn UTC.
5. [server/src/session.c](server/src/session.c) *(164 dòng)* & [server/include/server.h](server/include/server.h) *(50 dòng)*
   * `session_save()`, `session_lookup()`, `session_remove()`, `resolve_actor_user_locked()`: quản lý `session_token` trong bộ nhớ và xác thực danh tính/vai trò người dùng (`TEACHER` / `STUDENT`).
   * `push_broadcast_all()`: phát sự kiện Push Broadcast realtime (`ROOM_CREATED`, `PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`, `EXAM_STARTED`, `EXAM_ENDED`, `FORCE_SUBMIT`).
   * `handle_server_stats()`: xử lý lệnh thống kê nhanh (`PING` + `action="stats"`), trả về số socket TCP đang mở (`onlineSockets`), số phiên đăng nhập (`activeSessions`) và tổng bản ghi log (`totalAuditLogs`).
6. [server/src/router.c](server/src/router.c) *(189 dòng)* & [server/include/handlers.h](server/include/handlers.h) *(57 dòng)*
   * `server_handle_client()`: vòng lặp đọc liên tục từ socket của 1 client qua `recv_buf()`, parse bằng `msg_parse()` và gọi `route_by_opcode()`.
   * Thuần điều phối: nhận opcode/action và gọi thẳng vào các hàm `handle_*` của Hưng, An hoặc Kiên.

---

## Phần 1 — NGƯỜI 1: HƯNG (4 file `.c` + 1 header `.h`, 967 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/include/auth.h](server/include/auth.h) | 25 dòng | Khai báo hàm OpenSSL SHA-256, `user_exists_locked()`, `build_user_profile_msg()` |
| [server/src/auth_crypto.c](server/src/auth_crypto.c) | 73 dòng | Sinh salt & session token bằng OpenSSL `RAND_bytes`, băm/kiểm tra `SHA-256` |
| [server/src/auth_account.c](server/src/auth_account.c) | 346 dòng | Đăng ký, Đăng nhập, Đăng xuất thu hồi token (`LOGOUT`), Hồ sơ & Đổi mật khẩu |
| [server/src/student_admin.c](server/src/student_admin.c) | 251 dòng | Quản lý sinh viên, import CSV hàng loạt & phân danh sách sinh viên vào phòng |
| [server/src/log_history.c](server/src/log_history.c) | 272 dòng | Ghi log song song SQLite + file `logs/server.log`, xem log hệ thống/phòng & lịch sử thi |

### Chi tiết các hàm Hưng cần nắm
1. **Trong [server/src/auth_crypto.c](server/src/auth_crypto.c):**
   * `auth_random_hex()` (OpenSSL `RAND_bytes`), `auth_hash_password()` (băm `SHA-256(salt + password)` qua OpenSSL EVP), `auth_verify_password()`, `build_user_profile_msg()`.
2. **Trong [server/src/auth_account.c](server/src/auth_account.c):**
   * `handle_auth_register()`: kiểm tra trùng username/email qua `user_exists_locked()`, băm mật khẩu + lưu bảng `users` + ghi log `REGISTER`.
   * `handle_auth_login()`: hỗ trợ đăng nhập, `action="me"`, `action="update-profile"`, `action="change-password"`, và `action="logout"` (gọi `session_remove()` thu hồi token + ghi log `LOGOUT`).
3. **Trong [server/src/student_admin.c](server/src/student_admin.c):**
   * `handle_student_admin()`: xử lý `list`, `import` (hàng loạt qua CSV), `delete`, và `assign`/`assign-room`/`import-assign`/`import-room-csv` phân sinh viên trực tiếp vào bảng `room_members`.
4. **Trong [server/src/log_history.c](server/src/log_history.c):**
   * `log_activity_locked()`, `log_activity()`: ghi song song vào bảng `audit_logs` và file văn bản `logs/server.log`.
   * `handle_get_audit_logs()`: lấy nhật ký toàn hệ thống hoặc lọc riêng theo phòng thi.
   * `handle_get_my_attempts()`: thống kê lịch sử các bài thi/luyện tập của sinh viên và breakdown theo từng chủ đề.
* **Bảng SQLite liên quan:** `users`, `room_members`, `audit_logs`, `exam_attempts`.

---

## Phần 2 — NGƯỜI 2: AN (4 file `.c`, 1.638 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/bank_manager.c](server/src/bank_manager.c) | 376 dòng | Danh mục kỳ/môn, tạo/sửa/xóa và nhân bản ngân hàng đề (`clone-bank`) |
| [server/src/question_bank.c](server/src/question_bank.c) | 390 dòng | CRUD câu hỏi (1/nhiều đáp án, điền từ), lọc độ khó/chủ đề & import CSV |
| [server/src/room_manager.c](server/src/room_manager.c) | 558 dòng | Tạo 1/nhiều phòng, quyền `PUBLIC`/`PRIVATE`, `openAt`/`closeAt` & `monitorRows` |
| [server/src/room_monitor.c](server/src/room_monitor.c) | 314 dòng | Mở phòng, đóng phòng, timer tự động thu bài hết giờ & bảng kết quả phòng thi |

### Chi tiết các hàm An cần nắm
1. **Trong [server/src/bank_manager.c](server/src/bank_manager.c):**
   * `handle_bank_list()`: lấy danh sách kỳ học, môn học, bộ đề và chi tiết bộ đề (kèm danh sách câu hỏi qua `list_bank_questions_locked()`).
   * `handle_bank_mutate()`: xử lý tạo, cập nhật, xóa, nhân bản (`clone`/`clone-bank`) bộ đề và cập nhật tên môn học.
2. **Trong [server/src/question_bank.c](server/src/question_bank.c):**
   * `handle_question_query()`, `handle_question_create()`, `handle_question_delete()`, `handle_question_import()`: lưu và lọc câu hỏi 1 đáp án (`SINGLE`), nhiều đáp án (`MULTI`), điền từ (`FILL`), gắn độ khó & chủ đề, nhập hàng loạt CSV.
3. **Trong [server/src/room_manager.c](server/src/room_manager.c):**
   * `lazy_evaluate_room_locked()` & `build_room_summary_by_id_locked()`: tổng hợp thông tin phòng (gồm `openAt`, `closeAt`, `visibility`).
   * `handle_room_list()`: trả danh sách phòng (lọc ẩn phòng `PRIVATE` nếu người gọi là sinh viên chưa được gán vào `room_members`) và chi tiết phòng gồm `monitorRows` (trạng thái bài làm, tiến độ câu, điểm và số lần `tabSwitchCount`).
   * `handle_room_create_or_update()`: tạo 1 hoặc batch nhiều phòng, sửa cấu hình, xóa phòng.
4. **Trong [server/src/room_monitor.c](server/src/room_monitor.c):**
   * `handle_room_start()`: giáo viên mở phòng (`RUNNING`), lưu `ends_epoch` và phát broadcast `EXAM_STARTED`.
   * `handle_room_finish()`, `finish_room_by_code_locked()`, `auto_finish_expired_rooms()`: đóng phòng sớm hoặc đóng tự động từ timer 1 giây, tự động chốt/chấm điểm mọi bài đang làm dở và phát `EXAM_ENDED` + `FORCE_SUBMIT`.
   * `handle_room_results()`: tổng hợp bảng điểm thí sinh trong phòng.
* **Bảng SQLite liên quan:** `semesters`, `subjects`, `question_banks`, `questions`, `question_options`, `exam_rooms`, `room_members`.

---

## Phần 3 — NGƯỜI 3: KIÊN (3 file `.c`, 1.145 dòng)

| File cần học | Độ dài | Nội dung cốt lõi cần nắm |
| :--- | :---: | :--- |
| [server/src/exam_waiting.c](server/src/exam_waiting.c) | 156 dòng | Vào/rời phòng chờ SV, kiểm tra phòng `PRIVATE` & phát broadcast `PARTICIPANT_JOINED`/`STUDENT_LEFT` |
| [server/src/exam_session.c](server/src/exam_session.c) | 559 dòng | Bốc đề (`ORDER BY RANDOM()`), vào/F5 thi & luyện tập, lưu đáp án, gắn cờ & báo chuyển tab |
| [server/src/exam_grading.c](server/src/exam_grading.c) | 430 dòng | Chấm điểm 3 dạng câu hỏi, nộp bài (`STUDENT_SUBMITTED`) & trả kết quả/xem lại (`isFlagged`) |

### Chi tiết các hàm Kiên cần nắm
1. **Trong [server/src/exam_waiting.c](server/src/exam_waiting.c):**
   * `handle_room_join_or_leave()`: sinh viên tham gia phòng chờ (`INSERT OR IGNORE INTO room_members`, chặn nếu phòng `PRIVATE` mà sinh viên chưa được gán, kiểm tra `max_participants`, phát broadcast `PARTICIPANT_JOINED`) hoặc rời phòng (`leave` + phát `STUDENT_LEFT`).
2. **Trong [server/src/exam_session.c](server/src/exam_session.c):**
   * `handle_attempt_start()`: bốc câu hỏi ngẫu nhiên (`ORDER BY RANDOM()`) hoặc khôi phục lượt thi `IN_PROGRESS` khi F5/mất mạng (ẩn hoàn toàn `isCorrect` trong lúc đang thi, khôi phục cả đáp án lẫn cờ `isFlagged`).
   * `handle_attempt_submit_answer()`: lưu/đổi đáp án tức thì vào SQLite và phát broadcast `ANSWER_PROGRESS` (cập nhật tiến độ lên màn hình giám sát của GV).
   * `handle_attempt_toggle_flag()`: lưu trạng thái đánh dấu cờ `attempt_answers.is_flagged` bền vững xuống SQLite.
   * `handle_attempt_tab_switch()`: ghi nhật ký `TAB_SWITCH` và phát cảnh báo realtime `TAB_SWITCH` tới màn hình giám sát của giáo viên.
3. **Trong [server/src/exam_grading.c](server/src/exam_grading.c):**
   * `grade_attempt_question_locked()`: chấm điểm tự động cho 3 dạng `SINGLE`, `MULTI` và `FILL`.
   * `build_attempt_result_locked()`: dựng phản hồi `MsgBuf` kết quả chi tiết kèm `isFlagged` trên từng câu trả lời.
   * `handle_attempt_submit_exam()` & `handle_attempt_get_result()`: khóa lượt thi `SUBMITTED`, tính điểm thang 10, phát broadcast `STUDENT_SUBMITTED` và trả chi tiết xem lại từng câu hỏi.
* **Bảng SQLite liên quan:** `exam_rooms`, `room_members`, `exam_attempts`, `attempt_answers`, `questions`, `question_options`.

---

## Bảng tóm tắt "Mỗi người cầm đúng file nào khi vấn đáp?"

| Thành viên | File C chính phải thuộc | Điểm nối hạ tầng cần biết (khi hỏi luồng đi) |
| :--- | :--- | :--- |
| **HƯNG** | [auth_crypto.c](server/src/auth_crypto.c), [auth_account.c](server/src/auth_account.c), [student_admin.c](server/src/student_admin.c), [log_history.c](server/src/log_history.c), [auth.h](server/include/auth.h) | [session.c](server/src/session.c) (`session_*`, `resolve_actor_user_locked`, `handle_server_stats`) & [router.c](server/src/router.c) |
| **AN** | [bank_manager.c](server/src/bank_manager.c), [question_bank.c](server/src/question_bank.c), [room_manager.c](server/src/room_manager.c), [room_monitor.c](server/src/room_monitor.c) | [main.c](server/src/main.c) (timer thread 1s gọi `auto_finish_expired_rooms`) & [session.c](server/src/session.c) (`push_broadcast_all`) |
| **KIÊN** | [exam_waiting.c](server/src/exam_waiting.c), [exam_session.c](server/src/exam_session.c), [exam_grading.c](server/src/exam_grading.c) | [room_manager.c](server/src/room_manager.c) (`handle_room_list`, `monitorRows`) & [room_monitor.c](server/src/room_monitor.c) (`finish_room_by_code_locked`) |
| **Cả 3 người** | **Server:** [main.c](server/src/main.c), [protocol.c](server/src/protocol.c), [msg_buf.c](server/src/msg_buf.c), [db.c](server/src/db.c), [session.c](server/src/session.c), [router.c](server/src/router.c), [schema.sql](server/sql/schema.sql) <br> **Client:** [main.c](client/backend/src/main.c), [protocol.c](client/backend/src/protocol.c), [tcp_session.c](client/backend/src/tcp_session.c), [stdio_bridge.c](client/backend/src/stdio_bridge.c) | [test_server.c](server/tests/test_server.c), [test_client_backend.c](client/backend/tests/test_client_backend.c) |

---

## Phần 4 — Client Backend thuần C (`client/backend/`, `select()` đơn luồng, chuẩn IT4062, 0% `cJSON`)

Để phía Client trên máy trạm kế thừa trọn vẹn style môn **IT4062** (`protocol.h`/`protocol.c`, kiểm tra IP/Port, `send_all`/`recv_all`, `send_buf`/`recv_buf`, **`select()` I/O multiplexing**) mà không cần `pthread` phía Client, toàn bộ mã nguồn C phía Client được đặt gọn trong `client/backend/` gồm 4 file `.c` (881 dòng):

| File C phía Client | Độ dài | Chức năng chính |
| :--- | :---: | :--- |
| [client/backend/include/protocol.h](client/backend/include/protocol.h), [client/backend/src/protocol.c](client/backend/src/protocol.c) | 33 + 162 dòng | `tcp_connect_host()`, `send_all()`, `recv_all()`, `send_buf()`, `recv_buf()`, `parse_and_validate_port()`, `parse_and_validate_ip()`, `trim_newline()` theo chuẩn IT4062. |
| [client/backend/include/client_agent.h](client/backend/include/client_agent.h), [client/backend/src/tcp_session.c](client/backend/src/tcp_session.c) | 95 + 446 dòng | Quản lý `AgentSession` (`MAX_LOCAL_SESSIONS`), bảng `PendingReq` (`MAX_PENDING_REQS`), đóng gói `@msg=`/`@seq=`, gom/tách khung qua bộ đệm `rx_buf` phi-chặn trong `select()`, kiểm tra quá hạn và đẩy Push `0x80`. |
| [client/backend/src/stdio_bridge.c](client/backend/src/stdio_bridge.c) | 228 dòng | Vòng lặp `select()` giám sát đồng thời `STDIN_FILENO` và các socket đang mở; nhận khung `CFG`/`STS`/`RPC ... <byteLen>` từ Electron qua `read()` thô và trả `RES`/`PUSH` ra `stdout`. |
| [client/backend/src/main.c](client/backend/src/main.c) | 45 dòng | Kiểm tra tham số IP/Port kiểu IT4062 và chạy `stdio_bridge_run()`. |
| [client/backend/tests/test_client_backend.c](client/backend/tests/test_client_backend.c) | 154 dòng | Unit test C với `socketpair` + `fork()` mock server (0% `pthread`): framing phân mảnh/dính gói `send_buf`/`recv_buf`, RPC khớp `@msg`/`@seq`, callback Push `0x80` qua `agent_step_select()` và `stdio_bridge_process_command`. |
