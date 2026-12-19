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

| Thành phần    | Công nghệ                                                                                       |
| :------------ | :---------------------------------------------------------------------------------------------- |
| Server        | C11 (`gcc`), POSIX Socket, `pthread`, SQLite3 WAL (`-lsqlite3 -pthread`), `sha256sum`           |
| Client Native | C11 (`gcc`), POSIX Socket, `select()` đơn luồng (0 thư viện ngoài)                              |
| Desktop UI    | Electron 45, React 19, TypeScript 5, Vite 5, Tailwind CSS v4, TanStack Query, Zustand, Recharts |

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

| Vai trò   | Tên đăng nhập   | Email                        | Mật khẩu      |
| :-------- | :-------------- | :--------------------------- | :------------ |
| Giáo viên | `admin`         | `admin@mooc.local`           | `password123` |
| Giáo viên | `teacher_le`    | `teacher.le@mooc.local`      | `password123` |
| Giáo viên | `teacher`       | `teacher@mooc.edu.vn`        | `123456`      |
| Sinh viên | `student_alice` | `alice@mooc.local`           | `password123` |
| Sinh viên | `student_bob`   | `bob@mooc.local`             | `password123` |
| Sinh viên | `20235760`      | `a.nv235760@sis.hust.edu.vn` | `123456`      |
| Sinh viên | `20235761`      | `b.tt235761@sis.hust.edu.vn` | `123456`      |

## Tài liệu liên quan

- [server/README.md](server/README.md) — Cấu trúc, phụ thuộc và các lệnh biên dịch/chạy/test cho Server C.
- [client/README.md](client/README.md) — Cấu trúc và quy trình build/chạy cho Client Desktop Electron và Client Native C.
- [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) — Phân công công việc theo thành viên và ánh xạ chi tiết file theo từng chức năng.
- [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md) — Tổng hợp toàn bộ mã nguồn thuần C ở cả Server và Client Native phục vụ học tập và bảo vệ đồ án.
- [CONVENTIONS.md](CONVENTIONS.md) — Quy chuẩn mã nguồn C11, Frontend/Electron, Markdown và Git/Commit thống nhất toàn dự án.
- [AGENTS.md](AGENTS.md) — Bản đồ kiến trúc, quy tắc đồng bộ đa tầng và tiêu chí bàn giao cho lập trình viên và AI Agent.

# Hệ thống Thi Trắc Nghiệm Trực Tuyến (`mooc-clone`)

Tài liệu mô tả **đầy đủ toàn bộ chức năng, quy tắc nghiệp vụ, luồng hoạt động và bảng phân công công việc theo từng người** dưới góc nhìn người dùng cuối (Khách, Học sinh/Sinh viên, Giáo viên), giúp người sử dụng và người kiểm tra dễ dàng nắm bắt cách hệ thống vận hành từ lúc đăng nhập tới khi chấm điểm và thống kê kết quả.

---

## 1. Giới thiệu chung & Tài khoản khởi tạo

Hệ thống phục vụ tổ chức thi trắc nghiệm trực tuyến theo phòng thi (có giám sát và tính giờ) và phòng luyện tập do giáo viên tạo. Hệ thống **không chứa dữ liệu mẫu/mock data** trong mã nguồn hay CSDL — mọi môn học, ngân hàng đề, câu hỏi, phòng thi và danh sách sinh viên đều do người dùng tạo thực tế trên SQLite. Hệ thống phân chia **2 vai trò chính** sau khi đăng nhập:

1. **Học sinh / Sinh viên**: Tự đăng ký tài khoản hoặc dùng tài khoản do giáo viên cấp; vào phòng thi, làm bài thi trực tuyến có đếm ngược thời gian, xem kết quả và đáp án chi tiết, luyện tập trong phòng do giáo viên giao, xem lịch sử làm bài, quản lý hồ sơ và đổi mật khẩu.
2. **Giáo viên**: Thêm môn học, quản lý ngân hàng câu hỏi (nhập tay hoặc Excel `.xlsx`), tạo & điều phối phòng thi (công khai hoặc riêng tư), quản lý & phân công danh sách sinh viên, mở/đóng phòng thi, giám sát tiến độ & cảnh báo gian lận trực tiếp, xem bảng điểm, xuất kết quả và xuất log phòng thi ra Excel (`.xlsx`).

### Tài khoản giáo viên khởi tạo mặc định (khi mở CSDL trống lần đầu)

| Vai trò       | Tên đăng nhập | Mật khẩu | Ghi chú                                         |
| :------------ | :------------ | :------- | :---------------------------------------------- |
| **Giáo viên** | `admin`       | `admin`  | Tài khoản quản trị khởi tạo duy nhất trong CSDL |

Sau khi đăng nhập bằng `admin`, giáo viên tự tạo **Môn học** (`Thêm môn học` / `Thêm môn`), **Ngân hàng câu hỏi**, nạp **Câu hỏi** (tay hoặc Excel `.xlsx`), nhập **Sinh viên** và tạo **Phòng thi** mới. Sinh viên có thể tự tạo tài khoản qua màn hình `/register`.

