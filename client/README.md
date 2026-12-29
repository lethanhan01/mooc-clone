# mooc-clone Client (Electron + React + C Native TCP)

Ứng dụng Desktop Client hợp nhất giao diện Electron + React + TypeScript + Vite tại gốc `client/` với lớp giao tiếp TCP thuần C11 (`client/native/`, gồm 2 file `.c` dùng `select()` đơn luồng, `getaddrinfo()` và `-ljansson`).

## Cấu trúc thư mục

```text
client/
|-- package.json            # Script dev, desktop, desktop:open, type-check, build
|-- electron/
|   |-- main.cjs            # Tiến trình Electron chính (spawn ../native/build/exam_client, lưu cấu hình & log SV)
|   `-- preload.cjs         # Bridge IPC bảo mật window.gatewayApi (contextIsolation: true)
|-- src/                    # Giao diện React + TypeScript
|-- templates/              # 3 tệp Excel mẫu (.xlsx) dùng cho import sinh viên, phân công và câu hỏi
|-- data/                   # [ignored] active_exam_session.json, server_config.json, logs/student/student.log
|-- dist/                   # [ignored] Sản phẩm build Vite (dist/index.html)
`-- native/                 # Lớp Client Native thuần C (2 file .c + 1 .h)
    |-- Makefile            # Biên dịch -> client/native/build/
    |-- include/            # client.h
    |-- src/                # protocol.c (TCP getaddrinfo + framing 4B BE), main.c (select + reconnect 2s + JSON)
    |-- tests/              # test_client_backend.c (4 suites)
    `-- build/              # [ignored] exam_client, client_unit_tests
