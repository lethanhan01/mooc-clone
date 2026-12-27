# Hệ thống Thi Trắc Nghiệm Trực Tuyến (`mooc-clone`)

Tài liệu mô tả **đầy đủ toàn bộ chức năng, quy tắc nghiệp vụ, luồng hoạt động và bảng phân công công việc theo từng người** dưới góc nhìn người dùng cuối (Khách, Học sinh/Sinh viên, Giáo viên), giúp người sử dụng và người kiểm tra dễ dàng nắm bắt cách hệ thống vận hành từ lúc đăng nhập tới khi chấm điểm và thống kê kết quả.

---

## 1. Giới thiệu chung & Tài khoản khởi tạo

Hệ thống phục vụ tổ chức thi trắc nghiệm trực tuyến theo phòng thi (có giám sát và tính giờ) và phòng luyện tập do giáo viên tạo. Khi khởi chạy mặc định trên CSDL trống, hệ thống tự khởi tạo schema SQLite3 cùng tài khoản quản trị duy nhất `admin` / `admin` để người dùng tự tạo môn học, ngân hàng đề, câu hỏi, phòng thi và danh sách sinh viên *(ngoài ra repo có sẵn lệnh `make seed` trong `server/` để nạp nhanh dữ liệu mẫu phục vụ kiểm thử/demo)*. Hệ thống phân chia **2 vai trò chính** sau khi đăng nhập:

1. **Học sinh / Sinh viên**: Tự đăng ký tài khoản hoặc dùng tài khoản do giáo viên cấp; vào phòng thi, làm bài thi trực tuyến có đếm ngược thời gian, xem kết quả và đáp án chi tiết, luyện tập trong phòng do giáo viên giao, xem lịch sử làm bài, quản lý hồ sơ và đổi mật khẩu.
2. **Giáo viên**: Thêm môn học, quản lý ngân hàng câu hỏi (nhập tay hoặc Excel `.xlsx`), tạo & điều phối phòng thi (công khai hoặc riêng tư), quản lý & phân công danh sách sinh viên, mở/đóng phòng thi, giám sát tiến độ & cảnh báo gian lận trực tiếp, xem bảng điểm, xuất kết quả và xuất log phòng thi ra Excel (`.xlsx`).

### Tài khoản giáo viên khởi tạo mặc định (khi mở CSDL trống lần đầu)

| Vai trò | Tên đăng nhập | Mật khẩu | Ghi chú |
| :--- | :--- | :--- | :--- |
| **Giáo viên** | `admin` | `admin` | Tài khoản quản trị khởi tạo duy nhất trong CSDL |

Sau khi đăng nhập bằng `admin`, giáo viên tự tạo **Môn học** (`Thêm môn học` / `Thêm môn`), **Ngân hàng câu hỏi**, nạp **Câu hỏi** (tay hoặc Excel `.xlsx`), nhập **Sinh viên** và tạo **Phòng thi** mới. Sinh viên có thể tự tạo tài khoản qua màn hình `/register`.

---

## 2. Hướng dẫn cài đặt & chạy dự án

Dự án gồm **2 thành phần C11** (`server/` và cầu nối TCP `client/native/`) biên dịch và chạy trên **Linux / WSL2 Ubuntu**, kết hợp với **giao diện Desktop Electron + React** (`client/`) chạy trên **Windows** (hoặc Linux). Trên Windows, Electron tự động gọi binary `client/native/build/exam_client` thông qua `wsl`.

Xem thêm chi tiết cấu trúc và tùy chọn nâng cao tại [Makefile](Makefile), [server/README.md](server/README.md) và [client/README.md](client/README.md).

### 2.1. Yêu cầu môi trường & cài đặt phụ thuộc (chỉ làm lần đầu)

- **Windows + WSL2 (Ubuntu)** *(môi trường chính)*:
  - Đã cài **WSL2 (Ubuntu)** để biên dịch và chạy Server C + Client Native C.
  - Đã cài **Node.js (>= 18) & npm** trên Windows để chạy ứng dụng Electron Desktop.