---

## 2. Phân công công việc theo người

Toàn bộ nghiệp vụ hệ thống được chia đều cho **3 thành viên** theo từng nhóm chức năng rõ ràng:

| Thành viên         | Nhóm nghiệp vụ phụ trách                                                       | Các đầu việc & chức năng cụ thể                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| :----------------- | :----------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Người 1 — HƯNG** | **Tài khoản, Phân quyền, Quản lý sinh viên, Nhật ký & Lịch sử làm bài**        | 1. Đăng ký tài khoản sinh viên, đăng nhập & đăng xuất (tự kết nối tới máy chủ duy nhất của hệ thống).<br>2. Phân quyền truy cập theo vai trò Giáo viên / Sinh viên.<br>3. Xem, chỉnh sửa hồ sơ cá nhân & đổi mật khẩu (dành cho Sinh viên).<br>4. Thêm sinh viên thủ công & nhập danh sách sinh viên hàng loạt từ **Excel (`.xlsx`)** (cấm CSV, có nút **Tải file Excel mẫu**, tự sinh mật khẩu tạm).<br>5. Phân công / gỡ sinh viên vào từng phòng thi (chọn từ danh sách hoặc nhập **Excel (`.xlsx`)** riêng cho phòng kèm file mẫu) và xóa tài khoản sinh viên.<br>6. Ghi nhận tự động nhật ký **chỉ dành cho sinh viên đang làm bài thi chính thức** (bắt đầu thi, chọn/đổi đáp án kèm nội dung đáp án, rời tab, mất kết nối Offline, quay lại Online, nộp bài; **không ghi log giáo viên, tài khoản, phòng chờ hay luyện tập**), xem Nhật ký hệ thống (kèm số kết nối/phiên hoạt động), xem và **xuất log từng phòng thi ra Excel (`.xlsx`)**.<br>7. Xem danh sách lịch sử thi/luyện tập của Sinh viên và mở lại kết quả từng lần làm bài.                                                                                                                                                                                                           |
| **Người 2 — AN**   | **Ngân hàng câu hỏi & Quản lý, Giám sát phòng thi của Giáo viên**              | 1. Tạo, chỉnh sửa tên bộ đề/tên môn, nhân bản và xóa ngân hàng câu hỏi.<br>2. Tạo, sửa, xóa câu hỏi (1 đáp án, nhiều đáp án, điền khuyết), gắn độ khó (`Dễ / Trung bình / Khó`), nhiều chủ đề, lọc tìm kiếm và nhập hàng loạt từ **Excel (`.xlsx`)** (cấm CSV, có nút **Tải file Excel mẫu**).<br>3. Tạo mới (1 phòng hoặc hàng loạt 1–20 phòng), chỉnh sửa, tìm kiếm, lọc trạng thái và xóa phòng thi.<br>4. Cấu hình số câu hỏi mỗi đề (**tự chia đều số lượng câu Dễ / Trung bình / Khó**, tự random riêng theo từng thí sinh), chế độ **Thi chính thức** hoặc **Luyện tập** (không giới hạn thời gian, làm vô số lần), quyền Công khai / Riêng tư, sức chứa, khung giờ mở/đóng.<br>5. Soạn đề gắn phòng và bấm Mở phòng thi.<br>6. Giám sát thí sinh trong phòng theo thời gian thực (trạng thái, tiến độ làm bài, cảnh báo rời cửa sổ thi, đóng phòng thu bài sớm).<br>7. Xem Bảng điểm phòng thi, 4 chỉ số tổng kết và xuất bảng điểm ra file **Excel (`.xlsx`)**.                                                                                                                                                                                                                                                                                  |
| **Người 3 — KIÊN** | **Trải nghiệm vào phòng, Thi trực tiếp, Chấm điểm, Xem lại & Phòng Luyện tập** | 1. Xem danh sách phòng thi / phòng luyện tập được phép tham gia kèm chế độ và trạng thái.<br>2. Vào phòng chờ, rời phòng chờ, đọc hướng dẫn, nhận thông báo ngay khi giáo viên mở phòng.<br>3. Làm bài thi chính thức (đề **tự random theo từng thí sinh** với tỷ lệ **Dễ / Trung bình / Khó đều nhau**, **lưu toàn bộ đề và bài làm ở máy sinh viên** để khi **mất kết nối** vẫn làm bài bình thường và tự đồng bộ lại khi có kết nối, đồng bộ đồng hồ máy chủ, làm 1 lượt duy nhất).<br>4. Làm bài trong **Phòng Luyện tập** do giáo viên tạo/thêm vào: **không giới hạn thời gian**, **được bấm Xem đáp án ngay khi làm**, **không lưu log kiểm toán**, và **làm lại vô số lần**.<br>5. Hỗ trợ 3 dạng câu hỏi (1 đáp án, nhiều đáp án, điền khuyết), đổi lại đáp án trước khi nộp, gắn cờ đánh dấu câu khó; ghi log chọn/đổi đáp án (kèm đáp án), rời cửa sổ thi, mất kết nối (`OFFLINE`) và quay lại (`ONLINE`) **chỉ ở phòng Thi chính thức**.<br>6. Nộp bài chủ động hoặc tự động thu bài khi hết giờ / giáo viên đóng phòng (nếu nộp lúc mất mạng sẽ lưu tạm và tự chấm khi kết nối lại), tự động chấm điểm.<br>7. Xem trang tóm tắt kết quả sau khi nộp, nút làm lại ngay (với Luyện tập) và Xem lại chi tiết đúng/sai từng câu kèm đáp án chuẩn. |