```

## Quy trình build và chạy

### 1. Biên dịch lớp C Native (Linux / WSL)

Cài phụ thuộc (chỉ cần lần đầu): `sudo apt-get install -y build-essential libjansson-dev`

```bash
cd client/native && make all && make test
```

Hoặc từ thư mục gốc repository ([Makefile](../Makefile)):

```bash
make client-native && make test-client
```

Bộ kiểm thử [test_client_backend.c](native/tests/test_client_backend.c) gồm **4 suites**:
1. `test_tcp_framing_fragmented_and_sticky`: kiểm tra đóng khung `[4 byte Big-Endian][payload]` khi dính gói và cắt mảnh.
2. `test_rpc_and_push_flow`: kiểm tra vòng đời `RPC` -> `RES` (thành công/lỗi) và broadcast `PUSH` qua `socketpair` + `fork`.
3. `test_tcp_connect_ipv4_and_hostname`: kiểm tra `tcp_connect()` qua `getaddrinfo()` với IPv4 và `localhost`.
4. `test_resolve_server_endpoint`: kiểm tra thứ tự ưu tiên cấu hình `CLI > env > mặc định` và validate host/port.

### 2. Chạy ứng dụng Desktop UI

```bash
cd client
npm install                 # Chỉ cần chạy lần đầu hoặc khi đổi dependency
npm run type-check          # Kiểm tra TypeScript (tsc --noEmit)
npm run build               # Build giao diện ra client/dist/
npm run desktop             # Build dist/ và mở cửa sổ Electron
npm run desktop:open        # Mở thêm cửa sổ Electron dùng bản dist/ đã build (tự tách userData từ cửa sổ thứ 2)
npm run dev                 # Chạy Vite dev server (chỉ để phát triển UI, không qua IPC -> exam_client)
npx vitest run              # Chạy toàn bộ unit test React / utils
```

## Cấu hình máy chủ & Lưu trữ cục bộ

- **Thứ tự ưu tiên địa chỉ Server C**: cờ dòng lệnh (`--server-host=`, `--server-port=`) > biến môi trường (`EXAM_SERVER_HOST`, `EXAM_SERVER_PORT`) > tệp `client/data/server_config.json` (tự lưu sau mỗi lần kết nối thành công) > mặc định `127.0.0.1:8080`.
- **Tệp phiên làm bài**: `client/data/active_exam_session.json` lưu đề thi, đáp án tạm và cờ xem lại để khôi phục khi reload.
- **Nhật ký sinh viên cục bộ**: chỉ ghi cho vai trò `'student'` vào **1 tệp duy nhất** `client/data/logs/student/student.log` (IPC `role-log:append` / `role-log:read` trong [electron/main.cjs](electron/main.cjs)); phía UI lọc theo bộ 3 `(username + roomId + attemptId)` và cho phép tải `.txt`.
- **Nhật ký phía giáo viên**: **không lưu cục bộ** trên máy giáo viên; tab **Log** trong màn hình giám sát (`/teacher/rooms/:roomId/monitor?tab=logs`) tải trực tiếp từ `server/logs/server.log` qua TCP, lọc theo `roomId=<id>` và xuất `.txt`.
- **Biểu đồ phổ điểm giáo viên**: tab **Thí sinh & Điểm** trong màn hình giám sát (`/teacher/rooms/:roomId/monitor`) vẽ biểu đồ cột liền nhau (`Recharts BarChart`, `src/pages/teacher/ScoreDistributionChart.tsx`) theo số câu đúng (`0..maxQ`), tự chia đều tối đa **15 cột** và đồng bộ màu sáng/tối theo `tokens.css`.
- **Các trang mở rộng & quy tắc UI mới**:
  - **Bảng vinh danh Top 5** (`/student/honor-roll`, `src/pages/HonorRollPage.tsx`): chỉ sinh viên; mặc định lọc học kỳ hiện tại kèm **tag lọc từng học kỳ** hoặc **Tất cả học kỳ** (empty state: *"Chưa có dữ liệu điểm thi phù hợp."*).
  - **Bảng điểm tổng hợp** (`/student/scores`, `src/pages/ScoreSummaryPage.tsx`): chỉ sinh viên; mặc định lọc học kỳ hiện tại kèm **tag lọc từng học kỳ** hoặc **Tất cả học kỳ**.
  - **Báo cáo sự cố** (`/student/reports`, `/teacher/reports`, `src/pages/ReportsPage.tsx`): sinh viên chỉ gửi biểu mẫu `SYSTEM` (hoặc dùng nút tắt `EXAM`/`QUESTION` từ trang Kết quả/Xem lại bài, không xem danh sách báo cáo); giáo viên xem/lọc theo 3 trạng thái `OPEN`/`RESOLVED`/`REJECTED` và phân loại, cập nhật `teacherNote` (bắt buộc khi `REJECTED`; `PASSWORD_RESET` bị ẩn).
  - **Quên mật khẩu & Reset MK**: liên kết **Quên mật khẩu?** tại `/login` (căn cân đối 2 dòng, kiểm tra khớp tài khoản `STUDENT` trước khi ghi vào `student_reports`); tại `/teacher/students/import` có ô **tra cứu tài khoản** (`Tra theo tên, tài khoản, email...`), nút lọc **`Chờ reset MK (N)`** (không kẹt `(0/N)` sau khi reset SV cuối cùng), nhãn **Chờ reset MK** và nút **Reset MK** (`password123`, SV tự đổi lại trong `/profile`); đã bỏ hiển thị plaintext `mk tạm` trên dòng danh sách.
  - **Phòng luyện tập (`PRACTICE`)**: `/teacher/rooms` có tab lọc riêng **`Luyện tập`** (các tab trạng thái chỉ lọc `EXAM`); ẩn badge **Đang thi** trên UI phòng/dashboard/phòng chờ; giáo viên không giám sát, không xem điểm và không xem chi tiết bài làm của phòng `PRACTICE`.
  - **Hồ sơ cá nhân (`/profile`)**: Họ tên, Tên đăng nhập và Email cố định chỉ đọc (bỏ thanh banner tóm tắt và bỏ hậu tố `(Cố định)` trong `value`); chỉ sinh viên hiển thị form đổi mật khẩu.
  - **Lịch sử làm bài (`/student/history`)**: hiển thị đầy đủ cột **Môn học** (`subject`, `subjectCode`).
  - **Chuẩn hóa lỗi IPC & nhãn**: `electron/preload.cjs` và `src/api.ts` tự cắt tiền tố `Error invoking remote method '...': Error: `; toàn bộ UI, test và 2 file `.xlsx` mẫu dùng **`Tên đăng nhập`** (bỏ nhãn `MSSV` / `Mã sinh viên`).

## Lưu ý tích hợp

- [electron/main.cjs](electron/main.cjs) tự nạp giao diện từ `dist/index.html` và khởi chạy binary `native/build/exam_client` (tự chuyển đường dẫn sang WSL `/mnt/...` khi chạy trên Windows).
- Luôn chạy `make client-native` (hoặc `make` ở gốc repo) và `npm run build` sau khi kéo mã nguồn mới để tránh chạy binary hoặc bản build giao diện cũ.
- Nếu lúc khởi động không kết nối được tới Server C, cửa sổ ứng dụng vẫn mở và hiển thị form nhập `IP/Hostname` + `Cổng` (`ServerConnectForm`). Nếu mất mạng giữa lúc đang làm bài thi, `exam_client` tự thử reconnect mỗi 2 giây và giao diện giữ banner cảnh báo màu vàng.