- **Linux thuần**: cài chung các gói C và Node.js trực tiếp trên cùng hệ điều hành; mọi lệnh WSL bên dưới chạy trực tiếp trong terminal Linux.

**Bước 1 — Cài thư viện C trong WSL2 (Ubuntu) hoặc Linux:**

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
```

*(Nếu muốn chạy `make seed` bằng CLI `sqlite3` thay vì fallback `python3`, có thể cài thêm `sqlite3`.)*

**Bước 2 — Cài gói Node.js cho Client Desktop (PowerShell trên Windows hoặc terminal Linux):**

```powershell
cd client
npm install
```

### 2.2. Biên dịch & chạy dự án (Local)

**Bước 1 — Biên dịch Server C và Client Native C (trong WSL2 / Linux, tại thư mục gốc repo):**

```bash
make
```

- Lệnh `make` ở gốc gọi lần lượt `make -C server all` (tạo `server/build/exam_server`) và `make -C client/native all` (tạo `client/native/build/exam_client`).
- **NOTE**: Cần chạy lại `make` (hoặc riêng `make server` / `make client-native`) sau mỗi lần `git pull` hoặc chỉnh sửa mã nguồn C. Nếu `client/native/build/exam_client` cũ hơn mã nguồn, Electron sẽ tiếp tục chạy binary cũ.

**Bước 2 — Khởi chạy Server C (trong WSL2 / Linux):**

```bash
cd server
make run
```

- Server mặc định lắng nghe tại `0.0.0.0:8080` (tự tạo `server/data/exam_system.db` và `server/logs/` nếu chưa có).
- Để chạy ở cổng khác (ví dụ `18080`):

```bash
cd server
./build/exam_server 18080
```

- Giữ nguyên terminal Server đang chạy.

**Bước 3 — Build giao diện React & khởi chạy Client Electron Desktop (mở terminal mới — PowerShell trên Windows hoặc terminal Linux):**

```powershell
cd client
npm run build
npm run desktop:open
```

- Hoặc chạy gộp hai lệnh trên bằng `npm run desktop` (`tsc && vite build` rồi mở Electron).
- Sau khi đã có `client/dist/`, có thể chạy `npm run desktop:open` nhiều lần trên các terminal khác nhau để mở đồng thời nhiều cửa sổ (ví dụ 1 Giáo viên + nhiều Sinh viên); từ cửa sổ thứ 2 trở đi Electron tự tách thư mục `userData` riêng để tránh xung đột cache Windows.
- `npm run dev`: chỉ chạy Vite dev server trên trình duyệt để phát triển giao diện UI (không qua cầu nối Electron IPC -> `exam_client`).

### 2.3. Kết nối nhiều máy trong mạng LAN (Windows + WSL2)

Server C đã lắng nghe sẵn trên `0.0.0.0:8080`. Khi Server chạy trong **WSL2 trên Windows** và cần cho các máy Client khác trong cùng mạng LAN kết nối vào:

1. **Lấy IPv4 LAN của máy chủ Windows**: chạy `ipconfig` trong PowerShell và lấy địa chỉ `IPv4 Address` (ví dụ `192.168.1.10`).
2. **Chuyển tiếp cổng `8080` vào WSL2** (chọn 1 trong 2 cách):
   - **Windows 11 22H2+ (khuyên dùng)**: bật `networkingMode=mirrored` trong file `.wslconfig` ở thư mục người dùng Windows (`%USERPROFILE%\.wslconfig`), chạy `wsl --shutdown` rồi bật lại server.
   - **WSL2 NAT mặc định**: lấy IP nội bộ bằng `hostname -I` trong WSL rồi chạy PowerShell quyền Administrator:
     ```powershell
     netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8080 connectaddress=<WSL_IP> connectport=8080
     ```
3. **Mở cổng TCP `8080` trên Windows Defender Firewall** (PowerShell quyền Administrator):
   ```powershell
   New-NetFirewallRule -DisplayName "MOOC Exam Server 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
   ```
4. **Trỏ Client tới máy chủ LAN**:
   - Mở Electron trên máy Client, nhập `<IP_LAN_SERVER>` và cổng `8080` ở màn hình kết nối hoặc bấm **Đổi máy chủ** tại trang Đăng nhập (cấu hình được lưu vào `client/data/server_config.json`).
   - Hoặc truyền trực tiếp lúc khởi chạy bằng biến môi trường `EXAM_SERVER_HOST` / `EXAM_SERVER_PORT` hoặc cờ `--server-host=` / `--server-port=`.

Chi tiết cấu hình WSL2/LAN xem thêm tại [server/README.md](server/README.md).

### 2.4. Khởi tạo & reset cơ sở dữ liệu (SQLite3)

- **Chạy CSDL trống mặc định (`admin` / `admin`)**: khi chạy `cd server && make run` mà chưa có file DB, server tự nạp [server/sql/schema.sql](server/sql/schema.sql) và tạo duy nhất tài khoản giáo viên `admin` / `admin`.
- **Reset sạch về CSDL trống**: dừng server, xóa các tệp DB hiện tại rồi chạy lại `make run`:
  ```bash
  rm -f server/data/exam_system.db server/data/exam_system.db-wal server/data/exam_system.db-shm
  ```
- **Nạp dữ liệu mẫu cho môi trường dev/demo (tùy chọn)**:
  ```bash
  cd server
  make seed
  ```
  **WARN**: `make seed` sẽ xóa toàn bộ dữ liệu hiện có trong `server/data/exam_system.db` và nạp lại schema + dữ liệu mẫu từ [server/sql/seed.sql](server/sql/seed.sql) (tài khoản demo, học kỳ, môn học/ngân hàng và 25 câu hỏi mẫu).

### 2.5. Chạy bộ kiểm thử & kiểm tra kiểu

- **Unit test phần C (Server + Client Native)** — chạy trong WSL2 / Linux tại thư mục gốc:
  ```bash
  make test
  ```
  *(Hoặc chạy riêng từng phần: `make test-server`, `make test-client`.)*
- **Kiểm tra TypeScript & Unit test phần Client** — chạy trong thư mục `client/`:
  ```powershell
  cd client
  npm run type-check
  npx vitest run
  ```

### 2.6. Xử lý lỗi thường gặp (Troubleshooting)

| Triệu chứng / Lỗi | Nguyên nhân phổ biến | Cách khắc phục |
| :--- | :--- | :--- |
| Electron báo thiếu `exam_client` hoặc không kết nối được dù server đang chạy | Chưa biên dịch `client/native/build/exam_client` | Vào WSL chạy `make client-native` (hoặc `make` ở gốc repo) rồi mở lại `npm run desktop`. |
| Server báo `bind: Address already in use` | Cổng `8080` đang có tiến trình `exam_server` cũ chiếm dụng | Tắt tiến trình cũ (`pkill exam_server` hoặc kiểm tra bằng `ss -tulpn \| grep 8080`), hoặc chạy server ở cổng khác (`./build/exam_server 18080`). |
| Trên Windows, Electron không spawn được `exam_client` qua WSL | Chưa cài WSL2 mặc định hoặc distro mặc định chưa cài `libjansson-dev` | Kiểm tra `wsl --status` trong PowerShell; đảm bảo distro WSL mặc định là Ubuntu đã cài `libjansson-dev` và đã build `client/native/build/exam_client`. |
| Máy cùng mạng LAN không kết nối được tới Server trong WSL2 | Chưa mở Windows Firewall cổng `8080`, hoặc đổi IP WSL2 ở chế độ NAT sau khi reboot | Kiểm tra lại rule Firewall cổng `8080`, cấu hình `networkingMode=mirrored` hoặc cập nhật lại lệnh `netsh interface portproxy` với `hostname -I` mới nhất. |
| Muốn biên dịch sạch lại toàn bộ phần C sau khi đổi header/môi trường | File `.o` cũ trong `build/` | Chạy `make clean && make` trong WSL2 / Linux tại thư mục gốc repo (không ảnh hưởng dữ liệu trong `server/data/`). |

---

## 3. Phân công công việc theo người

Toàn bộ nghiệp vụ hệ thống được chia đều cho **3 thành viên** theo từng nhóm chức năng rõ ràng:

| Thành viên | Nhóm nghiệp vụ phụ trách | Các đầu việc & chức năng cụ thể |
| :--- | :--- | :--- |
| **Người 1 — HƯNG (9,5đ)** | **Vào/ra socket (2đ) + Tài khoản, Phân quyền, Quản lý sinh viên, Nhật ký & Lịch sử làm bài** | 1. **Cơ chế vào/ra socket trên server & client (2,0đ)**: socket TCP đa luồng `pthread` trên server, `timer_thread` 1s, quản lý phiên & khóa mutex/broadcast, xử lý rớt mạng; tiến trình C client đơn luồng `select()` tự reconnect 2s và cầu nối Electron `stdin`/`stdout`.<br>2. Đăng ký tài khoản sinh viên, đăng nhập & đăng xuất.<br>3. Phân quyền truy cập theo vai trò Giáo viên / Sinh viên.<br>4. Xem, chỉnh sửa hồ sơ cá nhân & đổi mật khẩu (dành cho Sinh viên).<br>5. Thêm sinh viên thủ công & nhập hàng loạt từ **Excel (`.xlsx`)** (cấm CSV, có file mẫu, tự sinh mật khẩu tạm).<br>6. Phân công / gỡ sinh viên vào phòng thi riêng tư (chọn danh sách hoặc nhập `.xlsx`) và xóa tài khoản sinh viên.<br>7. Nhật ký thuần tệp (`room_<id>.log` / `server.log`, giờ `UTC+7`, đọc tăng dần theo byte offset, chống trùng `event_id`, presence/heartbeat, tải `.txt`).<br>8. Xem danh sách lịch sử thi/luyện tập của Sinh viên và mở lại kết quả từng lần làm bài. |
| **Người 2 — AN (9,5đ)** | **Database SQLite3 v5 (2đ) + Học vụ, Ngân hàng câu hỏi & Quản lý, Giám sát phòng thi của Giáo viên** | 1. **Thiết kế & quản lý cơ sở dữ liệu (2,0đ)**: schema SQLite3 WAL v5 (11 bảng, 9 index, 1 trigger, `PRAGMA user_version = 5`), bộ helper prepared-statement, xử lý thời gian ISO UTC, `round2()` và dữ liệu mẫu `seed.sql`.<br>2. Quản lý Học kỳ, Môn học & Ngân hàng câu hỏi (quan hệ 1 môn — 1 ngân hàng).<br>3. Tạo, sửa (Clone-on-Edit), xóa câu hỏi 1 hoặc nhiều đáp án đúng, gắn độ khó & chủ đề, tìm lọc và nhập hàng loạt từ **Excel (`.xlsx`)** (cấm CSV).<br>4. Tạo, chỉnh sửa, tìm kiếm, lọc trạng thái và xóa phòng thi riêng tư (chọn cơ cấu độ khó `DifficultyMixControl`, khung giờ mở/đóng, chế độ Thi/Luyện tập).<br>5. Quản lý câu hỏi gắn phòng thi và mở phòng theo lịch hoặc thủ công.<br>6. Giám sát thí sinh trực tiếp (trạng thái `ONLINE`/`OFFLINE`, tiến độ, rời tab, đóng phòng sớm, tự động đóng phòng & `AUTO_ZERO` khi hết giờ).<br>7. Bảng kết quả hợp nhất, 4 chỉ số tổng kết, xem chi tiết bài làm thí sinh và xuất **Excel (`.xlsx`)**. |
| **Người 3 — KIÊN (9,5đ)** | **Cơ chế truyền dòng (2đ) + Trải nghiệm vào phòng, Thi trực tiếp, Chấm điểm, Xem lại & Phòng Luyện tập** | 1. **Cơ chế truyền dòng, đóng khung & điều phối gói tin (2,0đ)**: khung TCP `[4 byte Big-Endian][JSON UTF-8]` (`MAX_FRAME_SIZE = 4 MiB`), bảng opcode, `send_all`/`recv_all`/`send_frame`/`recv_frame` chống cắt/dính gói trên cả Server và Client Native, bộ định tuyến `router.c` khóa `g_db_mutex` tập trung và 2 unit test `socketpair`.<br>2. Xem danh sách phòng riêng tư được phân công kèm chế độ và trạng thái.<br>3. Vào/rời phòng chờ, nhận cập nhật realtime khi giáo viên mở phòng.<br>4. Làm bài thi trực tiếp (đề ngẫu nhiên theo cấu hình độ khó, vào muộn 50%, lưu file tạm trên máy sinh viên để làm tiếp và tự đồng bộ khi mất mạng, đồng bộ giờ server, heartbeat 15s, cảnh báo rời tab, log `.txt`).<br>5. Nộp bài chủ động hoặc tự thu bài khi hết giờ, chấm so khớp tập hợp chính xác (`SINGLE_CHOICE`/`MULTIPLE_CHOICE`).<br>6. Xem tóm tắt điểm số, thống kê theo chủ đề, xem lại đáp án chi tiết và nhật ký bài làm.<br>7. Chế độ Phòng Luyện tập do giáo viên tạo/gán (không giới hạn thời gian, làm lại nhiều lần, không tính lỗi chuyển tab). |

---

## 4. Chi tiết nghiệp vụ & Logic theo từng đối tượng sử dụng

### A. Người chưa đăng nhập (Khách)

1. **Điều kiện khởi động ứng dụng, Kết nối mạng LAN & Đăng nhập**
   - Ứng dụng Desktop hỗ trợ kết nối tới máy chủ cục bộ (`127.0.0.1:8080` mặc định) hoặc **máy chủ khác trong cùng mạng LAN** theo địa chỉ IPv4 / hostname và cổng TCP. Cấu hình kết nối thành công gần nhất được lưu tự động tại `client/data/server_config.json` (có thể ghi đè bằng `EXAM_SERVER_HOST`/`EXAM_SERVER_PORT` hoặc `--server-host=`/`--server-port=`).
   - Ngay lúc khởi động, ứng dụng tự kiểm tra kết nối tới máy chủ. Nếu máy chủ chưa bật hoặc sai địa chỉ, cửa sổ vẫn mở và hiển thị form nhập `IP/Hostname` + `Cổng` để **Kết nối lại** mà không cần biên dịch lại. Tại màn hình Đăng nhập cũng có nút **Đổi máy chủ** (tính năng đổi máy chủ được khóa sau khi đã đăng nhập hoặc đang làm bài thi). Xem hướng dẫn mở cổng WSL2/Firewall cho mạng LAN tại [server/README.md](server/README.md).
   - Riêng trường hợp sinh viên **đang làm bài trong phòng** mà mất kết nối giữa chừng, đề đã được lưu trên máy nên vẫn làm bài bình thường cho tới khi kết nối lại.
   - Khi kết nối sẵn sàng, nhập **Tên đăng nhập hoặc Email** (không phân biệt chữ hoa/thường) và **Mật khẩu**.
   - **Logic kiểm tra**:
     - Không cho để trống thông tin.
     - Kiểm tra đúng mật khẩu và tài khoản phải ở trạng thái **Đang hoạt động** (tài khoản bị khóa sẽ bị từ chối).
     - Đăng nhập thành công sẽ tự động đưa Giáo viên vào trang *Phòng thi*, Sinh viên vào trang *Khóa học của tôi* (hoặc quay lại đúng trang trước đó nếu hợp lệ với vai trò).

3. **Đăng ký tài khoản mới**
   - Dành cho **Học sinh / Sinh viên tự tạo tài khoản**: nhập Họ tên, Tên đăng nhập, Email, Mật khẩu (tối thiểu 6 ký tự) và Xác nhận mật khẩu khớp nhau.
   - **Logic kiểm tra**: Email phải có ký tự `@`; Tên đăng nhập và Email không được trùng với bất kỳ tài khoản nào đã tồn tại (không phân biệt hoa/thường). Tạo xong sẽ chuyển về màn hình Đăng nhập.

4. **Bảo vệ truy cập**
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
  - Toàn bộ đề thi, đáp án đã chọn và trạng thái gắn cờ **được lưu trực tiếp thành 1 file JSON thật trên ổ đĩa máy sinh viên (`client/data/active_exam_session.json`)** khi chạy Electron *(trình duyệt web thường sẽ dùng `localStorage`)*. Nếu đường truyền tới máy chủ bị ngắt kết nối giữa chừng, ứng dụng hiện banner nhắc nhở nhưng sinh viên **vẫn tiếp tục chọn đáp án, gắn cờ, trả lời câu điền khuyết và bấm nộp bài bình thường**; ngay khi máy chủ kết nối lại, mọi đáp án và yêu cầu nộp bài được **tự động đồng bộ lên máy chủ** để chấm điểm mà không làm mất bài. Riêng với **phòng Thi chính thức**, máy chủ tự ghi log **`OFFLINE`** khi socket sinh viên ngắt kết nối lúc bài còn đang làm dở và tự ghi **`ONLINE`** khi sinh viên quay lại bài thi.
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
  - **Bảng điều hướng câu hỏi**: Cho phép nhảy nhanh tới bất kỳ câu nào và đổi màu phân biệt: *Câu hiện tại*, *Chưa trả lời*, *Đã lưu tạm*, *Đã được máy chủ xác nhận*, *Đã gắn cờ xem lại*.
  - **Đánh dấu cờ (`Đánh dấu`)**: Đánh dấu các câu phân vân để kiểm tra lại trước khi nộp. Trạng thái cờ được lưu bền vững.
  - **Cảnh báo rời cửa sổ thi (áp dụng cho Thi chính thức)**: Khi đang thi chính thức, nếu thí sinh chuyển sang tab khác hoặc thu nhỏ/rời cửa sổ thi, hệ thống hiển thị cảnh báo cho thí sinh, đồng thời ghi nhận số lần vi phạm và gửi báo động ngay tới màn hình giám sát của Giáo viên.
- **Quy tắc xem đáp án**: Trong suốt thời gian bài **Thi chính thức** đang diễn ra, đáp án đúng **không được gửi về máy thí sinh** (chỉ xem lại được sau khi nộp). Riêng trong **Phòng Luyện tập**, thí sinh có nút **Xem đáp án / Ẩn đáp án** để kiểm tra ngay từng câu và vẫn xem lại được toàn bộ đáp án sau khi nộp.
- **Nộp bài & Kết thúc**:
  - **Nộp chủ động**: Bấm **Nộp bài** → hiện hộp thoại xác nhận cho biết đã trả lời bao nhiêu trên tổng số câu → xác nhận để chấm điểm ngay.
  - **Nộp tự động**: Khi đồng hồ về `00:00`, hoặc khi giáo viên bấm **Đóng phòng**, hoặc khi phòng thi hết giờ ở máy chủ, bài làm sẽ **tự động được nộp và chấm điểm** ngay lập tức.
  - **Nộp tự động**: Khi đồng hồ về `00:00` hoặc phòng thi hết giờ ở máy chủ (`ends_epoch <= time(NULL)`), bài làm sẽ **tự động được nộp và chấm điểm** ngay lập tức. *(Hệ thống đã bỏ luồng giáo viên ngắt/đóng phòng thi sớm.)*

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
- **Không giới hạn thời gian**: Đồng hồ hiển thị *Không giới hạn*, hệ thống không tự thu bài vì hết giờ (trừ khi Giáo viên chủ động đóng phòng).
- **Không giới hạn thời gian**: Đồng hồ hiển thị *Không giới hạn*, hệ thống không tự thu bài vì hết giờ. *(Lưu ý: do đã bỏ chức năng giáo viên đóng phòng thủ công, phòng Luyện tập đã mở sẽ giữ trạng thái `Đang thi` để sinh viên vào luyện bất cứ lúc nào.)*
- **Làm lại vô số lần**: Mỗi lần nộp bài xong, trên trang *Số liệu bài làm* và *Xem lại đáp án* đều có nút **Làm lại bài luyện tập** (hoặc quay lại phòng chờ bấm *Vào luyện tập*) để tạo lượt mới hoàn toàn và làm lại bao nhiêu lần tùy thích.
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
    - Chọn loại: *Trắc nghiệm 1 đáp án*, *Nhiều đáp án*, hoặc *Điền khuyết*. (Khi đang ở loại 1 đáp án mà giáo viên tích từ 2 đáp án đúng trở lên, hệ thống tự chuyển sang loại *Nhiều đáp án*).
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
- **Danh sách phòng thi**: Lọc theo trạng thái (*Tất cả*, *Chờ thi*, *Đang thi*, *Đã kết thúc*) và tìm kiếm theo tên phòng, mã phòng hoặc tên giáo viên tạo phòng.
- **Tạo phòng thi mới** (hỗ trợ tạo 1 phòng hoặc **tạo hàng loạt 1–20 phòng cùng lúc**, tự đánh mã `MÃ-01`, `MÃ-02`, ...):
  - Cấu hình: Tên phòng, Mã phòng (tối đa 12 ký tự), Môn thi, Ngân hàng câu hỏi, Số câu hỏi mỗi đề (`1–64`), Chế độ (**Thi chính thức** / **Luyện tập**), Quyền truy cập (**Công khai** / **Riêng tư chỉ SV được gán**), Sức chứa (`>= 1`), Thời lượng làm bài (với **Thi chính thức**: `1–120` phút ở giao diện, `60–7200` giây ở máy chủ; với **Luyện tập**: tự động là **Không giới hạn thời gian**).
  - Giáo viên bắt buộc chọn **Số câu hỏi mỗi đề** (`1–64`): hệ thống **tự chia đều thành số câu Dễ / Trung bình / Khó bằng nhau** (chênh tối đa 1 câu nếu tổng không chia hết cho 3) và tự động random bộ đề riêng cho từng thí sinh khi vào thi. Nếu bỏ trống, nhập sai chế độ (`EXAM`/`PRACTICE`), sai quyền truy cập (`PUBLIC`/`PRIVATE`) hoặc số phòng ngoài `1–20`, máy chủ báo lỗi trực tiếp để nhập lại.
  - Tạo xong tự động chuyển sang bước phân công sinh viên.
- **Chỉnh sửa & Xóa phòng thi**: Có thể sửa mọi cấu hình (trừ Mã phòng cố định); có thể xóa phòng khi phòng đang **Chờ thi** hoặc **Đã kết thúc**.

#### 4. Soạn đề gắn phòng & Mở phòng thi
- Tại trang **Sửa đề** của phòng đang **Chờ thi**:
  - Xem danh sách câu hỏi phù hợp với chủ đề của phòng, bấm thêm nhanh câu hỏi mới hoặc xóa câu hỏi khỏi kho đề.
  - Bấm **Mở phòng thi**: phòng chuyển ngay từ **Chờ thi** sang **Đang thi**, bắt đầu tính mốc thời gian kết thúc, gửi thông báo tức thì tới toàn bộ màn hình thí sinh và chuyển giáo viên sang giao diện **Giám sát phòng thi**.

#### 5. Giám sát phòng thi theo thời gian thực
- **Theo dõi trực tiếp**:
  - Hiển thị 3 thẻ tổng hợp: Số thí sinh tham gia, Tổng số câu hỏi đề thi, Thời gian làm bài còn lại.
  - Bảng danh sách từng thí sinh cập nhật trực tiếp mỗi khi có thí sinh **Vào/Rời phòng**, **Thay đổi đáp án** (`số câu đã làm / tổng câu`), **Nộp bài** (hiện điểm ngay), hoặc **Chuyển tab / Rời cửa sổ thi** (hiển thị số lần vi phạm màu đỏ và bật thông báo cảnh báo tức thì cho giáo viên).
- **Không cho ngắt/đóng phòng thi sớm**:
  - Hệ thống đã **xóa hoàn toàn luồng giáo viên đóng phòng thi thủ công** (cả API Server C lẫn nút bấm ở giao diện). Phòng `EXAM` chỉ kết thúc khi hết giờ làm bài theo đồng hồ máy chủ.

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
  - Giáo viên bấm nút **Xuất Excel (`.xlsx`)** *(tự khóa khi phòng chưa có log)* để tải xuống file `log-phong-<MãPhòng>.xlsx` gồm các cột: `STT`, `Thời gian`, `Sinh viên`, `Sự kiện`, `Mã sự kiện`, `Địa chỉ IP`, `Chi tiết`.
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
   - Mật khẩu người dùng không bao giờ lưu dạng chữ thuần mà được trộn thêm `salt` ngẫu nhiên (sinh bằng `rand()`, gieo mầm `srand(time(NULL))`) rồi băm một chiều bằng **OpenSSL `SHA256()`** (`-lcrypto`).
   - Đáp án đúng của câu hỏi chỉ được gửi về phía thí sinh sau khi bài làm đã ở trạng thái đã nộp.
   - Khi sinh viên gửi đáp án phút chót sát giờ đóng phòng, hệ thống cho phép khoảng ân hạn 2 giây đường truyền trước khi khóa hoàn toàn quyền chỉnh sửa bài thi.

---

## 5. Lưu ý nghiệp vụ thực tế người dùng cần biết

1. **Bắt đầu làm bài ở phòng chờ**: Giáo viên cần thống nhất giờ bấm **Mở phòng thi** tại mục *Sửa đề* để kích hoạt đồng hồ đếm ngược chung cho phòng và gửi thông báo tới phòng chờ (hiện hệ thống chỉ chặn bắt đầu làm bài khi phòng đã **Kết thúc** hoặc **Hủy**; mốc giờ mở/đóng dự kiến mang tính thông tin hiển thị cho phòng).
2. **Chỉnh sửa câu hỏi nhanh trong phòng vs Ngân hàng đề**: Mục *Sửa đề* trong phòng thi phù hợp để thêm câu hỏi mới hoặc xóa câu cũ trước giờ thi; khi cần sửa nội dung/đáp án của một câu đã có sẵn mà không tạo bản mới, giáo viên thao tác trong mục **Ngân hàng câu hỏi**.
3. **Đổi mật khẩu & Xóa sinh viên**: Hiện màn hình Hồ sơ chỉ hiển thị mục đổi mật khẩu đối với tài khoản **Sinh viên** (tài khoản Giáo viên chỉ sửa Họ tên và Email trên giao diện). Nút xóa tài khoản sinh viên nằm trong mục **Phân SV** của phòng thi.
4. **Xem lại chi tiết đáp án**: Cả bài **Thi chính thức** lẫn bài trong **Phòng Luyện tập** sau khi nộp đều mở được trang **Số liệu bài làm** và **Xem lại đáp án** chi tiết từng câu (nút **Xem lại** trong mục *Lịch sử làm bài* cũng dẫn thẳng tới đây).