---

## 3. Chi tiết nghiệp vụ & Logic theo từng đối tượng sử dụng

### A. Người chưa đăng nhập (Khách)

1. **Điều kiện khởi động ứng dụng & Đăng nhập**
   - Hệ thống **chỉ kết nối tới một máy chủ duy nhất cố định** (đã bỏ hoàn toàn tính năng chọn/đổi nhiều máy chủ).
   - **Bắt buộc máy chủ phải đang bật trước khi mở Client**: ngay lúc khởi động, ứng dụng tự kiểm tra kết nối tới máy chủ. Nếu máy chủ chưa bật, ứng dụng **không mở vào màn hình sử dụng** mà tự động báo lỗi **`"Không thể kết nối đến server"`**. (Riêng trường hợp sinh viên **đang làm bài trong phòng** mà mất kết nối giữa chừng, đề đã được lưu trên máy nên vẫn làm bài bình thường cho tới khi kết nối lại).
   - Khi kết nối sẵn sàng, nhập **Tên đăng nhập hoặc Email** (không phân biệt chữ hoa/thường) và **Mật khẩu**.
   - **Logic kiểm tra**:
     - Không cho để trống thông tin.
     - Kiểm tra đúng mật khẩu và tài khoản phải ở trạng thái **Đang hoạt động** (tài khoản bị khóa sẽ bị từ chối).
     - Đăng nhập thành công sẽ tự động đưa Giáo viên vào trang _Phòng thi_, Sinh viên vào trang _Khóa học của tôi_ (hoặc quay lại đúng trang trước đó nếu hợp lệ với vai trò).

2. **Đăng ký tài khoản mới**
   - Dành cho **Học sinh / Sinh viên tự tạo tài khoản**: nhập Họ tên, Tên đăng nhập, Email, Mật khẩu (tối thiểu 6 ký tự) và Xác nhận mật khẩu khớp nhau.
   - **Logic kiểm tra**: Email phải có ký tự `@`; Tên đăng nhập và Email không được trùng với bất kỳ tài khoản nào đã tồn tại (không phân biệt hoa/thường). Tạo xong sẽ chuyển về màn hình Đăng nhập.

3. **Bảo vệ truy cập**
   - Mọi trang chức năng bên trong đều yêu cầu đăng nhập. Nếu truy cập trái phép hoặc vào nhầm khu vực của vai trò khác (ví dụ Sinh viên vào trang quản lý của Giáo viên), hệ thống tự đẩy về trang chủ của đúng vai trò hoặc màn hình Đăng nhập.

---

### B. Học sinh / Sinh viên

#### 1. Xem danh sách khóa học & phòng thi (`Trang chủ`)

- Hiển thị các phòng do giáo viên tạo kèm môn học, khoa, mã phòng, chế độ (**Thi chính thức** hoặc **Luyện tập (làm nhiều lần)**) và nhãn trạng thái (**Chờ mở**, **Đang thi**, **Đã đóng**).
- **Quy tắc hiển thị**:
  - Sinh viên nhìn thấy toàn bộ phòng **Công khai** (`PUBLIC`).
  - Đối với phòng **Riêng tư** (`PRIVATE`), **chỉ sinh viên đã được giáo viên phân công mới nhìn thấy**; người ngoài sẽ hoàn toàn không thấy phòng đó.
- Nhấn vào phòng đang chờ/đang diễn ra sẽ vào **Phòng chờ**; nhấn vào phòng đã kết thúc sẽ chuyển tới trang **Lịch sử làm bài**.

#### 2. Phòng chờ thi

- Hiển thị tên kỳ thi, môn học, chế độ (**Thi chính thức** / **Luyện tập**), thời gian làm bài, trạng thái phòng và quy chế phòng thi.
- **Vào / Rời phòng chờ**:
  - Khi phòng đang ở trạng thái **Chờ thi**, sinh viên có thể bấm **Vào phòng chờ** hoặc **Rời phòng**.
  - Với phòng **Riêng tư**, nếu rời phòng chờ, sinh viên vẫn giữ nguyên quyền được phân công để có thể quay lại bất cứ lúc nào; nếu người chưa được phân công cố vào bằng mã phòng, hệ thống sẽ từ chối.
  - Nếu phòng đã đủ **sức chứa tối đa** hoặc **đã kết thúc**, hệ thống chặn không cho vào thêm.
- **Cập nhật tức thì**: Phòng chờ tự cập nhật trạng thái định kỳ và phát thông báo ngay lập tức khi giáo viên bấm **Mở phòng thi**.

