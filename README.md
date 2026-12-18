# mooc-clone — Hệ thống Thi Trắc Nghiệm Trực Tuyến

Ứng dụng thi trắc nghiệm trực tuyến đa người dùng (đồ án học phần **IT4062 — Lập trình mạng**) xây dựng theo kiến trúc **Client Desktop (Electron + React + Client Native thuần C)** kết nối trực tiếp tới **Server thuần C11 + SQLite3 WAL** qua **TCP Socket** (không HTTP, không JSON trong mã nguồn C).

## Mục lục

- [Giới thiệu](#giới-thiệu)
- [Tính năng chính](#tính-năng-chính)
- [Kiến trúc hệ thống](#kiến-trúc-hệ-thống)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cài đặt và khởi chạy](#cài-đặt-và-khởi-chạy)
  - [Chạy trên Windows](#chạy-trên-windows)
  - [Chạy trên Linux](#chạy-trên-linux)
  - [Kết nối nhiều máy qua mạng LAN](#kết-nối-nhiều-máy-qua-mạng-lan)
  - [Chế độ phát triển giao diện](#chế-độ-phát-triển-giao-diện)
- [Tài khoản demo](#tài-khoản-demo)
- [Tài liệu liên quan](#tài-liệu-liên-quan)

## Giới thiệu

`mooc-clone` mô phỏng cổng thi trắc nghiệm trực tuyến với hai vai trò **Giáo viên** (`TEACHER`) và **Sinh viên** (`STUDENT`). Toàn bộ dữ liệu trao đổi giữa máy khách và máy chủ đi qua giao thức TCP tự thiết kế:

- **Đóng khung gói tin (Framing):** 4 byte độ dài Big-Endian (`uint32_t`) đi kèm payload văn bản UTF-8 `MsgBuf` (`@msg`, `@seq`, `key=type:val`) chống dính/cắt gói TCP.
- **Đầu Server (`server/`):** Thuần C11 đa luồng (`pthread` theo từng client + thread nền 1 giây tự động thu bài khi hết giờ), lưu trữ bằng SQLite3 chế độ WAL, băm mật khẩu SHA-256 kèm salt từ `/dev/urandom`, chỉ liên kết `-lsqlite3 -pthread`.
- **Đầu Client (`client/`):** Giao diện Desktop Electron + React 19 + TypeScript + Vite giao tiếp qua IPC và `stdin`/`stdout` với tiến trình `client/native/` thuần C11 (dùng `select()` đơn luồng, không `pthread`, không phụ thuộc thư viện ngoài).

## Tính năng chính

### Xác thực và tài khoản

- Đăng ký, đăng nhập (theo tên đăng nhập hoặc email), đăng xuất thu hồi phiên token và phân quyền truy cập theo vai trò (`TEACHER` / `STUDENT`).
- Quản lý hồ sơ cá nhân (chỉnh sửa họ tên, email) và đổi mật khẩu cho sinh viên.
- Nhập danh sách sinh viên thủ công hoặc hàng loạt từ CSV (`username,fullName,email`).

### Phân hệ Giáo viên

- Tổng quan theo học kỳ, môn học, ngân hàng đề và phòng thi.
- Quản lý ngân hàng câu hỏi: tạo, sửa, nhân bản, xóa bộ đề; quản lý câu hỏi một đáp án, nhiều đáp án và điền từ; phân loại theo độ khó (`EASY`, `MEDIUM`, `HARD`), chủ đề và nhập hàng loạt bằng CSV.
- Quản lý phòng thi: tạo một hoặc nhiều phòng, thiết lập chế độ `PUBLIC` / `PRIVATE`, thời lượng, khung giờ mở/đóng, gán câu hỏi và phân danh sách sinh viên vào phòng.
- Giám sát phòng thi thời gian thực qua TCP Push (`PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`, `TAB_SWITCH`), đồng hồ đếm ngược đồng bộ theo máy chủ và kết thúc phòng sớm.
- Xem tổng hợp kết quả, thống kê KPI phòng thi, xuất bảng điểm CSV (UTF-8 BOM), theo dõi nhật ký hoạt động (toàn hệ thống và theo phòng) cùng thống kê kết nối socket trực tiếp.

### Phân hệ Sinh viên

- Xem danh sách phòng thi được phân công, vào/rời phòng chờ và tự động nhận tín hiệu mở phòng (`EXAM_STARTED`).
- Làm bài thi trực tuyến với đồng hồ đồng bộ máy chủ, bảng điều hướng câu hỏi, đổi đáp án, gắn cờ câu hỏi (`is_flagged`), tự lưu đáp án về SQLite, cảnh báo chuyển tab (`TAB_SWITCH`) và tự động thu bài khi hết giờ hoặc giáo viên đóng phòng (`FORCE_SUBMIT` / `EXAM_ENDED`).
- Chấm điểm tự động phía Server, xem tóm tắt điểm số và xem lại chi tiết đáp án sau khi nộp bài.
- Chế độ luyện tập tự do theo chủ đề, độ khó và số câu tùy chọn (1–20 câu).
- Lịch sử làm bài có lọc theo môn học và biểu đồ tiến bộ/điểm trung bình theo môn.

## Kiến trúc hệ thống

```mermaid
flowchart LR
    UI["React + Vite UI (dist/index.html)"]
    EL["Electron Main (client/electron/main.cjs)"]
    CN["Client Native C11 (select(), exam_client)"]
    SV["Server C11 (pthread + timer, exam_server)"]
    DB[("SQLite3 WAL (server/data/exam_system.db)")]

    UI <-->|"IPC (preload.cjs)"| EL
    EL <-->|"stdin/stdout (CFG/STS/RPC, RES/PUSH)"| CN
    CN <-->|"TCP Socket (4-byte BE + MsgBuf)"| SV
    SV <-->|"Prepared Statements"| DB
```

**Công nghệ chính:**

| Thành phần | Công nghệ |
| :--- | :--- |
| Server | C11 (`gcc`), POSIX Socket, `pthread`, SQLite3 WAL (`-lsqlite3 -pthread`), `sha256sum` |
| Client Native | C11 (`gcc`), POSIX Socket, `select()` đơn luồng (0 thư viện ngoài) |
| Desktop UI | Electron 45, React 19, TypeScript 5, Vite 5, Tailwind CSS v4, TanStack Query, Zustand, Recharts |

## Cấu trúc thư mục

```text
mooc-clone/
|-- Makefile                       # Điều phối build/test/clean cho 2 khối C (server & client/native)
|-- README.md                      # Tài liệu tổng quan và hướng dẫn khởi chạy dự án
|-- PHAN_CONG_CONG_VIEC.md         # Phân công công việc và ánh xạ file theo chức năng
|-- TONG_HOP_FILE_C_BACKEND.md     # Tổng hợp toàn bộ mã nguồn thuần C (Server & Client Native)
|-- server/                        # Server thuần C11 + SQLite3
|   |-- Makefile                   # Biên dịch -> server/build/exam_server, unit_tests
|   |-- README.md                  # Hướng dẫn riêng cho server
|   |-- include/                   # 6 file header (.h)
|   |-- sql/schema.sql             # Khởi tạo 11 bảng SQLite3 và dữ liệu mẫu
|   |-- src/                       # Mã nguồn C theo 6 nhóm: core, auth, audit, bank, room, exam
|   |-- tests/test_server.c        # Unit test phía Server
|   |-- build/                     # [ignored] Sản phẩm biên dịch
|   |-- data/                      # [ignored *.db] exam_system.db (tự tạo khi chạy)
|   `-- logs/                      # [ignored] server.log (tự tạo khi chạy)
`-- client/                        # Ứng dụng Desktop Electron + React + Client Native C
    |-- package.json               # Script npm: desktop, desktop:open, build, dev, type-check
    |-- README.md                  # Hướng dẫn riêng cho client
    |-- electron/                  # main.cjs và preload.cjs (IPC + spawn exam_client)
    |-- src/                       # Giao diện React + TypeScript
    |-- dist/                      # [ignored] Bản build Vite (dist/index.html)
    `-- native/                    # Client Native thuần C (select())
        |-- Makefile               # Biên dịch -> client/native/build/exam_client, client_unit_tests
        |-- include/               # client_agent.h, protocol.h
        |-- src/                   # main.c, protocol.c, tcp_session.c, stdio_bridge.c
        |-- tests/                 # test_client_backend.c
        `-- build/                 # [ignored] Sản phẩm biên dịch
```

## Yêu cầu môi trường

- **Môi trường POSIX để biên dịch và chạy 2 binary C** (`server/build/exam_server` và `client/native/build/exam_client`):
  - Linux (Ubuntu/Debian) hoặc **Windows + WSL (Ubuntu)**.
  - Trình biên dịch `gcc`, `make`, thư viện `libsqlite3-dev`, và tiện ích `sha256sum` (có sẵn trong `coreutils`).
- **Môi trường chạy giao diện Desktop Electron:**
  - **Node.js >= 20** và **npm** (cài trên Windows nếu chạy Electron trên Windows, hoặc cài trên Linux nếu chạy thuần Linux).

## Cài đặt và khởi chạy

> **NOTE:** Ứng dụng phải chạy qua **Electron Desktop** (`npm run desktop` hoặc `npm run desktop:open`). Không mở trực tiếp trên trình duyệt web thường vì luồng TCP đi qua cầu nối IPC `window.gatewayApi` của Electron tới binary `client/native/build/exam_client`.

### Chạy trên Windows

Trên Windows, phần mã nguồn C được biên dịch và chạy bằng **WSL (Ubuntu)**, còn cửa sổ Desktop Electron chạy trên **Windows (PowerShell/CMD)**. Khi chạy trên Windows, [client/electron/main.cjs](client/electron/main.cjs) tự động gọi `wsl` để khởi chạy `client/native/build/exam_client`.

#### Bước 1: Cài đặt phụ thuộc C và biên dịch trên WSL (Ubuntu)

Mở terminal **WSL (Ubuntu)**, di chuyển tới thư mục dự án (ví dụ `/mnt/c/<duong-dan-du-an>/mooc-clone`) và chạy:

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev
make all
```

Lệnh `make all` ở thư mục gốc sẽ đồng thời biên dịch:

- `server/build/exam_server`
- `client/native/build/exam_client`

#### Bước 2: Khởi động Server C trên WSL (Ubuntu)

**Quan trọng:** Luôn chạy server từ thư mục `server/` để nạp đúng đường dẫn tương đối `sql/schema.sql`, `data/exam_system.db` và `logs/server.log`:

```bash
cd server
make run
```

Server mặc định lắng nghe trên cổng `8080` và tự động khởi tạo `server/data/exam_system.db` cùng dữ liệu mẫu từ [server/sql/schema.sql](server/sql/schema.sql). Để chạy ở cổng khác (ví dụ `18080`):

```bash
./build/exam_server 18080
```

#### Bước 3: Cài đặt dependency và mở ứng dụng Electron trên PowerShell (Windows)

Giữ nguyên cửa sổ WSL đang chạy Server, mở một cửa sổ **PowerShell** mới tại thư mục gốc dự án:

```powershell
cd client
npm install
npm run desktop
```

- Lệnh `npm run desktop` sẽ chạy `tsc && vite build` để tạo `client/dist/`, sau đó mở cửa sổ Electron kết nối tới `127.0.0.1:8080`.
- Những lần mở tiếp theo khi không sửa mã nguồn Frontend, có thể mở nhanh cửa sổ Electron (hoặc mở nhiều cửa sổ để thử đồng thời Giáo viên và Sinh viên) bằng:

```powershell
npm run desktop:open
```

### Chạy trên Linux

#### Bước 1: Cài phụ thuộc và biên dịch phần C

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev
make all
```

#### Bước 2: Khởi động Server C (Terminal 1)

```bash
cd server
make run
```

#### Bước 3: Khởi động Electron Desktop (Terminal 2)

```bash
cd client
npm install
npm run desktop
```

### Kết nối nhiều máy qua mạng LAN

1. **Trên máy chạy Server:**
   - Khởi động Server C từ thư mục `server/` (`make run` hoặc `./build/exam_server <PORT>`). Server lắng nghe trên `INADDR_ANY` (`0.0.0.0`).
   - Lấy địa chỉ IPv4 LAN của máy Server (trên Linux dùng `hostname -I`, trên Windows dùng `ipconfig`). Nếu chạy Server trong WSL trên Windows, đảm bảo đã mở cổng trên Windows Firewall và chuyển tiếp cổng (`netsh interface portproxy`) nếu cần truy cập từ máy khác trong LAN.
2. **Trên các máy Client:**
   - Cách 1 (ngay trên giao diện): Mở ứng dụng bằng `npm run desktop` (hoặc `npm run desktop:open`), tại màn hình **Đăng nhập**, bấm **Đổi máy chủ**, nhập địa chỉ IP máy Server cùng cổng TCP rồi bấm **Kết nối TCP**.
   - Cách 2 (qua biến môi trường trước khi mở Electron):

     Trên PowerShell (Windows):

     ```powershell
     $env:TCP_HOST = "192.168.1.10"
     $env:TCP_PORT = "8080"
     npm run desktop:open
     ```

     Trên Bash (Linux):

     ```bash
     TCP_HOST=192.168.1.10 TCP_PORT=8080 npm run desktop:open
     ```

### Chế độ phát triển giao diện

Khi chỉnh sửa UI React và muốn hot-reload mà không cần chạy `npm run build` lại mỗi lần, đảm bảo Server C và `client/native/build/exam_client` đã sẵn sàng, sau đó mở 2 terminal trong thư mục `client/`:

- **Terminal 1** — chạy Vite dev server (cổng mặc định `5173`):

  ```bash
  cd client
  npm run dev
  ```

- **Terminal 2** — mở Electron trỏ về Vite dev server qua biến `ELECTRON_DEV_URL`:

  Trên PowerShell (Windows):

  ```powershell
  cd client
  $env:ELECTRON_DEV_URL = "http://localhost:5173"
  npm run desktop:open
  ```

  Trên Bash (Linux):

  ```bash
  cd client
  ELECTRON_DEV_URL=http://localhost:5173 npm run desktop:open
  ```

## Tài khoản demo

Dữ liệu mẫu được nạp tự động từ [server/sql/schema.sql](server/sql/schema.sql) khi khởi động Server lần đầu (gồm 7 tài khoản, 3 học kỳ, 5 môn học, 3 ngân hàng đề và 20 câu hỏi mẫu):

| Vai trò | Tên đăng nhập | Email | Mật khẩu |
| :--- | :--- | :--- | :--- |
| Giáo viên | `admin` | `admin@mooc.local` | `password123` |
| Giáo viên | `teacher_le` | `teacher.le@mooc.local` | `password123` |
| Giáo viên | `teacher` | `teacher@mooc.edu.vn` | `123456` |
| Sinh viên | `student_alice` | `alice@mooc.local` | `password123` |
| Sinh viên | `student_bob` | `bob@mooc.local` | `password123` |
| Sinh viên | `20235760` | `a.nv235760@sis.hust.edu.vn` | `123456` |
| Sinh viên | `20235761` | `b.tt235761@sis.hust.edu.vn` | `123456` |

## Tài liệu liên quan

- [server/README.md](server/README.md) — Cấu trúc, phụ thuộc và các lệnh biên dịch/chạy/test cho Server C.
- [client/README.md](client/README.md) — Cấu trúc và quy trình build/chạy cho Client Desktop Electron và Client Native C.
- [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) — Phân công công việc theo thành viên và ánh xạ chi tiết file theo từng chức năng.
- [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md) — Tổng hợp toàn bộ mã nguồn thuần C ở cả Server và Client Native phục vụ học tập và bảo vệ đồ án.
- [CONVENTIONS.md](CONVENTIONS.md) — Quy chuẩn mã nguồn C11, Frontend/Electron, Markdown và Git/Commit thống nhất toàn dự án.
- [AGENTS.md](AGENTS.md) — Bản đồ kiến trúc, quy tắc đồng bộ đa tầng và tiêu chí bàn giao cho lập trình viên và AI Agent.
