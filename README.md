# mooc-clone — Hệ thống Thi Trắc Nghiệm Trực Tuyến

Ứng dụng thi trắc nghiệm trực tuyến đa người dùng (đồ án học phần **IT4062 — Lập trình mạng**) xây dựng theo kiến trúc **Client Desktop (Electron + React + Client Native thuần C11)** kết nối trực tiếp tới **Server thuần C11 + Jansson JSON + SQLite3 WAL** qua **TCP Socket** (không sử dụng HTTP).

### Tài khoản test

Tài khoản đăng nhập (đã khởi tạo sẵn trong database):

1. Giáo viên 0:

- Username: admin
- Password: admin

2. Giáo viên 1:

- Username: teacher_le
- Password: password123

3. Giáo viên 2:

- Username: teacher
- Password: 123456

4. Sinh viên 1:

- Username: student_alice
- Password: password123

4. Sinh viên 2:

- Username: student_bob
- Password: password123

5. Sinh viên 3:

- Username: 20235760
- Password: 123456

## Mục lục

- [Giới thiệu](#giới-thiệu)
- [Kiến trúc hệ thống](#kiến-trúc-hệ-thống)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cài đặt và khởi chạy](#cài-đặt-và-khởi-chạy)
  - [Chạy trên Windows](#chạy-trên-windows)
  - [Chạy trên Linux](#chạy-trên-linux)
  - [Cấu hình kết nối qua mạng LAN](#cấu-hình-kết-nối-qua-mạng-lan)
  - [Chế độ phát triển giao diện](#chế-độ-phát-triển-giao-diện)
- [Tài khoản khởi tạo](#tài-khoản-khởi-tạo)
- [Phân công công việc](#phân-công-công-việc)
- [Chi tiết nghiệp vụ và luồng sử dụng](#chi-tiết-nghiệp-vụ-và-luồng-sử-dụng)
  - [Người chưa đăng nhập](#người-chưa-đăng-nhập)
  - [Học sinh và Sinh viên](#học-sinh-và-sinh-viên)
  - [Giáo viên](#giáo-viên)
  - [Các quy trình tự động của hệ thống](#các-quy-trình-tự-động-của-hệ-thống)
  - [Lưu ý nghiệp vụ thực tế](#lưu-ý-nghiệp-vụ-thực-tế)
- [Tài liệu liên quan](#tài-liệu-liên-quan)

## Giới thiệu

`mooc-clone` phục vụ tổ chức thi trắc nghiệm trực tuyến theo phòng thi (có giám sát thời gian thực và tính giờ) và phòng luyện tập do giáo viên tạo. Hệ thống **không chứa dữ liệu mẫu (mock data)** ngoài tài khoản quản trị khởi tạo duy nhất — mọi môn học, ngân hàng đề, câu hỏi, phòng thi và danh sách sinh viên đều do người dùng tạo thực tế trên SQLite3.

Hệ thống phân chia **2 vai trò chính** sau khi đăng nhập:

- **Học sinh / Sinh viên (`STUDENT`):** tự đăng ký tài khoản hoặc dùng tài khoản do giáo viên cấp; vào phòng chờ, làm bài thi chính thức có đếm ngược theo máy chủ và chống mất bài khi ngắt mạng, xem kết quả và đáp án chi tiết, luyện tập không giới hạn thời gian/số lượt trong phòng do giáo viên giao, xem lịch sử làm bài, cập nhật hồ sơ và đổi mật khẩu.
- **Giáo viên (`TEACHER`):** quản lý môn học, ngân hàng câu hỏi (nhập tay hoặc Excel `.xlsx`), tạo và điều phối phòng thi (công khai hoặc riêng tư, thi chính thức hoặc luyện tập), quản lý và phân công sinh viên, mở/đóng phòng thi, giám sát tiến độ và cảnh báo rời cửa sổ thi trực tiếp, xem bảng điểm, xuất kết quả và xuất nhật ký phòng thi ra Excel (`.xlsx`).

Toàn bộ dữ liệu trao đổi giữa máy khách và máy chủ đi qua giao thức TCP tự thiết kế:

- **Đóng khung gói tin (Framing):** 4 byte độ dài Big-Endian (`uint32_t`) đi kèm payload JSON UTF-8 xử lý bằng thư viện **Jansson** (`msg`, `seq`, `data`), chống dính/cắt gói TCP.
- **Đầu Server (`server/`):** thuần C11 đa luồng (`pthread` theo từng client + thread nền 1 giây tự động thu bài khi hết giờ), lưu trữ bằng SQLite3 chế độ WAL, băm mật khẩu SHA-256 kèm salt ngẫu nhiên, liên kết `-lsqlite3 -ljansson -pthread`.
- **Đầu Client (`client/`):** giao diện Desktop Electron + React 19 + TypeScript + Vite giao tiếp qua IPC và `stdin`/`stdout` (`RPC` <-> `READY`/`RES`/`PUSH`) với tiến trình `client/native/` thuần C11 (dùng `select()` đơn luồng, liên kết `-ljansson`).

## Kiến trúc hệ thống

```mermaid
flowchart LR
    UI["React + Vite UI (dist/index.html)"]
    EL["Electron Main (client/electron/main.cjs)"]
    CN["Client Native C11 (select(), exam_client)"]
    SV["Server C11 (pthread + timer, exam_server)"]
    DB[("SQLite3 WAL (server/data/exam_system.db)")]

    UI <-->|"IPC (preload.cjs)"| EL
    EL <-->|"stdin/stdout (RPC, READY/RES/PUSH)"| CN
    CN <-->|"TCP Socket (4-byte BE + JSON)"| SV
    SV <-->|"Prepared Statements"| DB
```

**Công nghệ chính:**

| Thành phần    | Công nghệ                                                                                                                     |
| :------------ | :---------------------------------------------------------------------------------------------------------------------------- |
| Server        | C11 (`gcc`), POSIX Socket, `pthread`, SQLite3 WAL, Jansson JSON, OpenSSL `SHA256()` (`-lsqlite3 -ljansson -lcrypto -pthread`) |
| Client Native | C11 (`gcc`), POSIX Socket, `select()` đơn luồng, Jansson JSON (`-ljansson`)                                                   |
| Desktop UI    | Electron 45, React 19, TypeScript 5, Vite 5, Tailwind CSS v4, TanStack Query, Zustand, Excel (`read/write-excel-file`)        |

## Cấu trúc thư mục

```text
mooc-clone/
|-- Makefile                       # Điều phối build/test/clean cho 2 khối C (server & client/native)
|-- README.md                      # Tài liệu tổng quan, hướng dẫn khởi chạy và đặc tả nghiệp vụ
|-- CONVENTIONS.md                 # Quy chuẩn mã nguồn C11, Frontend/Electron, Markdown và Git
|-- AGENTS.md                      # Bản đồ kiến trúc, hợp đồng đồng bộ đa tầng và tiêu chí bàn giao
|-- PHAN_CONG_CONG_VIEC.md         # Phân công công việc chi tiết và ánh xạ file theo chức năng
|-- TONG_HOP_FILE_C_BACKEND.md     # Tổng hợp toàn bộ mã nguồn thuần C (Server & Client Native)
|-- docs/
|   `-- DATABASE_DESIGN.md         # Báo cáo thiết kế cơ sở dữ liệu SQLite3
|-- server/                        # Server thuần C11 + Jansson JSON + SQLite3
|   |-- Makefile                   # Biên dịch -> server/build/exam_server, unit_tests
|   |-- README.md                  # Hướng dẫn riêng cho server
|   |-- include/                   # 5 file header: auth.h, db.h, handlers.h, protocol.h, server.h
|   |-- sql/schema.sql             # Khởi tạo 12 bảng SQLite3 (v4) và tài khoản quản trị mặc định
|   |-- src/                       # Mã nguồn C theo 6 nhóm: core, auth, audit, bank, room, exam
|   |-- tests/test_server.c        # Unit test phía Server (15 suites, cô lập log tạm /tmp/)
|   |-- build/                     # [ignored] Sản phẩm biên dịch
|   |-- data/                      # [ignored *.db] exam_system.db (tự tạo khi chạy)
|   `-- logs/                      # [ignored] room_<roomId>.log và server.log (tự tạo khi chạy)
`-- client/                        # Ứng dụng Desktop Electron + React + Client Native C
    |-- package.json               # Script npm: desktop, desktop:open, build, dev, type-check
    |-- README.md                  # Hướng dẫn riêng cho client
    |-- electron/                  # main.cjs và preload.cjs (IPC + spawn exam_client)
    |-- templates/                 # Bộ 3 tệp Excel mẫu (.xlsx) tải trực tiếp từ Client + README.md
    |-- src/                       # Giao diện React + TypeScript
    |-- data/                      # [ignored] active_exam_session.json và logs/{student,teacher}/*.txt
    |-- dist/                      # [ignored] Bản build Vite (dist/index.html)
    `-- native/                    # Client Native thuần C (2 file .c + 1 .h, select() + Jansson)
        |-- Makefile               # Biên dịch -> client/native/build/exam_client, client_unit_tests
        |-- include/               # client.h (cấu hình SERVER_HOST, SERVER_PORT và prototype)
        |-- src/                   # main.c (select + JSON bridge), protocol.c (TCP + framing)
        |-- tests/                 # test_client_backend.c (2 suites)
        `-- build/                 # [ignored] Sản phẩm biên dịch
```

## Yêu cầu môi trường

- **Môi trường POSIX để biên dịch và chạy 2 binary C** (`server/build/exam_server` và `client/native/build/exam_client`):
  - Linux (Ubuntu/Debian) hoặc **Windows + WSL (Ubuntu)**.
  - Trình biên dịch `gcc`, `make`, thư viện `libsqlite3-dev`, `libjansson-dev`, và `libssl-dev` (OpenSSL `SHA256()`).
- **Môi trường chạy giao diện Desktop Electron:**
  - **Node.js >= 20** và **npm** (cài trên Windows nếu chạy Electron trên Windows, hoặc cài trên Linux nếu chạy thuần Linux).

## Cài đặt và khởi chạy

> **NOTE:**
>
> - Ứng dụng phải chạy qua **Electron Desktop** (`npm run desktop` hoặc `npm run desktop:open`). Không mở trực tiếp trên trình duyệt web thường vì luồng TCP đi qua cầu nối IPC `window.gatewayApi` của Electron tới binary `client/native/build/exam_client`.
> - **Bắt buộc khởi động Server C trước khi mở Client.** Nếu Server chưa bật, Electron sẽ hiển thị hộp thoại báo lỗi `"Không thể kết nối đến server"` và đóng ứng dụng.

### Chạy trên Windows

Trên Windows, phần mã nguồn C được biên dịch và chạy bằng **WSL (Ubuntu)**, còn cửa sổ Desktop Electron chạy trên **Windows (PowerShell/CMD)**. Khi chạy trên Windows, [client/electron/main.cjs](client/electron/main.cjs) tự động gọi `wsl` để khởi chạy `client/native/build/exam_client`.

#### Bước 1: Cài đặt phụ thuộc C và biên dịch trên WSL (Ubuntu)

Mở terminal **WSL (Ubuntu)**, di chuyển tới thư mục dự án (ví dụ `/mnt/c/<duong-dan-du-an>/mooc-clone`) và chạy:

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
make all
```

Lệnh `make all` ở thư mục gốc sẽ đồng thời biên dịch:

- `server/build/exam_server`
- `client/native/build/exam_client`

Chạy unit test cho cả hai khối C bằng:

```bash
make test
```

#### Bước 2: Khởi động Server C trên WSL (Ubuntu)

Luôn chạy server từ thư mục `server/` để nạp đúng đường dẫn tương đối `sql/schema.sql`, `data/exam_system.db` và `logs/server.log`:

```bash
cd server
make run
```

Server mặc định lắng nghe trên cổng `8080` và tự động khởi tạo `server/data/exam_system.db` từ [server/sql/schema.sql](server/sql/schema.sql). Để chạy ở cổng khác (ví dụ `18080`):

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

- Lệnh `npm run desktop` chạy `tsc && vite build` để tạo `client/dist/`, sau đó mở cửa sổ Electron kết nối tới `127.0.0.1:8080`.
- Những lần mở tiếp theo khi không sửa mã nguồn Frontend, có thể mở nhanh cửa sổ Electron (hoặc mở nhiều cửa sổ để thử đồng thời Giáo viên và Sinh viên) bằng:

```powershell
npm run desktop:open
```

### Chạy trên Linux

#### Bước 1: Cài phụ thuộc và biên dịch phần C

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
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

### Cấu hình kết nối qua mạng LAN

Mặc định, Client kết nối cố định tới `127.0.0.1:8080` (đã bỏ nút chọn/đổi máy chủ trên giao diện). Nếu cần chạy nhiều máy Client kết nối tới máy Server qua mạng LAN:

1. **Trên máy Server:** khởi động Server từ thư mục `server/` (`make run`, lắng nghe trên `0.0.0.0:8080`). Lấy địa chỉ IPv4 LAN (`hostname -I` trên Linux hoặc `ipconfig` trên Windows); nếu Server chạy trong WSL trên Windows, mở cổng trên Windows Firewall và cấu hình `netsh interface portproxy` tương ứng.
2. **Trên máy Client:** cập nhật hằng số `SERVER_HOST` và `SERVER_PORT` trong [client/native/include/client.h](client/native/include/client.h), biên dịch lại lớp Client Native (`make client-native` trên Linux/WSL), sau đó mở Electron bằng `npm run desktop:open`.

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

## Tài khoản khởi tạo

Khi khởi động Server lần đầu trên cơ sở dữ liệu trống, [server/sql/schema.sql](server/sql/schema.sql) chỉ nạp duy nhất một tài khoản quản trị:

| Vai trò   | Tên đăng nhập | Email              | Mật khẩu | Ghi chú                                         |
| :-------- | :------------ | :----------------- | :------- | :---------------------------------------------- |
| Giáo viên | `admin`       | `admin@mooc.local` | `admin`  | Tài khoản quản trị khởi tạo duy nhất trong CSDL |

Sau khi đăng nhập bằng `admin`, giáo viên tự tạo **Môn học**, **Ngân hàng câu hỏi**, nạp **Câu hỏi** (nhập tay hoặc Excel `.xlsx`), thêm **Sinh viên** và tạo **Phòng thi** mới. Sinh viên có thể tự tạo tài khoản qua màn hình `/register`.

## Phân công công việc

Toàn bộ nghiệp vụ hệ thống được chia cho **3 thành viên** theo nhóm chức năng. Xem bảng đầu việc chi tiết và ánh xạ từng file mã nguồn tại [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md).

| Thành viên         | Nhóm nghiệp vụ phụ trách                                                   | Phạm vi chính                                                                                                                                                                                    |
| :----------------- | :------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Người 1 — HƯNG** | Tài khoản, Phân quyền, Quản lý sinh viên, Nhật ký & Lịch sử làm bài        | Đăng ký/đăng nhập/đăng xuất, phân quyền, hồ sơ & đổi mật khẩu SV, nhập/phân công/xóa SV (Excel `.xlsx`), nhật ký thi chính thức (6 sự kiện) & xuất Excel log, lịch sử làm bài của SV.            |
| **Người 2 — AN**   | Ngân hàng câu hỏi & Quản lý, Giám sát phòng thi của Giáo viên              | CRUD & nhân bản ngân hàng đề, CRUD & nhập câu hỏi (Excel `.xlsx`), tạo 1–20 phòng thi & cấu hình chế độ/số câu chia đều độ khó, soạn đề & mở phòng, giám sát realtime, bảng điểm & xuất Excel.   |
| **Người 3 — KIÊN** | Trải nghiệm vào phòng, Thi trực tiếp, Chấm điểm, Xem lại & Phòng Luyện tập | Danh sách phòng, phòng chờ realtime, làm bài thi chính thức (random đề đều độ khó, lưu file JSON chống mất mạng, đồng bộ đồng hồ), phòng Luyện tập, 3 dạng câu hỏi, chấm điểm tự động & xem lại. |

## Chi tiết nghiệp vụ và luồng sử dụng

### Người chưa đăng nhập

1. **Điều kiện khởi động ứng dụng và Đăng nhập**
   - Hệ thống kết nối tới một máy chủ cố định (`127.0.0.1:8080`).
   - **Bắt buộc máy chủ phải đang bật trước khi mở Client:** ngay lúc khởi động, ứng dụng tự kiểm tra kết nối tới máy chủ. Nếu máy chủ chưa bật, ứng dụng không mở vào màn hình sử dụng mà báo lỗi `"Không thể kết nối đến server"`. (Riêng trường hợp sinh viên đang làm bài trong phòng mà mất kết nối giữa chừng, đề đã được lưu trên máy nên vẫn làm bài bình thường cho tới khi kết nối lại).
   - Khi kết nối sẵn sàng, nhập **Tên đăng nhập hoặc Email** (không phân biệt chữ hoa/thường) và **Mật khẩu**.
   - **Logic kiểm tra:** không cho để trống thông tin; kiểm tra đúng mật khẩu và tài khoản phải ở trạng thái **Đang hoạt động** (tài khoản bị khóa sẽ bị từ chối). Đăng nhập thành công tự động đưa Giáo viên vào trang _Phòng thi_, Sinh viên vào trang _Khóa học của tôi_ (hoặc quay lại trang trước đó nếu hợp lệ với vai trò).
2. **Đăng ký tài khoản mới**
   - Dành cho **Học sinh / Sinh viên tự tạo tài khoản:** nhập Họ tên, Tên đăng nhập, Email, Mật khẩu (tối thiểu 6 ký tự) và Xác nhận mật khẩu khớp nhau.
   - **Logic kiểm tra:** Email phải có ký tự `@`; Tên đăng nhập và Email không được trùng với bất kỳ tài khoản nào đã tồn tại (không phân biệt hoa/thường). Tạo xong chuyển về màn hình Đăng nhập.
3. **Bảo vệ truy cập**
   - Mọi trang chức năng bên trong đều yêu cầu đăng nhập. Nếu truy cập trái phép hoặc vào nhầm khu vực của vai trò khác (ví dụ Sinh viên vào trang quản lý của Giáo viên), hệ thống tự đẩy về trang chủ của đúng vai trò hoặc màn hình Đăng nhập.

### Học sinh và Sinh viên

#### 1. Xem danh sách khóa học và phòng thi

- Hiển thị các phòng do giáo viên tạo kèm môn học, khoa, mã phòng, chế độ (**Thi chính thức** hoặc **Luyện tập**) và nhãn trạng thái (**Chờ mở**, **Đang thi**, **Đã đóng**).
- **Quy tắc hiển thị:**
  - Sinh viên nhìn thấy toàn bộ phòng **Công khai** (`PUBLIC`).
  - Đối với phòng **Riêng tư** (`PRIVATE`), **chỉ sinh viên đã được giáo viên phân công mới nhìn thấy**; người ngoài không thấy phòng đó.
- Nhấn vào phòng đang chờ/đang diễn ra sẽ vào **Phòng chờ**; nhấn vào phòng đã kết thúc sẽ chuyển tới trang **Lịch sử làm bài**.

#### 2. Phòng chờ thi

- Hiển thị tên kỳ thi, môn học, chế độ (**Thi chính thức** / **Luyện tập**), thời gian làm bài, trạng thái phòng và quy chế phòng thi.
- **Vào / Rời phòng chờ:**
  - Khi phòng ở trạng thái **Chờ thi**, sinh viên có thể bấm **Vào phòng chờ** hoặc **Rời phòng**.
  - Với phòng **Riêng tư**, nếu rời phòng chờ, sinh viên vẫn giữ nguyên quyền được phân công để có thể quay lại; nếu người chưa được phân công cố vào bằng mã phòng, hệ thống từ chối.
  - Nếu phòng đã đủ **sức chứa tối đa** hoặc **đã kết thúc**, hệ thống chặn không cho vào thêm.
- **Cập nhật tức thì:** phòng chờ tự cập nhật trạng thái định kỳ và phát thông báo ngay lập tức khi giáo viên bấm **Mở phòng thi**.

#### 3. Làm bài thi trực tuyến

- **Tự random đề đều độ khó và lưu đề trên máy sinh viên (làm bài xuyên suốt cả khi mất kết nối):**
  - Khi sinh viên vào phòng làm bài, hệ thống tự rút ngẫu nhiên bộ đề riêng cho từng thí sinh với **số lượng câu Dễ / Trung bình / Khó chia đều nhau** theo tổng số câu của đề, đồng thời trộn ngẫu nhiên thứ tự câu hỏi giữa các thí sinh.
  - Toàn bộ đề thi, đáp án đã chọn và trạng thái gắn cờ được lưu trực tiếp thành 1 file JSON trên ổ đĩa máy sinh viên (`client/data/active_exam_session.json`) khi chạy Electron (trình duyệt web thường dùng `localStorage`). Nếu đường truyền tới máy chủ bị ngắt giữa chừng, ứng dụng hiện banner nhắc nhở nhưng sinh viên **vẫn tiếp tục chọn đáp án, gắn cờ, trả lời câu điền khuyết và bấm nộp bài bình thường**; ngay khi máy chủ kết nối lại, mọi đáp án và yêu cầu nộp bài được **tự động đồng bộ lên máy chủ** để chấm điểm mà không làm mất bài.
  - Riêng với **phòng Thi chính thức**, máy chủ tự ghi log `OFFLINE` khi socket sinh viên ngắt kết nối lúc bài còn đang làm dở và tự ghi `ONLINE` khi sinh viên quay lại bài thi.
  - Nếu sinh viên tải lại trang hoặc thoát nhầm rồi mở lại (khi đã có mạng), hệ thống tự khôi phục đúng đề thi và đáp án cũ.
- **Sự khác biệt giữa phòng Thi chính thức và phòng Luyện tập:**
  - **Phòng Thi chính thức:** giới hạn thời gian theo phút của phòng, tính vi phạm rời cửa sổ thi, ẩn đáp án đúng trong lúc thi, ghi nhật ký chi tiết (`START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `SUBMIT_EXAM`), và **chỉ được làm 1 lần** (nộp xong vào lại sẽ chuyển thẳng sang trang kết quả).
  - **Phòng Luyện tập:** sinh viên không tự tạo phiên luyện tập tự do ngoài phòng mà tham gia phòng Luyện tập do giáo viên tạo/thêm vào; **không giới hạn thời gian**, không tính lỗi chuyển tab, **không ghi log hành vi sinh viên phía server** (vẫn lưu log cục bộ theo từng lượt tại `client/data/logs/student/`), được bấm nút `Xem đáp án` ngay trong khi làm bài, và sau khi nộp xong có thể quay lại hoặc bấm **Làm lại bài luyện tập** để làm **vô số lần**.
- **Đồng hồ đếm ngược chuẩn theo máy chủ:** thời gian còn lại tính dựa trên mốc giờ máy chủ, tránh sai lệch do đồng hồ máy cá nhân thí sinh.
- **Thao tác trong khi làm bài:**
  - Hỗ trợ 3 loại câu hỏi: **Một đáp án** (chọn A/B/C/D, có thể đổi trước khi nộp), **Nhiều đáp án** (tích chọn/bỏ tích nhiều phương án), **Điền đáp án** (nhập câu trả lời ngắn, bấm **Lưu đáp án** hoặc chuyển câu để tự lưu).
  - **Bảng điều hướng câu hỏi:** nhảy nhanh tới bất kỳ câu nào và đổi màu phân biệt: _Câu hiện tại_, _Chưa trả lời_, _Đã lưu tạm_, _Đã được máy chủ xác nhận_, _Đã gắn cờ xem lại_.
  - **Đánh dấu cờ (`Đánh dấu`):** đánh dấu câu phân vân để kiểm tra lại trước khi nộp, trạng thái cờ được lưu bền vững.
  - **Cảnh báo rời cửa sổ thi (chỉ áp dụng cho Thi chính thức):** nếu thí sinh chuyển tab hoặc thu nhỏ/rời cửa sổ thi, hệ thống hiển thị cảnh báo, ghi nhận số lần vi phạm và gửi báo động ngay tới màn hình giám sát của Giáo viên.
- **Quy tắc xem đáp án:** trong suốt bài **Thi chính thức**, đáp án đúng không được gửi về máy thí sinh (chỉ xem lại được sau khi nộp). Trong **Phòng Luyện tập**, thí sinh có nút **Xem đáp án / Ẩn đáp án** để kiểm tra ngay từng câu và vẫn xem lại toàn bộ đáp án sau khi nộp.
- **Nộp bài và kết thúc:**
  - **Nộp chủ động:** bấm **Nộp bài** -> hiện hộp thoại xác nhận số câu đã trả lời trên tổng số câu -> xác nhận để chấm điểm ngay.
  - **Nộp tự động:** khi đồng hồ về `00:00`, khi giáo viên bấm **Đóng phòng**, hoặc khi phòng thi hết giờ ở máy chủ, bài làm được tự động nộp và chấm điểm ngay lập tức.

#### 4. Quy tắc chấm điểm và xem lại bài thi

- **Cách chấm điểm tự động:**
  - **Một đáp án:** đúng khi khớp đáp án đúng duy nhất.
  - **Nhiều đáp án:** đúng khi chọn **đủ tất cả** đáp án đúng và **không chọn nhầm** bất kỳ đáp án sai nào.
  - **Điền đáp án:** đúng khi khớp đáp án chuẩn sau khi bỏ khoảng trắng dư ở hai đầu và không phân biệt chữ hoa/thường.
  - **Thang điểm:** quy đổi sang thang điểm **10** (làm tròn 2 chữ số thập phân) và tỷ lệ **%** số câu đúng.
- **Xem kết quả (`Số liệu bài làm`):** hiển thị thông tin thí sinh, điểm thang 10, tỷ lệ phần trăm, tổng số câu, số câu đã trả lời, số câu đúng và thời điểm nộp bài.
- **Xem lại đáp án chi tiết:** liệt kê từng câu hỏi kèm nhãn **Đúng / Sai / Bỏ trống**, đánh dấu lựa chọn của thí sinh và chỉ rõ đáp án chính xác cho câu sai hoặc bỏ trống.

#### 5. Quy tắc Phòng Luyện tập

- Sinh viên không tự tạo bài luyện tập riêng mà luyện tập trực tiếp trong các phòng chế độ **Luyện tập** do Giáo viên tạo và mở/phân công vào phòng.
- **Không giới hạn thời gian:** đồng hồ hiển thị _Không giới hạn_, hệ thống không tự thu bài vì hết giờ (trừ khi Giáo viên chủ động đóng phòng).
- **Làm lại vô số lần:** mỗi lần nộp bài xong, trên trang _Số liệu bài làm_ và _Xem lại đáp án_ đều có nút **Làm lại bài luyện tập** (hoặc quay lại phòng chờ bấm _Vào luyện tập_) để tạo lượt mới hoàn toàn.
- **Được xem đáp án và lưu log cục bộ theo từng lượt làm bài:** được xem đáp án ngay lúc làm qua nút **Xem đáp án**, đồng thời xem lại chi tiết sau khi nộp. Mọi lượt nộp đều lưu vào **Lịch sử làm bài** và ghi tệp nhật ký cục bộ riêng tại `client/data/logs/student/` (xem được ở tab **Nhật ký bài làm**); phía Server không ghi nhật ký hành vi sinh viên của phòng `PRACTICE` vào `server/logs/room_<roomId>.log`.

#### 6. Lịch sử làm bài

- Liệt kê danh sách các lần **Thi chính thức** và **Luyện tập** của bản thân (mã/chế độ, tên bài, môn học, thời gian nộp, số câu đúng, điểm thang 10 và trạng thái).
- Mỗi dòng có nút **Xem lại** để mở lại trang kết quả của lượt thi/luyện tập tương ứng.

#### 7. Hồ sơ cá nhân, đổi mật khẩu và đăng xuất

- Xem tên đăng nhập (cố định), mã tài khoản, vai trò, và cập nhật **Họ tên hiển thị**, **Email** (phải có `@` và không trùng email người khác).
- Đổi mật khẩu: nhập đúng mật khẩu hiện tại, mật khẩu mới tối thiểu 6 ký tự và khớp xác nhận.
- Đăng xuất: thu hồi phiên làm việc hiện tại, xóa dữ liệu bài làm tạm trên máy và quay về màn hình Đăng nhập.

### Giáo viên

#### 1. Quản lý Ngân hàng câu hỏi và Câu hỏi

- **Quản lý bộ câu hỏi (Ngân hàng):**
  - Xem danh sách bộ đề (lọc theo môn học), kèm nhãn `tags` và số câu hỏi đang hoạt động.
  - **Tạo bộ mới:** nhập tên bộ, chọn môn học, mô tả, các nhãn tags (cách nhau bởi dấu phẩy).
  - **Sửa thông tin bộ đề:** đổi trực tiếp **Tên bộ đề** và **Tên môn học** ngay trong trang chi tiết bộ đề.
  - **Nhân bản bộ đề:** tạo bản sao `<Tên gốc> (bản sao)` và sao chép toàn bộ câu hỏi cùng phương án bên trong để tái sử dụng cho kỳ/lớp khác.
  - **Xóa bộ đề:** gỡ bỏ bộ đề và chuyển các câu hỏi bên trong sang trạng thái lưu trữ để không ảnh hưởng lịch sử điểm các bài đã thi trước đó.
- **Quản lý câu hỏi trong từng bộ đề:**
  - Tìm kiếm theo từ khóa (tìm cả trong nội dung câu hỏi, chủ đề, độ khó và nội dung đáp án) và lọc kết hợp theo **Độ khó** + **Chủ đề**.
  - **Thêm / Sửa từng câu hỏi:** chọn loại (_Trắc nghiệm 1 đáp án_, _Nhiều đáp án_, hoặc _Điền khuyết_ — khi ở loại 1 đáp án mà tích từ 2 đáp án đúng trở lên, hệ thống tự chuyển sang _Nhiều đáp án_); chọn độ khó (`Dễ / Trung bình / Khó`) và gắn một hoặc nhiều **Chủ đề**; nhập nội dung câu hỏi và các phương án trả lời (bắt buộc có ít nhất 1 đáp án đúng).
  - **Xóa câu hỏi:** đưa câu hỏi vào trạng thái lưu trữ (không xuất hiện ở đề thi mới nhưng vẫn bảo toàn cho các bài đã chấm trước đây).
  - **Nạp câu hỏi hàng loạt bằng Excel (`.xlsx`):** hỗ trợ nút **Tải file Excel mẫu** (`mau-nhap-cau-hoi.xlsx`) gồm các cột `Nội dung câu hỏi, Đáp án A, Đáp án B, Đáp án C, Đáp án D, Đáp án đúng, Độ khó, Chủ đề` (hỗ trợ tiếng Việt có dấu, nhiều đáp án đúng `"A,B"`, điền khuyết). Chọn file `.xlsx` để xem trước toàn bộ danh sách phân tích trong bảng trước khi bấm xác nhận nạp; **không chấp nhận file `.csv`**.

#### 2. Quản lý Sinh viên và Phân công vào phòng thi

- **Đăng ký sinh viên (toàn hệ thống):**
  - Xem danh sách toàn bộ tài khoản sinh viên hiện có.
  - **Thêm từng sinh viên** hoặc **Nhập hàng loạt bằng Excel (`.xlsx`)** (có nút **Tải file Excel mẫu** `mau-nhap-sinh-vien.xlsx` gồm cột `MSSV / Tên đăng nhập, Họ và tên, Email`; **không chấp nhận file `.csv`**).
  - **Kiểm tra bắt buộc và mật khẩu tạm:** mỗi dòng (thêm tay hoặc Excel `.xlsx`) bắt buộc đủ cả 3 cột `MSSV / Tên đăng nhập`, `Họ và tên` và `Email` hợp lệ có `@` — dòng thiếu/sai báo lỗi ngay để sửa lại. Tài khoản mới được hệ thống **tự sinh mật khẩu tạm ngẫu nhiên (8 ký tự)** và hiển thị ngay trên danh sách để giáo viên gửi cho sinh viên (mật khẩu tạm tự xóa sau khi sinh viên tự đổi mật khẩu). Các dòng trùng tên đăng nhập hoặc email sẽ tự bỏ qua và báo rõ số lượng tạo mới / bỏ qua.
- **Phân sinh viên vào từng phòng thi:**
  - Tìm kiếm sinh viên theo tên hoặc MSSV, tích chọn danh sách được phép thi trong phòng rồi bấm **Lưu danh sách đã chọn**.
  - Hỗ trợ **Nhập nhanh từ Excel (`.xlsx`) riêng cho phòng** (kèm nút **Tải file Excel mẫu** `mau-phan-cong-sinh-vien.xlsx`, không chấp nhận `.csv`): sinh viên chưa có tài khoản được tự tạo mới rồi gắn thẳng vào phòng; sinh viên đã có tài khoản được giữ nguyên và gán thêm vào phòng.
  - Có nút **Xóa sinh viên** khỏi hệ thống nếu tạo nhầm.

#### 3. Tạo, chỉnh sửa và quản lý Phòng thi

- **Danh sách phòng thi:** lọc theo trạng thái (_Tất cả_, _Chờ thi_, _Đang thi_, _Đã kết thúc_) và tìm kiếm theo tên phòng, mã phòng hoặc tên giáo viên tạo phòng.
- **Tạo phòng thi mới** (hỗ trợ tạo 1 phòng hoặc **tạo hàng loạt 1–20 phòng cùng lúc**, tự đánh mã `MÃ-01`, `MÃ-02`, ...):
  - Cấu hình: Tên phòng, Mã phòng (tối đa 12 ký tự), Môn thi, Ngân hàng câu hỏi, Số câu hỏi mỗi đề (`1–64`), Chế độ (**Thi chính thức** / **Luyện tập**), Quyền truy cập (**Công khai** / **Riêng tư chỉ SV được gán**), Sức chứa (`>= 1`), Thời lượng làm bài (với **Thi chính thức**: `1–120` phút ở giao diện, `60–7200` giây ở máy chủ; với **Luyện tập**: tự động là **Không giới hạn thời gian**).
  - Giáo viên bắt buộc chọn **Số câu hỏi mỗi đề** (`1–64`): hệ thống tự chia đều thành số câu Dễ / Trung bình / Khó bằng nhau (chênh tối đa 1 câu nếu tổng không chia hết cho 3) và tự động random bộ đề riêng cho từng thí sinh khi vào thi. Nếu bỏ trống hoặc nhập sai chế độ (`EXAM`/`PRACTICE`), sai quyền truy cập (`PUBLIC`/`PRIVATE`) hoặc số phòng ngoài `1–20`, máy chủ báo lỗi trực tiếp để nhập lại.
  - Tạo xong tự động chuyển sang bước phân công sinh viên.
- **Chỉnh sửa và xóa phòng thi:** có thể sửa mọi cấu hình (trừ Mã phòng cố định); có thể xóa phòng khi phòng đang **Chờ thi** hoặc **Đã kết thúc**.

#### 4. Soạn đề gắn phòng và Mở phòng thi

- Tại trang **Sửa đề** của phòng đang **Chờ thi**: xem danh sách câu hỏi phù hợp với chủ đề của phòng, bấm thêm nhanh câu hỏi mới hoặc xóa câu hỏi khỏi kho đề.
- Bấm **Mở phòng thi**: phòng chuyển ngay từ **Chờ thi** sang **Đang thi**, bắt đầu tính mốc thời gian kết thúc, gửi thông báo tức thì tới toàn bộ màn hình thí sinh và chuyển giáo viên sang giao diện **Giám sát phòng thi**.

#### 5. Giám sát phòng thi theo thời gian thực và Kết thúc phòng

- **Theo dõi trực tiếp:**
  - Hiển thị 3 thẻ tổng hợp: Số thí sinh tham gia, Tổng số câu hỏi đề thi, Thời gian làm bài còn lại.
  - Bảng danh sách từng thí sinh cập nhật trực tiếp mỗi khi có thí sinh **Vào/Rời phòng**, **Thay đổi đáp án** (`số câu đã làm / tổng câu`), **Nộp bài** (hiện điểm ngay), hoặc **Chuyển tab / Rời cửa sổ thi** (hiển thị số lần vi phạm màu đỏ và bật thông báo cảnh báo tức thì cho giáo viên).
- **Đóng phòng sớm (`Đóng phòng`):** giáo viên có thể kết thúc phòng thi bất kỳ lúc nào (có hộp thoại xác nhận). Khi đóng, toàn bộ bài đang làm dở của mọi thí sinh đều bị **thu bài và chấm điểm tức thì**.

#### 6. Xem bảng điểm phòng thi và Xuất Excel

- Hiển thị **4 chỉ số KPI tổng kết phòng thi:**
  1. **Đã nộp bài** (`số người đã nộp / tổng thí sinh`).
  2. **Điểm trung bình** (trên những bài đã nộp).
  3. **Điểm cao nhất**.
  4. **Tỷ lệ đạt** (`%` thí sinh có điểm `>= 5.0`).
- Bảng điểm chi tiết từng thí sinh (tài khoản, họ tên, trạng thái nộp, số câu đúng/tổng số câu, điểm thang 10, thời điểm nộp).
- Bấm **Xuất Excel (.xlsx)** để tải xuống trực tiếp file `ket-qua-<MãPhòng>.xlsx` chuẩn Excel (không xuất CSV).

#### 7. Nhật ký phòng thi, Hệ thống Log 3 nơi và Hồ sơ giáo viên

- **Định dạng nhật ký thống nhất (thuần tệp `.log`/`.txt`, đã loại bỏ bảng `audit_logs` khỏi SQLite):**
  - **Trên đĩa (ISO-8601 UTC):** `[YYYY-MM-DDTHH:mm:ssZ] [ACTION] <actor> | <ip:port hoặc CLIENT> | <detail>`.
  - **Trên giao diện (Teacher & Student):** tự quy đổi sang giờ Việt Nam `UTC+7` (`[YYYY-MM-DD HH:mm:ss]`) theo thứ tự mới nhất trên cùng.
- **3 vị trí lưu log theo vai trò:**
  1. **Server (`server/logs/`):** tách theo từng phòng tại `server/logs/room_<roomId>.log` (và `server/logs/server.log` cho sự kiện chung ngoài phòng). Ghi đầy đủ hành vi quản trị phòng của Giáo viên (`ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`) cho mọi phòng, và toàn bộ hành vi giám sát Sinh viên của phòng `EXAM` (`JOIN_ROOM`, `LEAVE_ROOM`, `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `HEARTBEAT_TIMEOUT`, `SUBMIT_EXAM`, `FORCE_SUBMIT`, `AUTO_ZERO`). Không ghi thao tác ngân hàng câu hỏi/đề mẫu ngoài phòng hay hành vi sinh viên của phòng `PRACTICE`.
  2. **Client Teacher (`client/data/logs/teacher/room-<roomId>.txt`):** mỗi phòng thi 1 file riêng, tự đồng bộ nền trọn bộ log phòng (hành vi Giáo viên + hành vi Sinh viên) ngay sau mỗi thao tác quản trị phòng và khi mở tab **Nhật ký phòng thi** (không trùng dòng).
  3. **Client Student (`client/data/logs/student/<username>_room-<roomId>_attempt-<attemptId>_<startedAt>.txt`):** mỗi lượt làm bài (cả `EXAM` lẫn `PRACTICE`) tạo 1 file mới riêng biệt lưu vết thao tác, hàng đợi offline, đồng bộ lại và nộp bài.
- **Tab Nhật ký phòng thi (trong màn hình Giám sát):** tải tăng dần theo byte offset từ `server/logs/room_<roomId>.log`, hỗ trợ lọc theo nhóm (gồm cả `Quản trị phòng thi (Giáo viên)`) + từ khóa và tải tệp `.txt` (`log-phong-<roomId>.txt`).
- **Hồ sơ cá nhân:** giáo viên xem và cập nhật Họ tên hiển thị, Email; thực hiện Đăng xuất.

### Các quy trình tự động của hệ thống

1. **Tự động đóng phòng và thu bài khi hết giờ:**
   - Mỗi giây hệ thống kiểm tra tất cả các phòng đang **Đang diễn ra**; hễ phòng nào chạm tới mốc thời gian kết thúc, hệ thống tự chuyển phòng sang **Đã kết thúc**, thu và chấm toàn bộ bài làm đang dở, và phát lệnh ép nộp bài tới các máy thí sinh đang mở.
   - Ngoài ra, bất kỳ thao tác xem danh sách/chi tiết/vào phòng nào cũng tự kiểm tra lại hạn giờ của phòng để đảm bảo không bao giờ thi quá giờ quy định.
2. **Bảo mật thông tin và chống gian lận:**
   - Mật khẩu người dùng không lưu dạng chữ thuần mà được trộn thêm chuỗi muối ngẫu nhiên riêng cho từng tài khoản trước khi băm SHA-256 một chiều.
   - Đáp án đúng của câu hỏi chỉ được gửi về phía thí sinh sau khi bài làm đã ở trạng thái đã nộp (với Thi chính thức).
   - Khi sinh viên gửi đáp án phút chót sát giờ đóng phòng, hệ thống cho phép khoảng ân hạn 2 giây đường truyền trước khi khóa hoàn toàn quyền chỉnh sửa bài thi.

### Lưu ý nghiệp vụ thực tế

1. **Bắt đầu làm bài ở phòng chờ:** giáo viên cần thống nhất giờ bấm **Mở phòng thi** tại mục _Sửa đề_ để kích hoạt đồng hồ đếm ngược chung cho phòng và gửi thông báo tới phòng chờ (hiện hệ thống chỉ chặn bắt đầu làm bài khi phòng đã **Kết thúc** hoặc **Hủy**; mốc giờ mở/đóng dự kiến mang tính thông tin hiển thị cho phòng).
2. **Chỉnh sửa câu hỏi nhanh trong phòng vs Ngân hàng đề:** mục _Sửa đề_ trong phòng thi phù hợp để thêm câu hỏi mới hoặc xóa câu cũ trước giờ thi; khi cần sửa nội dung/đáp án của một câu đã có sẵn mà không tạo bản mới, giáo viên thao tác trong mục **Ngân hàng câu hỏi**.
3. **Đổi mật khẩu và xóa sinh viên:** màn hình Hồ sơ chỉ hiển thị mục đổi mật khẩu đối với tài khoản **Sinh viên** (tài khoản Giáo viên chỉ sửa Họ tên và Email trên giao diện). Nút xóa tài khoản sinh viên nằm trong mục **Phân SV** của phòng thi.
4. **Xem lại chi tiết đáp án:** cả bài **Thi chính thức** lẫn bài trong **Phòng Luyện tập** sau khi nộp đều mở được trang **Số liệu bài làm** và **Xem lại đáp án** chi tiết từng câu (nút **Xem lại** trong mục _Lịch sử làm bài_ cũng dẫn thẳng tới đây).

## Tài liệu liên quan

- [server/README.md](server/README.md) — Cấu trúc, phụ thuộc và các lệnh biên dịch/chạy/test cho Server C.
- [client/README.md](client/README.md) — Cấu trúc và quy trình build/chạy cho Client Desktop Electron và Client Native C.
- [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) — Báo cáo thiết kế cơ sở dữ liệu SQLite3.
- [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) — Phân công công việc chi tiết theo thành viên và ánh xạ file theo chức năng.
- [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md) — Tổng hợp toàn bộ mã nguồn thuần C ở cả Server và Client Native phục vụ học tập và bảo vệ đồ án.
- [CONVENTIONS.md](CONVENTIONS.md) — Quy chuẩn mã nguồn C11, Frontend/Electron, Markdown và Git/Commit thống nhất toàn dự án.
- [AGENTS.md](AGENTS.md) — Bản đồ kiến trúc, quy tắc đồng bộ đa tầng và tiêu chí bàn giao cho lập trình viên và AI Agent.