#### 3. Làm bài thi trực tuyến

- **Tự random đề đều độ khó & Lưu đề trên máy sinh viên (Làm bài xuyên suốt cả khi mất kết nối)**:
  - Khi sinh viên vào phòng làm bài, hệ thống **tự rút ngẫu nhiên theo bộ đề riêng cho từng thí sinh** với **số lượng câu Dễ / Trung bình / Khó được chia đều nhau** theo tổng số câu của đề, đồng thời **trộn ngẫu nhiên thứ tự câu hỏi** giữa các thí sinh.
  - Toàn bộ đề thi, đáp án đã chọn và trạng thái gắn cờ **được lưu trực tiếp thành 1 file JSON thật trên ổ đĩa máy sinh viên (`client/data/active_exam_session.json`)** khi chạy Electron _(trình duyệt web thường sẽ dùng `localStorage`)_. Nếu đường truyền tới máy chủ bị ngắt kết nối giữa chừng, ứng dụng hiện banner nhắc nhở nhưng sinh viên **vẫn tiếp tục chọn đáp án, gắn cờ, trả lời câu điền khuyết và bấm nộp bài bình thường**; ngay khi máy chủ kết nối lại, mọi đáp án và yêu cầu nộp bài được **tự động đồng bộ lên máy chủ** để chấm điểm mà không làm mất bài. Riêng với **phòng Thi chính thức**, máy chủ tự ghi log **`OFFLINE`** khi socket sinh viên ngắt kết nối lúc bài còn đang làm dở và tự ghi **`ONLINE`** khi sinh viên quay lại bài thi.
  - Nếu sinh viên tải lại trang hoặc thoát nhầm rồi mở lại (khi đã có mạng), hệ thống **tự khôi phục đúng đề thi và đáp án cũ**.
  - **Sự khác biệt giữa phòng Thi chính thức và phòng Luyện tập**:
    - **Phòng Thi chính thức**: Giới hạn thời gian theo phút của phòng, tính vi phạm rời cửa sổ thi, ẩn đáp án đúng trong lúc thi, **ghi nhật ký chi tiết** (`START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `SUBMIT_EXAM`), và **chỉ được làm 1 lần** (nộp xong vào lại sẽ chuyển thẳng sang trang kết quả).
    - **Phòng Luyện tập**: Sinh viên **không được tự tạo** phiên luyện tập tự do ngoài phòng, mà tham gia phòng Luyện tập do giáo viên tạo/thêm vào; **không giới hạn thời gian**, **không tính lỗi chuyển tab**, **không ghi nhật ký kiểm toán (`audit_logs`)**, **được bấm nút `Xem đáp án`** ngay trong khi làm bài, và sau khi nộp xong có thể quay lại hoặc bấm **Làm lại bài luyện tập** để làm **vô số lần**.
- **Đồng hồ đếm ngược chuẩn theo máy chủ**:
  - Thời gian còn lại được tính dựa trên mốc giờ của máy chủ, giúp đồng hồ không bị sai lệch dù đồng hồ trên máy tính cá nhân của thí sinh chạy nhanh hay chậm.
- **Thao tác trong khi làm bài**:
  - Hỗ trợ 3 loại câu hỏi:
    - **Một đáp án**: Bấm chọn A/B/C/D; muốn đổi ý chỉ cần chọn sang đáp án khác trước khi nộp.
    - **Nhiều đáp án**: Tích chọn hoặc bỏ tích nhiều phương án cùng lúc.
    - **Điền đáp án**: Nhập câu trả lời ngắn gọn, bấm **Lưu đáp án** hoặc chuyển sang câu khác để hệ thống tự lưu.
  - **Bảng điều hướng câu hỏi**: Cho phép nhảy nhanh tới bất kỳ câu nào và đổi màu phân biệt: _Câu hiện tại_, _Chưa trả lời_, _Đã lưu tạm_, _Đã được máy chủ xác nhận_, _Đã gắn cờ xem lại_.
  - **Đánh dấu cờ (`Đánh dấu`)**: Đánh dấu các câu phân vân để kiểm tra lại trước khi nộp. Trạng thái cờ được lưu bền vững.
  - **Cảnh báo rời cửa sổ thi (áp dụng cho Thi chính thức)**: Khi đang thi chính thức, nếu thí sinh chuyển sang tab khác hoặc thu nhỏ/rời cửa sổ thi, hệ thống hiển thị cảnh báo cho thí sinh, đồng thời ghi nhận số lần vi phạm và gửi báo động ngay tới màn hình giám sát của Giáo viên.
- **Quy tắc xem đáp án**: Trong suốt thời gian bài **Thi chính thức** đang diễn ra, đáp án đúng **không được gửi về máy thí sinh** (chỉ xem lại được sau khi nộp). Riêng trong **Phòng Luyện tập**, thí sinh có nút **Xem đáp án / Ẩn đáp án** để kiểm tra ngay từng câu và vẫn xem lại được toàn bộ đáp án sau khi nộp.
- **Nộp bài & Kết thúc**:
  - **Nộp chủ động**: Bấm **Nộp bài** → hiện hộp thoại xác nhận cho biết đã trả lời bao nhiêu trên tổng số câu → xác nhận để chấm điểm ngay.
  - **Nộp tự động**: Khi đồng hồ về `00:00`, hoặc khi giáo viên bấm **Đóng phòng**, hoặc khi phòng thi hết giờ ở máy chủ, bài làm sẽ **tự động được nộp và chấm điểm** ngay lập tức.

#### 4. Quy tắc chấm điểm & Xem lại bài thi

- **Cách chấm điểm tự động**:
  - **Một đáp án**: Đúng khi khớp đáp án đúng duy nhất.
  - **Nhiều đáp án**: Đúng khi chọn **đủ tất cả** đáp án đúng và **không chọn nhầm** bất kỳ đáp án sai nào.
  - **Điền đáp án**: Đúng khi khớp với đáp án chuẩn sau khi bỏ khoảng trắng dư ở hai đầu và không phân biệt chữ hoa/thường.
  - **Thang điểm**: Quy đổi sang thang điểm **10** (làm tròn 2 chữ số thập phân) và tỷ lệ **%** số câu đúng.
- **Xem kết quả (`Số liệu bài làm`)**: Hiển thị thông tin thí sinh, điểm thang 10, tỷ lệ phần trăm, tổng số câu, số câu đã trả lời, số câu đúng và thời điểm nộp bài.
- **Xem lại đáp án chi tiết**: Liệt kê từng câu hỏi trong đề kèm nhãn **Đúng / Sai / Bỏ trống**, đánh dấu lựa chọn của thí sinh và chỉ rõ đáp án chính xác cho những câu làm sai hoặc bỏ trống.

#### 5. Quy tắc Phòng Luyện tập (do Giáo viên tạo & phân công)

- Sinh viên **không tự tạo** bài luyện tập riêng mà luyện tập trực tiếp trong các phòng chế độ **Luyện tập** do Giáo viên tạo và mở/phân công vào phòng.
- **Không giới hạn thời gian**: Đồng hồ hiển thị _Không giới hạn_, hệ thống không tự thu bài vì hết giờ (trừ khi Giáo viên chủ động đóng phòng).
- **Làm lại vô số lần**: Mỗi lần nộp bài xong, trên trang _Số liệu bài làm_ và _Xem lại đáp án_ đều có nút **Làm lại bài luyện tập** (hoặc quay lại phòng chờ bấm _Vào luyện tập_) để tạo lượt mới hoàn toàn và làm lại bao nhiêu lần tùy thích.
- **Được xem đáp án & không lưu log**: Được xem đáp án ngay lúc làm qua nút **Xem đáp án**, đồng thời xem lại bảng chi tiết **Đúng / Sai / Đáp án chuẩn** sau khi nộp. Mọi lượt nộp đều lưu vào **Lịch sử làm bài**, nhưng **không ghi vào nhật ký kiểm toán (`audit_logs` / `logs/server.log`)**.

#### 6. Lịch sử làm bài

- Liệt kê danh sách các lần **Thi chính thức** và **Luyện tập** của bản thân (mã/chế độ, tên bài, môn học, thời gian nộp, số câu đúng, điểm thang 10 và trạng thái).
- Mỗi dòng trong bảng có nút **Xem lại** để mở lại trang kết quả của lượt thi/luyện tập tương ứng.

#### 7. Hồ sơ cá nhân, Đổi mật khẩu & Đăng xuất

- Xem tên đăng nhập (cố định), mã tài khoản, vai trò, và cập nhật **Họ tên hiển thị**, **Email** (email phải có `@` và không trùng email người khác).
- Đổi mật khẩu: nhập đúng mật khẩu hiện tại, mật khẩu mới tối thiểu 6 ký tự và khớp xác nhận.
- Đăng xuất: thu hồi phiên làm việc hiện tại, xóa dữ liệu bài làm tạm trên máy và quay về màn hình Đăng nhập.

---

### C. Giáo viên

#### 1. Quản lý Ngân hàng câu hỏi & Câu hỏi

- **Quản lý bộ câu hỏi (Ngân hàng)**:
  - Xem danh sách bộ đề (lọc theo môn học), kèm nhãn `tags` và số câu hỏi đang hoạt động.
  - **Tạo bộ mới**: Nhập tên bộ, chọn môn học, mô tả, các nhãn tags (cách nhau bởi dấu phẩy).
  - **Sửa thông tin bộ đề**: Đổi trực tiếp **Tên bộ đề** và **Tên môn học** ngay trong trang chi tiết bộ đề.
  - **Nhân bản bộ đề**: Tạo bản sao có tên `<Tên gốc> (bản sao)` và sao chép toàn bộ câu hỏi cùng phương án bên trong để tái sử dụng cho kỳ/lớp khác.
  - **Xóa bộ đề**: Gỡ bỏ bộ đề và chuyển các câu hỏi bên trong sang trạng thái lưu trữ để không ảnh hưởng lịch sử điểm các bài đã thi trước đó.
- **Quản lý câu hỏi trong từng bộ đề**:
  - Tìm kiếm câu hỏi theo từ khóa (tìm cả trong nội dung câu hỏi, chủ đề, độ khó và nội dung đáp án) và lọc kết hợp theo **Độ khó** + **Chủ đề**.
  - **Thêm / Sửa từng câu hỏi**:
    - Chọn loại: _Trắc nghiệm 1 đáp án_, _Nhiều đáp án_, hoặc _Điền khuyết_. (Khi đang ở loại 1 đáp án mà giáo viên tích từ 2 đáp án đúng trở lên, hệ thống tự chuyển sang loại _Nhiều đáp án_).
    - Chọn độ khó (`Dễ / Trung bình / Khó`) và gắn một hoặc nhiều **Chủ đề** (chọn sẵn hoặc tự gõ thêm chủ đề mới).
    - Nhập nội dung câu hỏi và các phương án trả lời (bắt buộc có ít nhất 1 đáp án đúng).
  - **Xóa câu hỏi**: Đưa câu hỏi vào trạng thái lưu trữ (không xuất hiện ở các đề thi mới nhưng vẫn bảo toàn cho các bài đã chấm trước đây).
  - **Nạp câu hỏi hàng loạt bằng Excel (`.xlsx`)**: Hỗ trợ nút **Tải file Excel mẫu** (`mau-nhap-cau-hoi.xlsx`) gồm các cột `Nội dung câu hỏi, Đáp án A, Đáp án B, Đáp án C, Đáp án D, Đáp án đúng, Độ khó, Chủ đề` (hỗ trợ tiếng Việt có dấu, nhiều đáp án đúng `"A,B"`, điền khuyết). Chọn file `.xlsx` để xem trước toàn bộ danh sách phân tích trong bảng trước khi bấm xác nhận nạp; **cấm hoàn toàn file `.csv`**.

#### 2. Quản lý Sinh viên & Phân công vào phòng thi

- **Đăng ký sinh viên (toàn hệ thống)**:
  - Xem danh sách toàn bộ tài khoản sinh viên hiện có.
  - **Thêm từng sinh viên** hoặc **Nhập hàng loạt bằng Excel (`.xlsx`)** (có nút **Tải file Excel mẫu** `mau-nhap-sinh-vien.xlsx` gồm cột `MSSV / Tên đăng nhập, Họ và tên, Email`; **cấm file `.csv`**).
  - **Kiểm tra bắt buộc & mật khẩu tạm**: Mỗi dòng (thêm tay hoặc Excel `.xlsx`) **bắt buộc đủ cả 3 cột** `MSSV / Tên đăng nhập`, `Họ và tên` và `Email` hợp lệ có `@` — dòng thiếu/sai sẽ báo lỗi ngay để người dùng sửa lại (không tự điền email giả hay lấy email làm username). Tài khoản mới được hệ thống **tự sinh một mật khẩu tạm ngẫu nhiên (8 ký tự)** và hiển thị ngay trên danh sách để giáo viên gửi cho sinh viên (mật khẩu tạm này sẽ tự xóa sau khi sinh viên tự đổi mật khẩu). Các dòng trùng tên đăng nhập hoặc email sẽ tự bỏ qua và báo rõ số lượng tạo mới / bỏ qua.
- **Phân sinh viên vào từng phòng thi**:
  - Tìm kiếm sinh viên theo tên hoặc MSSV, tích chọn danh sách được phép thi trong phòng rồi bấm **Lưu danh sách đã chọn** (hệ thống cập nhật đồng bộ đúng danh sách đã tích).
  - Hỗ trợ **Nhập nhanh từ Excel (`.xlsx`) riêng cho phòng** (kèm nút **Tải file Excel mẫu** `mau-phan-cong-sinh-vien.xlsx`, cấm `.csv`): Sinh viên nào chưa có tài khoản sẽ được tự tạo mới rồi gắn thẳng vào phòng; sinh viên đã có tài khoản thì giữ nguyên và gán thêm vào phòng.
  - Có nút **Xóa sinh viên** khỏi hệ thống nếu tạo nhầm.

#### 3. Tạo, Chỉnh sửa & Quản lý Phòng thi

- **Danh sách phòng thi**: Lọc theo trạng thái (_Tất cả_, _Chờ thi_, _Đang thi_, _Đã kết thúc_) và tìm kiếm theo tên phòng, mã phòng hoặc tên giáo viên tạo phòng.
- **Tạo phòng thi mới** (hỗ trợ tạo 1 phòng hoặc **tạo hàng loạt 1–20 phòng cùng lúc**, tự đánh mã `MÃ-01`, `MÃ-02`, ...):
  - Cấu hình: Tên phòng, Mã phòng (tối đa 12 ký tự), Môn thi, Ngân hàng câu hỏi, Số câu hỏi mỗi đề (`1–64`), Chế độ (**Thi chính thức** / **Luyện tập**), Quyền truy cập (**Công khai** / **Riêng tư chỉ SV được gán**), Sức chứa (`>= 1`), Thời lượng làm bài (với **Thi chính thức**: `1–120` phút ở giao diện, `60–7200` giây ở máy chủ; với **Luyện tập**: tự động là **Không giới hạn thời gian**).
  - Giáo viên bắt buộc chọn **Số câu hỏi mỗi đề** (`1–64`): hệ thống **tự chia đều thành số câu Dễ / Trung bình / Khó bằng nhau** (chênh tối đa 1 câu nếu tổng không chia hết cho 3) và tự động random bộ đề riêng cho từng thí sinh khi vào thi. Nếu bỏ trống, nhập sai chế độ (`EXAM`/`PRACTICE`), sai quyền truy cập (`PUBLIC`/`PRIVATE`) hoặc số phòng ngoài `1–20`, máy chủ báo lỗi trực tiếp để nhập lại.
  - Tạo xong tự động chuyển sang bước phân công sinh viên.
- **Chỉnh sửa & Xóa phòng thi**: Có thể sửa mọi cấu hình (trừ Mã phòng cố định); có thể xóa phòng khi phòng đang **Chờ thi** hoặc **Đã kết thúc**.

#### 4. Soạn đề gắn phòng & Mở phòng thi

- Tại trang **Sửa đề** của phòng đang **Chờ thi**:
  - Xem danh sách câu hỏi phù hợp với chủ đề của phòng, bấm thêm nhanh câu hỏi mới hoặc xóa câu hỏi khỏi kho đề.
  - Bấm **Mở phòng thi**: phòng chuyển ngay từ **Chờ thi** sang **Đang thi**, bắt đầu tính mốc thời gian kết thúc, gửi thông báo tức thì tới toàn bộ màn hình thí sinh và chuyển giáo viên sang giao diện **Giám sát phòng thi**.

#### 5. Giám sát phòng thi theo thời gian thực & Kết thúc phòng

- **Theo dõi trực tiếp**:
  - Hiển thị 3 thẻ tổng hợp: Số thí sinh tham gia, Tổng số câu hỏi đề thi, Thời gian làm bài còn lại.
  - Bảng danh sách từng thí sinh cập nhật trực tiếp mỗi khi có thí sinh **Vào/Rời phòng**, **Thay đổi đáp án** (`số câu đã làm / tổng câu`), **Nộp bài** (hiện điểm ngay), hoặc **Chuyển tab / Rời cửa sổ thi** (hiển thị số lần vi phạm màu đỏ và bật thông báo cảnh báo tức thì cho giáo viên).
- **Đóng phòng sớm (`Đóng phòng`)**:
  - Giáo viên có thể kết thúc phòng thi bất kỳ lúc nào (có hộp thoại xác nhận). Khi đóng, toàn bộ bài đang làm dở của mọi thí sinh đều bị **thu bài và chấm điểm tức thì**.

#### 6. Xem bảng điểm phòng thi & Xuất Excel (`.xlsx`)

- Hiển thị **4 chỉ số KPI tổng kết phòng thi**:
  1. **Đã nộp bài** (`số người đã nộp / tổng thí sinh`).
  2. **Điểm trung bình** (trên những bài đã nộp).
  3. **Điểm cao nhất**.
  4. **Tỷ lệ đạt** (`%` thí sinh có điểm `>= 5.0`).
- Bảng điểm chi tiết từng thí sinh (tài khoản, họ tên, trạng thái nộp, số câu đúng/tổng số câu, điểm thang 10, thời điểm nộp).
- Bấm **Xuất Excel (.xlsx)** để tải xuống trực tiếp file `ket-qua-<MãPhòng>.xlsx` chuẩn Excel (không xuất CSV).

#### 7. Nhật ký phòng thi (chỉ thi chính thức), Xuất Excel log & Hồ sơ giáo viên

- **Phạm vi ghi nhận nhật ký (`audit_logs` & `logs/server.log`)**:
  - Hệ thống **chỉ ghi log cho sinh viên đang làm bài thi chính thức (`EXAM`)** với đúng **6 sự kiện**:
    1. **`START_EXAM` — Bắt đầu làm bài**: khi sinh viên khởi tạo bài thi chính thức mới (`roomCode`, `attemptId`).
    2. **`ANSWER_CHANGE` — Chọn/đổi đáp án**: ghi rõ câu hỏi nào, đáp án đã chọn/nhập là gì và thời điểm xảy ra (`roomCode`, `attemptId`, `questionId`, `answer`).
    3. **`TAB_SWITCH` — Rời cửa sổ thi**: khi sinh viên chuyển tab/thu nhỏ cửa sổ lúc đang thi chính thức (`roomCode`, `attemptId`).
    4. **`OFFLINE` — Mất kết nối (Offline)**: khi kết nối TCP của sinh viên bị ngắt/đóng ứng dụng lúc đang có bài `EXAM` chưa nộp (`roomCode`, `attemptId`).
    5. **`ONLINE` — Quay lại (Online)**: khi sinh viên kết nối lại / tải lại bài thi / gửi đáp án / chuyển tab sau khi sự kiện gần nhất là `OFFLINE` (`roomCode`, `attemptId`).
    6. **`SUBMIT_EXAM` — Nộp bài thi**: khi sinh viên nộp bài thi chính thức (`roomCode`, `attemptId`).
  - **Không ghi log**: Toàn bộ thao tác của **giáo viên** (tạo/sửa/xóa/mở/đóng phòng, quản lý ngân hàng đề/câu hỏi, nhập/xóa/phân công sinh viên), thao tác **tài khoản** (đăng ký, đăng nhập, đăng xuất, đổi mật khẩu, cập nhật hồ sơ), **vào/rời phòng chờ**, và toàn bộ chế độ **Luyện tập (`PRACTICE`)**.
- **Log phòng thi (`/teacher/rooms/:roomId/logs`)**:
  - Hiển thị dòng thời gian tối đa **2.000** bản ghi mới nhất của riêng phòng thi đó, tự làm mới định kỳ.
  - Giáo viên bấm nút **Xuất Excel (`.xlsx`)** _(tự khóa khi phòng chưa có log)_ để tải xuống file `log-phong-<MãPhòng>.xlsx` gồm các cột: `STT`, `Thời gian`, `Sinh viên`, `Sự kiện`, `Mã sự kiện`, `Địa chỉ IP`, `Chi tiết`.
- **Nhật ký kiểm toán hệ thống (`/teacher/logs`)**:
  - Xem thống kê vận hành trực tiếp: **Số kết nối đang mở**, **Số phiên đăng nhập hoạt động**, **Tổng bản ghi nhật ký**.
  - Tra cứu và tìm kiếm **200** bản ghi thi chính thức gần nhất toàn hệ thống theo tên sinh viên, loại hành động, đối tượng hoặc chi tiết đi kèm, kèm địa chỉ IP và thời gian.
- **Hồ sơ cá nhân**: Giáo viên xem và cập nhật Họ tên hiển thị, Email; thực hiện Đăng xuất.

---

### D. Các quy trình tự động của hệ thống

1. **Tự động đóng phòng & thu bài khi hết giờ**:
   - Mỗi giây hệ thống kiểm tra tất cả các phòng đang **Đang diễn ra**; hễ phòng nào chạm tới mốc thời gian kết thúc, hệ thống tự chuyển phòng sang **Đã kết thúc**, thu và chấm toàn bộ bài làm đang dở, và phát lệnh ép nộp bài tới các máy thí sinh đang mở.
   - Ngoài ra, bất kỳ thao tác xem danh sách/chi tiết/vào phòng nào cũng tự kiểm tra lại hạn giờ của phòng để đảm bảo không bao giờ thi quá giờ quy định.
2. **Bảo mật thông tin & Chống gian lận**:
   - Mật khẩu người dùng không bao giờ lưu dạng chữ thuần mà được trộn thêm chuỗi muối ngẫu nhiên riêng cho từng tài khoản trước khi băm một chiều.
   - Đáp án đúng của câu hỏi chỉ được gửi về phía thí sinh sau khi bài làm đã ở trạng thái đã nộp.
   - Khi sinh viên gửi đáp án phút chót sát giờ đóng phòng, hệ thống cho phép khoảng ân hạn 2 giây đường truyền trước khi khóa hoàn toàn quyền chỉnh sửa bài thi.

---

## 4. Lưu ý nghiệp vụ thực tế người dùng cần biết

1. **Bắt đầu làm bài ở phòng chờ**: Giáo viên cần thống nhất giờ bấm **Mở phòng thi** tại mục _Sửa đề_ để kích hoạt đồng hồ đếm ngược chung cho phòng và gửi thông báo tới phòng chờ (hiện hệ thống chỉ chặn bắt đầu làm bài khi phòng đã **Kết thúc** hoặc **Hủy**; mốc giờ mở/đóng dự kiến mang tính thông tin hiển thị cho phòng).
2. **Chỉnh sửa câu hỏi nhanh trong phòng vs Ngân hàng đề**: Mục _Sửa đề_ trong phòng thi phù hợp để thêm câu hỏi mới hoặc xóa câu cũ trước giờ thi; khi cần sửa nội dung/đáp án của một câu đã có sẵn mà không tạo bản mới, giáo viên thao tác trong mục **Ngân hàng câu hỏi**.
3. **Đổi mật khẩu & Xóa sinh viên**: Hiện màn hình Hồ sơ chỉ hiển thị mục đổi mật khẩu đối với tài khoản **Sinh viên** (tài khoản Giáo viên chỉ sửa Họ tên và Email trên giao diện). Nút xóa tài khoản sinh viên nằm trong mục **Phân SV** của phòng thi.
4. **Xem lại chi tiết đáp án**: Cả bài **Thi chính thức** lẫn bài trong **Phòng Luyện tập** sau khi nộp đều mở được trang **Số liệu bài làm** và **Xem lại đáp án** chi tiết từng câu (nút **Xem lại** trong mục _Lịch sử làm bài_ cũng dẫn thẳng tới đây).
   > > > > > > > 89b7b1beba7c997b169d0fbf94061d0918a0e942
