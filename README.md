# Hệ thống Thi Trắc Nghiệm Trực Tuyến (`mooc-clone`)

Tài liệu mô tả **đầy đủ chức năng, quy tắc nghiệp vụ, luồng hoạt động và bảng phân công công việc theo từng thành viên**, được đối chiếu trực tiếp với mã nguồn hiện tại của dự án (`server/`, `client/native/`, `client/`).

---

## 1. Giới thiệu chung & Tài khoản khởi tạo

Hệ thống phục vụ tổ chức thi trắc nghiệm trực tuyến theo phòng thi (có giám sát, tính giờ và khung giờ mở/đóng) và phòng luyện tập do giáo viên tạo. Mọi phòng thi/luyện tập đều theo cơ chế **riêng tư theo danh sách phân công** (mỗi phòng gắn với `1` ngân hàng câu hỏi và được định danh bằng ID số `#<roomId>`).

Khi khởi chạy mặc định trên CSDL trống, server tự khởi tạo schema SQLite3 cùng tài khoản quản trị duy nhất `admin` / `admin` để giáo viên tự tạo học kỳ, môn học/ngân hàng đề, câu hỏi, sinh viên và phòng thi. Ngoài ra có thể chạy `make seed` trong `server/` để nạp nhanh dữ liệu mẫu phục vụ kiểm thử/demo.

Hệ thống phân chia **2 vai trò chính** sau khi đăng nhập:

1. **Học sinh / Sinh viên**: Tự đăng ký tài khoản hoặc dùng tài khoản do giáo viên cấp; gửi yêu cầu quên mật khẩu từ trang đăng nhập (có kiểm tra khớp tài khoản `STUDENT`); xem các phòng được phân công, vào phòng chờ, làm bài thi trực tuyến (có đếm ngược theo giờ server), xem kết quả và đáp án chi tiết, luyện tập trong phòng Luyện tập do giáo viên tạo, xem lịch sử làm bài (kèm cột môn học), xem **Bảng điểm tổng hợp** và **Bảng vinh danh Top 5** (có tag lọc theo học kỳ), gửi **Báo cáo sự cố** (không xem danh sách báo cáo), tải nhật ký bài làm cục bộ (`.txt`), xem hồ sơ cá nhân cố định và đổi mật khẩu.
2. **Giáo viên**: Quản lý học kỳ, môn học và ngân hàng câu hỏi (quan hệ 1–1), thêm/sửa/xóa/import/export câu hỏi bằng Excel (`.xlsx`), tạo/chỉnh sửa/xóa phòng thi và lọc riêng tab **Luyện tập**, quản lý/tra cứu/lọc **Chờ reset MK** và **Reset mật khẩu** tài khoản sinh viên ngay tại trang `/teacher/students/import`, phân công danh sách sinh viên (thủ công hoặc Excel `.xlsx`), giám sát tiến độ & cảnh báo rời tab trực tiếp (chỉ phòng `EXAM`, không giám sát/xem điểm phòng `PRACTICE`), xem nhật ký phòng thi (`server.log`, tải `.txt`), xem bảng điểm, xuất kết quả ra Excel (`.xlsx`) và xử lý **Danh sách báo cáo sinh viên** (`OPEN`/`RESOLVED`/`REJECTED`, ẩn `PASSWORD_RESET`).

### Tài khoản mặc định & tài khoản demo (`make seed`)

| Nguồn khởi tạo | Vai trò | Tên đăng nhập | Mật khẩu | Ghi chú |
| :--- | :--- | :--- | :--- | :--- |
| `schema.sql` (CSDL trống) | **Giáo viên** | `admin` | `admin` | Tài khoản quản trị duy nhất khi tạo DB trống |
| `seed.sql` (`make seed`) | **Giáo viên** | `teacher_le` | `password123` | Tài khoản demo bổ sung |
| `seed.sql` (`make seed`) | **Giáo viên** | `teacher` | `123456` | Tài khoản demo bổ sung |
| `seed.sql` (`make seed`) | **Sinh viên** | `student_alice`, `student_bob` | `password123` | Tài khoản demo bổ sung |
| `seed.sql` (`make seed`) | **Sinh viên** | `20235760`, `20235761` | `123456` | Tài khoản demo (trùng với mẫu phân công Excel) |

`seed.sql` nạp thêm **4 học kỳ** (`2025-2` là học kỳ hiện tại), **6 môn học / 6 ngân hàng câu hỏi 1–1** (`IT4062`, `IT3090`, `IT3030`, `IT4409`, `IT4015`, `AWS-CLF-C02`) và **143 câu hỏi `ACTIVE`** (`124` câu `SINGLE_CHOICE` + `19` câu `MULTIPLE_CHOICE`). Không nạp sẵn phòng thi, lượt thi hay nhật ký.

---

## 2. Hướng dẫn cài đặt & chạy dự án

Dự án gồm **2 thành phần C11** (`server/` và cầu nối TCP `client/native/`) biên dịch và chạy trên **Linux / WSL2 Ubuntu**, kết hợp với **giao diện Desktop Electron + React** (`client/`) chạy trên **Windows** (hoặc Linux). Trên Windows, Electron tự động gọi binary `client/native/build/exam_client` thông qua `wsl`.

Xem thêm chi tiết cấu trúc tại [Makefile](Makefile), [server/README.md](server/README.md), [client/README.md](client/README.md) và [client/templates/README.md](client/templates/README.md).

### 2.1. Yêu cầu môi trường & cài đặt phụ thuộc (chỉ làm lần đầu)

- **Windows + WSL2 (Ubuntu)** *(môi trường chính)*: đã cài WSL2 (Ubuntu) và Node.js (>= 18) & npm trên Windows.
- **Linux thuần**: cài chung các gói C và Node.js trực tiếp trên cùng hệ điều hành.

**Bước 1 — Cài thư viện C trong WSL2 (Ubuntu) hoặc Linux:**

```bash
sudo apt-get update && sudo apt-get install -y build-essential libsqlite3-dev libjansson-dev libssl-dev
```

*(Tùy chọn: cài thêm `sqlite3` nếu muốn chạy `make seed` bằng CLI `sqlite3` thay vì fallback `python3`.)*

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

- Lệnh `make` gọi `make -C server all` (tạo `server/build/exam_server`) và `make -C client/native all` (tạo `client/native/build/exam_client`).
- **NOTE**: Bắt buộc chạy lại `make` (hoặc `make server` / `make client-native`) và `npm run build` sau mỗi lần `git pull` hoặc chỉnh sửa mã nguồn để tránh chạy binary/bản build cũ.

**Bước 2 — Khởi chạy Server C (trong WSL2 / Linux):**

```bash
cd server
make run
```

- Server mặc định lắng nghe tại `0.0.0.0:8080` (tự tạo `server/data/exam_system.db` và `server/logs/server.log` nếu chưa có).
- Để chạy ở cổng khác (ví dụ `18080`): `./build/exam_server 18080`.
- Giữ nguyên terminal Server đang chạy.

**Bước 3 — Build giao diện React & khởi chạy Client Electron Desktop (terminal mới):**

```powershell
cd client
npm run build
npm run desktop:open
```

- Hoặc chạy gộp hai lệnh bằng `npm run desktop` (`tsc && vite build` rồi mở Electron).
- Sau khi đã có `client/dist/`, có thể chạy `npm run desktop:open` ở nhiều terminal khác nhau để mở đồng thời nhiều cửa sổ (1 Giáo viên + nhiều Sinh viên); từ cửa sổ thứ 2 trở đi Electron tự tách thư mục `userData` tạm để tránh xung đột khóa cache Windows.
- `npm run dev`: chỉ chạy Vite dev server trên trình duyệt để phát triển UI (không qua cầu nối Electron IPC -> `exam_client`).

### 2.3. Kết nối nhiều máy trong mạng LAN (Windows + WSL2)

Server C đã lắng nghe sẵn trên `0.0.0.0:8080`. Khi Server chạy trong **WSL2 trên Windows**:

1. **Lấy IPv4 LAN của máy chủ Windows**: chạy `ipconfig` trong PowerShell (ví dụ `192.168.1.10`).
2. **Chuyển tiếp cổng `8080` vào WSL2** (chọn 1 trong 2 cách):
   - **Windows 11 22H2+ (khuyên dùng)**: bật `networkingMode=mirrored` trong `%USERPROFILE%\.wslconfig`, chạy `wsl --shutdown` rồi bật lại server.
   - **WSL2 NAT mặc định**: lấy IP nội bộ bằng `hostname -I` trong WSL rồi chạy PowerShell quyền Administrator:
     ```powershell
     netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8080 connectaddress=<WSL_IP> connectport=8080
     ```
3. **Mở cổng TCP `8080` trên Windows Defender Firewall** (PowerShell quyền Administrator):
   ```powershell
   New-NetFirewallRule -DisplayName "MOOC Exam Server 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
   ```
4. **Trỏ Client tới máy chủ LAN**:
   - Mở Electron trên máy Client, nhập `<IP_LAN_SERVER>` và cổng `8080` ở màn hình kết nối hoặc bấm **Đổi máy chủ** tại trang Đăng nhập (cấu hình thành công gần nhất được lưu vào `client/data/server_config.json`).
   - Thứ tự ưu tiên cấu hình: cờ CLI (`--server-host=`, `--server-port=`) > biến môi trường (`EXAM_SERVER_HOST`, `EXAM_SERVER_PORT`) > `client/data/server_config.json` > mặc định `127.0.0.1:8080`.

### 2.4. Khởi tạo & reset cơ sở dữ liệu (SQLite3)

- **Chạy CSDL trống mặc định (`admin` / `admin`)**: khi chạy `cd server && make run` mà chưa có file DB, server tự nạp [server/sql/schema.sql](server/sql/schema.sql) và tạo duy nhất tài khoản `admin` / `admin`.
- **Reset sạch về CSDL trống**: dừng server, xóa `server/data/exam_system.db`, `exam_system.db-wal`, `exam_system.db-shm` rồi chạy lại `make run`.
- **Nạp dữ liệu mẫu cho dev/demo (tùy chọn)**:
  ```bash
  cd server
  make seed
  ```
  **WARN**: `make seed` xóa toàn bộ dữ liệu hiện có trong `server/data/exam_system.db` và nạp lại schema + dữ liệu mẫu từ [server/sql/seed.sql](server/sql/seed.sql) (143 câu hỏi `ACTIVE`).

### 2.5. Chạy bộ kiểm thử & kiểm tra kiểu

- **Unit test phần C** (chạy trong WSL2 / Linux tại thư mục gốc):
  ```bash
  make test          # 19 server test suites + 4 client-native test suites
  ```
  *(Hoặc chạy riêng: `make test-server`, `make test-client`.)*
- **Kiểm tra TypeScript & Unit test phần Client**:
  ```powershell
  cd client
  npm run type-check
  npx vitest run
  ```

### 2.6. Xử lý lỗi thường gặp (Troubleshooting)

| Triệu chứng / Lỗi | Nguyên nhân phổ biến | Cách khắc phục |
| :--- | :--- | :--- |
| Electron báo thiếu `exam_client` hoặc không kết nối được dù server đang chạy | Chưa biên dịch `client/native/build/exam_client` hoặc binary cũ | Vào WSL chạy `make` tại gốc repo và `npm run build` tại `client/`, sau đó mở lại `npm run desktop:open`. |
| Server báo `bind: Address already in use` | Cổng `8080` đang có tiến trình `exam_server` cũ chiếm dụng | Tắt tiến trình cũ (`pkill exam_server` hoặc `ss -tulpn \| grep 8080`), hoặc chạy server ở cổng khác (`./build/exam_server 18080`). |
| Lỗi thiếu bảng/cột khi mở tệp DB cũ | Tệp DB cũ không khớp schema hiện tại (server dùng 1 schema duy nhất, không tự migrate) | Sao lưu nếu cần, xóa `server/data/exam_system.db*` rồi chạy lại `make run` hoặc `make seed`. |
| Trên Windows, Electron không spawn được `exam_client` qua WSL | Chưa cài WSL2 mặc định hoặc distro thiếu `libjansson-dev` | Kiểm tra `wsl --status`, đảm bảo distro mặc định là Ubuntu đã cài `libjansson-dev` và đã build `client/native/build/exam_client`. |
| Máy cùng mạng LAN không kết nối được tới Server trong WSL2 | Chưa mở Firewall cổng `8080`, hoặc đổi IP WSL2 chế độ NAT | Kiểm tra rule Firewall cổng `8080`, bật `networkingMode=mirrored` hoặc cập nhật lại `netsh interface portproxy`. |
| Muốn biên dịch sạch lại toàn bộ phần C | File `.o` cũ trong `build/` | Chạy `make clean && make` trong WSL2 / Linux tại gốc repo (không xóa `server/data/`). |

---

## 3. Phân công công việc theo người

Bảng phân công gồm **20 đầu việc gốc** và **4 chức năng bổ sung** cho **3 thành viên**:

| STT | Tính năng | Điểm | Thành viên phụ trách | Mô tả |
| :---: | :--- | :---: | :--- | :--- |
| 1 | Xử lý truyền dòng | 1 | Nguyễn Trung Kiên, Đỗ Phú Hưng | Thiết kế giao thức đóng khung TCP gồm 4 byte độ dài (big-endian) kèm chuỗi JSON UTF-8 và bảng mã lệnh opcode. Cài đặt gửi nhận đủ byte chống cắt hoặc dính gói ở cả server và client C. |
| 2 | Cài đặt cơ chế vào/ra socket trên server | 2 | Đỗ Phú Hưng | Mở socket TCP trên server C bằng đa luồng `pthread` để phục vụ nhiều client cùng lúc kèm luồng đếm 1 giây. Quản lý phiên đăng nhập trên RAM, khóa mutex và đẩy sự kiện broadcast sau khi nhả khóa DB. Phía client chạy tiến trình C đơn luồng dùng `select` để giao tiếp TCP, tự nối lại mỗi 2 giây khi rớt mạng và nối qua pipe `stdin`/`stdout` với Electron. |
| 3 | Đăng ký và quản lý tài khoản | 2 | Đỗ Phú Hưng | Đăng ký tài khoản sinh viên mới và kiểm tra trùng tên đăng nhập hoặc email. Giảng viên có cơ chế đăng ký hàng loạt tài khoản cho sinh viên bằng cách nạp file Excel (`.xlsx`) chứa danh sách sinh viên vào để tiết kiệm thời gian đăng ký. |
| 4 | Đăng nhập và quản lý phiên | 2 | Đỗ Phú Hưng | Đăng nhập bằng username hoặc email, mật khẩu băm SHA-256 lưu trong SQLite3, xong server cấp token phiên và chuyển đúng trang giáo viên hoặc sinh viên. Đăng xuất thì hủy token. |
| 5 | Kiểm soát quyền truy cập | 1 | Đỗ Phú Hưng | Tách 2 vai trò giáo viên và sinh viên. Chưa đăng nhập thì đưa về trang đăng nhập, không cho vào chéo trang của vai trò khác. Server kiểm tra token và quyền trên mỗi yêu cầu gửi lên bằng C và điều hướng đến màn hình giao diện tương ứng theo mỗi role. |
| 6 | Tham gia chế độ luyện tập | 1 | Nguyễn Trung Kiên | Dùng chung luồng phòng sinh viên cho các phòng luyện tập do giáo viên tạo và gán. Không giới hạn thời gian, không tính lỗi chuyển tab và được làm lại nhiều lần. |
| 7 | Tạo phòng thi | 2 | Lê Thành An | Giảng viên điền form tạo phòng thi và thêm sinh viên vào phòng. Form tạo phòng thi gồm những trường quan trọng như ngân hàng đề thi, số lượng câu hỏi của đề thi, thời lượng đề thi, thời gian bắt đầu và kết thúc của phòng thi. Điều chỉnh cơ cấu mức độ các câu hỏi Dễ–Vừa–Khó của các câu hỏi trong đề thi. |
| 8 | Xem danh sách phòng thi | 1 | Nguyễn Trung Kiên | Sinh viên chỉ thấy các phòng riêng tư đã được phân công kèm chế độ và trạng thái. Vào hoặc rời phòng (vẫn giữ quyền vào lại), nhận cập nhật tức thì qua sự kiện TCP khi có người vào hoặc giáo viên mở phòng. |
| 9 | Tham gia vào phòng thi | 2 | Lê Thành An | Trước khi bắt đầu làm bài, sinh viên có thể tham gia trước phòng thi để chờ đến lúc bài thi bắt đầu mở và vào làm. Thời gian bắt đầu và thời gian kết thúc của bài thi được tính toán theo ràng buộc rõ ràng để đảm bảo sinh viên có đủ thời gian hoàn thành bài thi trước khi hết hạn. Sinh viên được phép vào muộn tối đa 0,5 lần thời lượng kể từ lúc bài thi bắt đầu; nếu vào muộn quá 1/2 thời lượng thì hệ thống không cho truy cập phòng thi và coi như vắng mặt (0 điểm). |
| 10 | Bắt đầu bài thi | 1 | Nguyễn Trung Kiên | Client xử lý phiên làm bài thi của sinh viên, sinh viên chọn đáp án và submit từng câu đối với những câu đã trả lời. Hệ thống đếm ngược theo giờ server, gửi heartbeat mỗi 15 giây, chọn/đổi đáp án, đánh dấu cờ, báo rời tab và lưu log bài làm ra file `.txt`. Lưu đề và hàng đợi đáp án trên máy để làm tiếp và tự đồng bộ khi có mạng lại. |
| 11 | Thay đổi phương án trả lời trước đó | 1 | Nguyễn Trung Kiên | Sinh viên có quyền chọn lại đáp án và submit lại câu trả lời của mình trong thời gian làm bài. |
| 12 | Nộp bài và chấm điểm | 2 | Nguyễn Trung Kiên | Nộp bài chủ động hoặc server tự thu khi hết giờ. Chấm so khớp tập đáp án đúng trong SQLite3 cho câu 1 hoặc nhiều đáp án, lưu kết quả và thống kê theo chủ đề. Nếu không hoàn thành toàn bộ các câu hỏi, hệ thống tự động nộp và mặc định ghi nhận các câu chưa nộp là không có điểm. |
| 13 | Xem kết quả thi của các phòng thi | 1 | Lê Thành An | Khi phòng thi kết thúc, giáo viên có thể kiểm tra kết quả thi của sinh viên ở các phòng thi, xem chi tiết từng bài hoặc xem thống kê tất cả các bài làm. Ngoài ra có thể kiểm tra log để xem lại lịch sử làm bài. |
| 14 | Ghi log hoạt động | 1 | Lê Thành An | Hệ thống có log tại client và server. Log không được lưu trong database mà lưu trực tiếp trong tệp văn bản. Log tại client bao gồm log của sinh viên và log cho giảng viên; log cho giảng viên tương tự log cho server nhưng được phân loại theo từng phòng thi để giảng viên theo dõi hoạt động của sinh viên trong phòng thi. |
| 15 | Phân loại câu hỏi theo độ khó, chủ đề | 3 | Lê Thành An | Mỗi câu hỏi trong ngân hàng khi lưu trữ có các trường độ khó, chủ đề để thuận tiện cho việc truy vấn và lọc câu hỏi theo chủ đề hoặc độ khó lúc tạo đề thi. |
| 16 | Lưu trữ thông tin bài thi + đồ thị | 2 | Nguyễn Trung Kiên, Đỗ Phú Hưng | Lưu các lượt thi và luyện tập vào SQLite3. Sinh viên xem danh sách bài đã làm kèm trạng thái, điểm số và bấm xem lại từng bài (ẩn điểm nếu bài chưa chốt kết thúc). Giáo viên có thể xem được đồ thị phổ điểm theo phòng thi. |
| 17 | Giao diện đồ họa | 3 | Nguyễn Trung Kiên, Đỗ Phú Hưng, Lê Thành An | Làm bằng React, TypeScript và Tailwind CSS. Gồm các trang quản lý học kỳ/môn học, bộ đề, soạn và nhập câu hỏi, danh sách phòng, tạo phòng, giám sát và xem kết quả thi. |
| 18 | Nhập / xuất dữ liệu hàng loạt qua Excel | 1 | Đỗ Phú Hưng | Phân công phòng thi: Nhập `.xlsx` để gắn nhanh sinh viên vào phòng. Nạp câu hỏi: Nhập hàng loạt câu hỏi trắc nghiệm từ `.xlsx`. Xuất ngân hàng câu hỏi: Tải các câu hỏi đang lọc ra `.xlsx` để sao lưu hoặc nhập lại. |
| 19 | Thiết kế và Quản lý cơ sở dữ liệu | 2 | Lê Thành An | Thiết kế cơ sở dữ liệu SQLite3 chế độ WAL (12 bảng, 11 index, 2 trigger chặn thi chính thức quá 1 lần và bỏ qua câu hỏi trùng). Viết các hàm thao tác truy vấn an toàn bằng prepared statement, xử lý thời gian UTC, làm tròn điểm và dữ liệu mẫu. |
| 20 | Quản lý Học kỳ, môn học & ngân hàng câu hỏi | 1 | Lê Thành An | Giảng viên quản lý danh sách các kỳ học và các môn học được mở trong kỳ học đó. Đối với từng môn, giảng viên quản lý ngân hàng câu hỏi của môn đó (đọc, thêm, sửa, xóa). |
| 21 | Bảng Vinh danh Top 5 | — | Đỗ Phú Hưng | Mặc định lọc theo **học kỳ hiện tại** (`is_current = 1`), hỗ trợ tag lọc từng học kỳ hoặc **Tất cả học kỳ** (`semesterId`); tính **trung bình cộng điểm TB từng môn** thí sinh đã thi (phòng `EXAM` đã `ENDED`), chỉ hiển thị cho sinh viên (`/student/honor-roll`). |
| 22 | Quên mật khẩu & Reset MK | — | Đỗ Phú Hưng | Nút **Quên mật khẩu?** tại `/login` (không ghi chú) kiểm tra khớp tài khoản `STUDENT` (từ chối nếu không tồn tại hoặc là `TEACHER`) rồi ghi 1 dòng `category='PASSWORD_RESET'` vào `student_reports`; sinh viên hiện nhãn **Chờ reset MK** ngay trên `/teacher/students/import` (kèm ô tra cứu tài khoản & nút lọc **Chờ reset MK**) để giáo viên bấm **Reset MK** đặt lại cố định `password123` (tự đánh dấu xong báo cáo và thu hồi phiên cũ). |
| 23 | Bảng điểm Tổng hợp | — | Nguyễn Trung Kiên | Mặc định lọc theo **học kỳ hiện tại** (`is_current = 1`), hỗ trợ tag lọc từng học kỳ hoặc **Tất cả học kỳ**; chỉ hiển thị cho sinh viên điểm TB từng môn của các phòng `EXAM` đã kết thúc (`/student/scores`). |
| 24 | Báo cáo sự cố | — | Lê Thành An | Phân loại `SYSTEM` / `EXAM` / `QUESTION` (`student_reports`, tách riêng khỏi `PASSWORD_RESET`), 3 trạng thái `OPEN` / `RESOLVED` / `REJECTED` kèm `teacher_note` (bắt buộc khi `REJECTED`) và `resolved_at` (`action="update-report"`). Sinh viên chỉ gửi báo cáo (mục `SYSTEM` tại `/student/reports` hoặc nút tắt `EXAM`/`QUESTION` từ trang Kết quả/Xem lại bài, không xem danh sách); giáo viên xem và xử lý tại `/teacher/reports`. |

> **Lưu ý đối chiếu với mã nguồn hiện tại (`server/sql/schema.sql`, `server/src/`, `client/src/`):**
> - **Mục 5 (`require_teacher`, phân quyền bài thi/câu hỏi)**: `require_teacher()` (`session.c`), `handle_attempt_get_result()`, `handle_attempt_submit_exam()` (`exam_grading.c`) và `handle_question_query()` (`question_bank.c`) đã chặn kết nối TCP ẩn danh (`user_id <= 0`) và yêu cầu đúng quyền; riêng `handle_bank_list()` (`bank_manager.c`) hiện vẫn chưa chặn ẩn danh/`STUDENT` lấy `questions`/`isCorrect` theo `bankId`.
> - **Mục 10**: code hiện tại lưu `client/data/active_exam_session.json` để khôi phục khi reload và `exam_client` tự reconnect TCP mỗi 2s, nhưng không còn hàng đợi tự gửi bù ngầm (`useExamOfflineSync` đã bị gỡ).
> - **Mục 14**: sau refactor nhật ký, server ghi chung vào **1 tệp `server/logs/server.log`**, client sinh viên ghi chung vào **1 tệp `client/data/logs/student/student.log`**; máy giáo viên **không lưu tệp log cục bộ** mà đọc từ `server.log` qua TCP, lọc theo `roomId=<id>` và hỗ trợ tải xuống `.txt`.
> - **Mục 16**: trang Lịch sử làm bài của sinh viên (`/student/history`) hiển thị dạng bảng (`StudentHistoryTable`); **đồ thị phổ điểm** được hiển thị phía giáo viên tại trang Giám sát & Kết quả phòng thi (`/teacher/rooms/:roomId/monitor`) bằng `ScoreDistributionChart` (biểu đồ cột liền nhau theo số câu đúng, tự chia tối đa 15 cột).
> - **Mục 19**: schema SQLite3 hiện tại dùng **1 phiên bản duy nhất** (không còn kiểm tra phiên bản hay auto-migration) gồm **12 bảng, 11 index, 2 trigger** (`trg_exam_attempts_one_per_exam`, `trg_questions_ignore_duplicate`; gồm bảng `student_reports` dùng chung cho báo cáo sự cố & quên mật khẩu kèm 2 index `ix_student_reports_user` và `ix_student_reports_status_cat`). Bảng `audit_logs` đã bỏ và trạng thái `presence` đã chuyển sang RAM (`g_presence`).

---

## 4. Chi tiết nghiệp vụ & Logic theo từng đối tượng sử dụng

### A. Người chưa đăng nhập (Khách)

1. **Khởi động ứng dụng, Kết nối mạng LAN & Đăng nhập (`/login`)**
   - Ứng dụng Desktop mặc định kết nối tới `127.0.0.1:8080` hoặc máy chủ LAN đã lưu trong `client/data/server_config.json`.
   - Ngay khi mở app, client gửi `OP_PING` (`0xFE`). Nếu server chưa bật hoặc sai địa chỉ, cửa sổ vẫn mở và hiển thị form `ServerConnectForm` nhập `IP/Hostname` + `Cổng` để kết nối lại mà không cần biên dịch lại. Tại trang `/login` cũng có nút **Đổi máy chủ**.
   - Đăng nhập bằng **Tên đăng nhập hoặc Email** (không phân biệt hoa/thường) và **Mật khẩu** (không để trống, kiểm tra đúng mật khẩu và trạng thái `ACTIVE`).
   - Đăng nhập thành công sẽ chuyển Giáo viên tới `/teacher/rooms`, Sinh viên tới `/student/dashboard` (hoặc quay lại trang `from` trước đó nếu hợp lệ với vai trò).

2. **Đăng ký tài khoản mới (`/register`)**
   - Dành cho **Học sinh / Sinh viên tự tạo tài khoản**: nhập Họ tên, Tên đăng nhập, Email (bắt buộc chứa `@`), Mật khẩu (tối thiểu 6 ký tự) và Xác nhận mật khẩu khớp nhau.
   - Đăng ký tài khoản mới xong chuyển về `/login`. Tại `/login` có liên kết **Quên mật khẩu?** (căn cân đối 2 dòng) cho phép sinh viên nhập username/email (không ghi chú); server kiểm tra khớp tài khoản `STUDENT` (báo lỗi nếu không tìm thấy hoặc là tài khoản `TEACHER`, tránh tạo trùng yêu cầu `OPEN`) rồi ghi `category='PASSWORD_RESET'` vào `student_reports` để giáo viên bấm **Reset MK** (`password123`) tại `/teacher/students/import`.
   - Mọi thông báo lỗi IPC từ Electron đều tự động loại bỏ tiền tố `Error invoking remote method '...': Error: ` tại `preload.cjs` và `api.ts`.

3. **Bảo vệ truy cập**
   - Mọi route nội bộ đi qua `ProtectedRoute` (kiểm tra đăng nhập và vai trò `allowedRoles`: `/teacher/*` chỉ cho `teacher`, `/student/*` chỉ cho `student`, `/profile` dùng chung).

---

### B. Học sinh / Sinh viên

#### 1. Trang chủ khóa học & phòng thi (`/student/dashboard`)
- Chỉ hiển thị các phòng do giáo viên **phân công** cho sinh viên đó (mọi phòng trong hệ thống đều là phòng riêng tư theo `room_members.is_assigned = 1`), kèm môn học, chế độ (**Thi chính thức** / **Luyện tập**) và trạng thái (**Chờ mở**, **Đang thi**, **Đã đóng**).

#### 2. Phòng chờ (`/student/rooms/:roomId/waiting`)
- Hiển thị thông tin phòng, khung giờ `startsAt` – `endsAt`, hạn vào muộn (50% thời lượng đối với `EXAM`), chế độ và quy chế.
- Hỗ trợ vào/rời phòng chờ khi phòng đang `WAITING`; kiểm tra sức chứa tối đa `maxParticipants` đối với người chưa nằm trong `room_members`.
- Với phòng `EXAM` chưa kết thúc, khi sinh viên đã ghi danh, trang tự gửi heartbeat `OP_PING` kèm `roomId` mỗi **15 giây**.
- Lắng nghe sự kiện broadcast `EXAM_STARTED` (kết hợp polling nền 20s khi phòng chưa kết thúc) để cập nhật ngay khi phòng mở.

#### 3. Làm bài trực tuyến (`/student/rooms/:roomId/exam`)
- **Rút đề ngẫu nhiên theo cấu hình độ khó**: Server rút đề riêng cho từng thí sinh theo số lượng `easy_count` / `medium_count` / `hard_count` của phòng (tổng `1..64` câu) và ghi vào `attempt_answers`.
- **Luật vào muộn (chỉ `EXAM`)**: chặn tạo lượt thi mới nếu vào muộn quá **50% thời lượng bài thi** (`2 * (now - starts_epoch) > duration_seconds`).
- **Lưu phiên thi cục bộ (`active_exam_session.json`)**: `useExamStore` lưu đề, đáp án tạm, chữ ký đáp án đã xác nhận gửi và trạng thái gắn cờ xuống `client/data/active_exam_session.json` (fallback `localStorage`) để khôi phục khi reload cửa sổ. Khi mất kết nối TCP giữa lúc đang thi, ứng dụng hiện banner cảnh báo màu vàng (không văng ra màn hình lỗi) và `exam_client` tự thử reconnect mỗi **2 giây**.
- **Đồng hồ chuẩn theo server**: tính độ lệch `clockOffsetMs = serverNow - clientNow` để đếm ngược theo `endsAt` / `deadlineAt` của máy chủ.
- **Loại câu hỏi hỗ trợ**: **Trắc nghiệm 1 đáp án (`SINGLE_CHOICE`)** và **Nhiều đáp án (`MULTIPLE_CHOICE`)** (đã bỏ loại điền khuyết `FILL`). Có bảng điều hướng câu hỏi và gắn cờ xem lại (`toggle-flag`).
- **Khác biệt giữa `EXAM` và `PRACTICE`**:
  - **`EXAM` (Thi chính thức)**: giới hạn thời gian (`deadline_epoch = min(ends_epoch, started + duration)`), chỉ được thi **1 lần** (khóa ở cả app lẫn trigger SQLite `trg_exam_attempts_one_per_exam`), ẩn trường `isCorrect` khi đang thi, gửi heartbeat mỗi 15s, cảnh báo rời cửa sổ thi (`visibilitychange` -> `TAB_SWITCH`), ghi log đầy đủ lên `server.log` và `student.log`.
  - **`PRACTICE` (Luyện tập)**: `duration_seconds = 0` (không giới hạn thời lượng riêng mỗi lượt trong khung giờ mở phòng), không hiện nhãn trạng thái **Đang thi** trên UI phòng/dashboard/phòng chờ, được làm lại nhiều lần, được bấm **Xem đáp án / Ẩn đáp án** ngay khi làm, không ghi log kiểm toán server, không tính lỗi chuyển tab; **giáo viên không giám sát, không xem bảng điểm (`results`) và không xem chi tiết bài làm** của phòng luyện tập.
- **Nộp bài**:
  - Nộp chủ động (có hộp thoại xác nhận) hoặc tự động nộp khi hết giờ / nhận broadcast `EXAM_ENDED`.
  - Server cho phép **ân hạn 2 giây** đường truyền (`SUBMIT_GRACE_PERIOD_SEC = 2`) trước khi khóa chỉnh sửa đáp án và tự thu bài quá hạn.

#### 4. Chấm điểm, Số liệu bài làm & Xem lại đáp án
- Chấm tự động theo **so khớp tập hợp chính xác** (`SINGLE_CHOICE` và `MULTIPLE_CHOICE`): đúng khi tập phương án đã chọn trùng khớp hoàn toàn tập đáp án đúng.
- Thang điểm **10** (làm tròn 2 chữ số thập phân) và tỷ lệ `%` số câu đúng, kèm thống kê theo chủ đề.
- Trang **Số liệu bài làm** (`/student/rooms/:roomId/summary?attemptId=<id>`) có 2 tab:
  - **Số liệu**: thông tin thí sinh, điểm thang 10, tổng số câu / đã trả lời / đúng, thời điểm nộp.
  - **Nhật ký bài làm**: đọc trực tiếp từ tệp cục bộ `client/data/logs/student/student.log` (lọc theo `username + roomId + attemptId`), hỗ trợ lọc nhóm sự kiện, tìm kiếm và **Tải `.txt`**.
- Trang **Xem lại đáp án** (`/student/rooms/:roomId/review?attemptId=<id>`): hiển thị Đúng / Sai / Bỏ trống và đáp án chuẩn của từng câu sau khi bài đã nộp.

#### 5. Lịch sử làm bài (`/student/history`)
- Hiển thị bảng 8 cột gồm các lượt `EXAM` và `PRACTICE` của chính sinh viên (chế độ/mã phòng, tên bài, **môn học** lấy qua `LEFT JOIN question_banks -> subjects`, thời gian nộp hoặc bắt đầu, số câu đúng & `%`, điểm thang 10, trạng thái `SUBMITTED` / `AUTO_SUBMITTED` / `IN_PROGRESS` / `ABANDONED`, và nút **Xem lại** — ẩn với `ABANDONED`).
- Server ẩn điểm và số câu đúng nếu bài vẫn đang `IN_PROGRESS`.

#### 6. Hồ sơ cá nhân, Đổi mật khẩu & Đăng xuất (`/profile`)
- **Họ tên hiển thị**, **Tên đăng nhập** và **Email** đều cố định chỉ đọc (đã bỏ thanh tóm tắt `Mã · Họ tên · Vai trò` và hậu tố `(Cố định)` bên trong giá trị input); server chặn hoàn toàn `action="update-profile"` (`handle_update_profile`).
- Đổi mật khẩu (hiện trên UI đối với tài khoản **Sinh viên**): nhập đúng mật khẩu hiện tại, mật khẩu mới tối thiểu 6 ký tự; đổi thành công sẽ sinh salt mới, xóa rỗng `temp_password` và kiểm tra kết quả cập nhật SQL (`db_run_and_close(st) == 1`).
- Đăng xuất: thu hồi token khỏi `g_sessions`, xóa phiên cục bộ (`active_exam_session.json`) và quay về `/login`.

#### 7. Bảng điểm tổng hợp, Bảng vinh danh & Báo cáo sự cố
- **Bảng điểm tổng hợp (`/student/scores`)**: chỉ dành cho sinh viên; mặc định lọc theo học kỳ hiện tại kèm **tag lọc theo từng học kỳ** hoặc **Tất cả học kỳ**, hiển thị điểm trung bình từng môn của các phòng `EXAM` đã kết thúc.
- **Bảng vinh danh Top 5 (`/student/honor-roll`)**: chỉ dành cho sinh viên; mặc định lọc theo học kỳ hiện tại kèm **tag lọc theo từng học kỳ** hoặc **Tất cả học kỳ**, xếp hạng Top 5 theo trung bình cộng điểm TB các môn đã thi (empty state: *"Chưa có dữ liệu điểm thi phù hợp."*).
- **Báo cáo sự cố (`/student/reports`)**: sinh viên chỉ gửi biểu mẫu lỗi hệ thống `SYSTEM` (không hiển thị danh sách báo cáo hay tab trạng thái). Tại trang **Kết quả** (`StudentExamSummaryPage`) và **Xem lại đáp án** (`StudentExamReviewPage`) có nút tắt **Báo cáo sự cố** / **Báo cáo câu hỏi này** mở modal gắn sẵn tag `EXAM` / `QUESTION`.

---

### C. Giáo viên

#### 1. Học vụ & Ngân hàng câu hỏi (`/teacher/academic`, `/teacher/question-banks`)
- Quản lý **Học kỳ**, **Môn học** và **Ngân hàng câu hỏi** theo quan hệ **1 môn học — 1 ngân hàng** (`UNIQUE(subject_id)`). *(Chức năng nhân bản ngân hàng `clone-bank` hiện không hỗ trợ và bị server từ chối.)*
- Trong chi tiết ngân hàng (`/teacher/question-banks/:bankId`):
  - Tìm kiếm, lọc theo **Độ khó** (`EASY` / `MEDIUM` / `HARD`) và **Chủ đề**.
  - Thêm / sửa / xóa mềm (`ARCHIVED`) câu hỏi `SINGLE_CHOICE` hoặc `MULTIPLE_CHOICE` với **2 đến 8 phương án** (`A`–`H`).
  - **Clone-on-Edit**: nếu câu hỏi đã từng xuất hiện trong `attempt_answers`, khi sửa server sẽ chuyển bản cũ sang `ARCHIVED` và tạo bản mới `ACTIVE` để bảo toàn lịch sử điểm cũ.
  - **Chống trùng câu hỏi**: trigger SQLite `trg_questions_ignore_duplicate` tự động bỏ qua câu `ACTIVE` trùng nội dung (chuẩn hóa `trim` / hoa thường) trong cùng ngân hàng và tăng `skippedCount` khi import.
  - **Import / Export Excel (`.xlsx`)**: xem [client/templates/README.md](client/templates/README.md) (`mau-nhap-cau-hoi.xlsx`, cấm `.csv`).

#### 2. Quản lý Sinh viên & Phân công vào phòng
- **Đăng ký sinh viên (`/teacher/students/import`)**:
  - Thêm lẻ thủ công hoặc nhập hàng loạt từ **Excel (`.xlsx`)** (`mau-nhap-sinh-vien.xlsx`, cấm `.csv`).
  - Bắt buộc đủ 3 cột `Tên đăng nhập`, `Họ và tên`, `Email` (có `@`; toàn bộ UI, test và 2 file `.xlsx` mẫu đã bỏ nhãn `MSSV` / `Mã sinh viên`). Tài khoản mới tạo (thêm lẻ hoặc nhập Excel hàng loạt) dùng mật khẩu mặc định cố định **`password123`** (sinh viên tự vào `/profile` đổi lại); mật khẩu tạm bị xóa sau khi sinh viên tự đổi mật khẩu và **không hiển thị plaintext `mk tạm` trên dòng danh sách**.
- **Phân sinh viên vào phòng (`/teacher/rooms/:roomId/assign`)**:
  - Tìm theo tên/tên đăng nhập, tick chọn danh sách và lưu (`assign`), hoặc nạp nhanh bằng Excel `.xlsx` (`mau-phan-cong-sinh-vien.xlsx`, `import-assign`: tài khoản chưa có tự tạo mới rồi gắn vào phòng; tài khoản đã có giữ nguyên và gắn vào phòng).
  - Kiểm tra trần `maxParticipants` trong transaction `BEGIN IMMEDIATE` (vượt giới hạn sẽ `ROLLBACK`).
  - Nút **Xóa** sinh viên chặn xóa nếu sinh viên đã có lịch sử làm bài (`ON DELETE RESTRICT`).
  - Tại `/teacher/students/import` có ô **tra cứu tài khoản** (`Tra theo tên, tài khoản, email...`), nút lọc **`Chờ reset MK (N)`** (không bị kẹt `(0/N)` sau khi reset SV cuối cùng) và nút **Reset MK** đặt lại mật khẩu cố định **`password123`** (hiện toast thông báo tạm thời, đánh dấu xong yêu cầu **Chờ reset MK** và thu hồi phiên cũ).
- **Báo cáo sinh viên**:
  - **Danh sách báo cáo (`/teacher/reports`)**: chỉ dành cho giáo viên (`list-reports` ẩn `PASSWORD_RESET`); lọc theo 3 trạng thái **`OPEN` / `RESOLVED` / `REJECTED`** và phân loại **`SYSTEM` / `EXAM` / `QUESTION`**; cập nhật trạng thái kèm ghi chú phản hồi **`teacher_note`** (bắt buộc nhập lý do khi `REJECTED`, `action="update-report"`).

#### 3. Tạo, Chỉnh sửa & Quản lý Phòng thi (`/teacher/rooms`)
- **Danh sách phòng**: thanh bộ lọc gồm `Tất cả`, `Chờ thi`, `Đang thi`, `Đã kết thúc` (3 tab trạng thái chỉ lọc phòng `EXAM`) và tab riêng **`Luyện tập`** (phòng `PRACTICE` không hiện badge `Đang thi`).
- **Tạo / sửa phòng** (`/teacher/rooms/create`, `/teacher/rooms/:roomId/edit`):
  - Mỗi lần tạo **1 phòng** gắn với `bankId` (lọc theo học kỳ hiện tại khi tạo mới), tên phòng, chế độ (`EXAM` / `PRACTICE`), sức chứa (`maxParticipants`: tối đa `250` trên UI), số câu hỏi mỗi đề (`1..64`) kèm phân bổ độ khó (`DifficultyMixControl`).
  - Thời lượng: **`EXAM`** từ `1–120` phút (`60–7200` giây trên server); **`PRACTICE`** tự ép `durationSeconds = 0`.
  - Khung giờ `startsAt` – `endsAt`: đối với `EXAM`, bắt buộc thỏa **`2 * (ends - starts) > 3 * duration`** (lớn hơn 1,5 lần thời lượng để phù hợp luật vào muộn 50%).
  - **Không có nút đóng phòng sớm thủ công**; phòng `EXAM` chỉ kết thúc tự động khi chạm `ends_epoch`.
  - **Xóa phòng**: chỉ xóa được khi phòng chưa có lượt làm bài nào (`exam_attempts`).
- Trang `/teacher/rooms/:roomId/questions`: quản lý nhanh câu hỏi thuộc ngân hàng gắn với phòng.

#### 4. Giám sát trực tiếp, Bảng điểm & Xuất Excel (`/teacher/rooms/:roomId/monitor`)
- Màn hình hợp nhất **Giám sát & Kết quả** **chỉ áp dụng cho phòng `EXAM`** (phòng `PRACTICE` trả `monitorRows=[]`, chặn xem `results` và chặn mở chi tiết bài làm của SV), gồm 2 tab:
  1. **Thí sinh & Điểm**:
     - Khi phòng chưa kết thúc: hiển thị 3 thẻ KPI (Thí sinh tham gia, Tổng câu hỏi đề thi, Thời gian còn lại theo `serverNow`).
     - Khi phòng `ENDED`: hiển thị 4 thẻ KPI tổng kết (**Đã nộp bài**, **Điểm trung bình**, **Điểm cao nhất**, **Tỉ lệ đạt >= 5.0** — điểm TB và tỉ lệ đạt tính trên toàn bộ SV đã chốt điểm, gồm cả `ABANDONED` 0 điểm).
     - **Biểu đồ phổ điểm theo số câu đúng** (`ScoreDistributionChart` — `Recharts BarChart`, cột liền nhau dạng histogram `barCategoryGap={0}`): hiển thị ngay trên bảng `Thí sinh & Điểm` khi phòng `ENDED` hoặc đã có ít nhất 1 bài được chấm (ẩn khi lỗi tải bảng điểm). Trục ngang là số câu đúng `0..maxQ` và tự động chia đều liên tiếp thành tối đa **15 cột** (`MAX_SCORE_BUCKETS = 15`), tô màu đỏ (`< 50%`), xanh dương (`50%–<80%`), xanh ngọc (`>= 80%`), kèm số thí sinh trên đỉnh cột, tooltip chi tiết và dòng tóm tắt `Dưới 5đ` / `Từ 5–<8đ` / `Từ 8–10đ`.
     - Bảng 8 cột cập nhật trực tiếp qua polling 5s (khi phòng chưa kết thúc) + 4 sự kiện broadcast PUSH (`EXAM_STARTED`, `EXAM_ENDED`, `TAB_SWITCH`, `STUDENT_SUBMITTED`). Khi có `TAB_SWITCH`, màn hình GV bật toast cảnh báo tức thì.
     - Bấm **Xuất Excel (`.xlsx`)** để tải `ket-qua-phong-<roomId>.xlsx`.
     - Bấm xem chi tiết từng bài làm tại `/teacher/rooms/:roomId/monitor/:attemptId`.
  2. **Log** (`/teacher/rooms/:roomId/monitor?tab=logs`, route cũ `/teacher/rooms/:roomId/logs` tự redirect về đây):
     - Tải trực tiếp từ `server/logs/server.log` theo từng lô tăng dần (`afterId`/`lastId`, tối đa `1 MiB` / `10.000` dòng mỗi lô) mỗi khi mở tab hoặc bấm **Cập nhật**; **không lưu tệp log cục bộ trên máy giáo viên**.
     - Lọc các dòng có token `roomId=<id>`, hỗ trợ tìm kiếm từ khóa, lọc theo nhóm sự kiện (Quản trị phòng, `TAB_SWITCH`, Kết nối Online/Offline/Timeout, Chọn/đổi đáp án, Bắt đầu/Nộp/Thu bài, Vào/rời phòng) và tải xuống **`log-phong-<roomId>.txt`**.

#### 5. Nhật ký hệ thống & phạm vi ghi log (`server/logs/server.log` và `client/data/logs/student/student.log`)
- **Trang `/teacher/logs` đã được gỡ bỏ**; toàn bộ log server được ghi chung vào **1 tệp duy nhất `server/logs/server.log`**:
  - **Audit events (`log_activity`)**: `ROOM_CREATE`, `ROOM_UPDATE`, `ROOM_DELETE`, `ROOM_ASSIGN`, `ROOM_START`, `ROOM_END`, `JOIN_ROOM`, `LEAVE_ROOM`, `START_EXAM`, `ANSWER_CHANGE`, `TAB_SWITCH`, `OFFLINE`, `ONLINE`, `HEARTBEAT_TIMEOUT`, `FORCE_SUBMIT`, `AUTO_ZERO`, `SUBMIT_EXAM`. *(Các thao tác trong phòng `PRACTICE` không sinh log `START_EXAM` / `ANSWER_CHANGE` / `TAB_SWITCH` / `SUBMIT_EXAM`.)*
  - **Operational events (`log_server_event`)**: `SERVER_BOOT`, `LISTEN_FAIL`, `ACCEPT_FAIL`, `THREAD_CREATE_FAIL`, `MAX_CLIENTS`, `MAX_SESSIONS`, `BROADCAST_QUEUE_FULL`, `FRAME_RECV_FAIL`, `FRAME_SEND_FAIL`, `INVALID_FRAME`, `REQ_FAIL`, `AUTH_LOGIN_OK`, `AUTH_LOGIN_FAIL`, `LOG_READ_FAIL`, `ROOM_TIMER_FAIL` (mức `WARN`/`ERROR` được in đồng thời ra `stderr`).
  - **Format** (múi giờ Việt Nam `+07:00`, có mili-giây):
    - Audit: `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [ACTION] userId=<id> | <ip:port> | <metadata>`
    - Operational: `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [component] [ACTION] userId=<id> [seq=<id>] | <ip:port> | <metadata>`
- **Nhật ký cục bộ sinh viên (`client/data/logs/student/student.log`)**: ghi các sự kiện phía client (`AUTH_LOGIN_OK/FAIL`, `AUTH_LOGOUT`, `JOIN_ROOM`, `LEAVE_ROOM`, `SESSION_START`, `ANSWER_SUBMIT_OK/ERROR`, `FLAG_TOGGLE`, `TAB_SWITCH`, `NETWORK_DISCONNECTED`, `NETWORK_RECONNECTED`, `EXAM_SUBMIT_OK/ERROR`) và hiển thị trong tab **Nhật ký bài làm** ở trang Số liệu bài làm (cho tải `.txt`).

---

### D. Các quy trình tự động của hệ thống

1. **Luồng nền 1 giây (`timer_thread_fn` -> `auto_finish_expired_rooms`)**:
   - Tự mở phòng `WAITING` -> `RUNNING` khi tới `starts_epoch` (chưa quá `ends_epoch`).
   - Tự đóng phòng `WAITING`/`RUNNING` -> `ENDED` khi tới `ends_epoch`, chấm `AUTO_SUBMITTED` cho bài đang làm dở và chấm `0` điểm (`ABANDONED`, ghi `AUTO_ZERO`) cho sinh viên được phân công vào phòng `EXAM` nhưng chưa tạo lượt thi.
   - Tự nộp các lượt thi cá nhân quá `deadline_epoch + 2` giây ân hạn.
   - Quét thí sinh mất heartbeat quá `35` giây (`HEARTBEAT_TIMEOUT_SEC`) trong phòng `EXAM` `RUNNING`, đánh dấu `OFFLINE` trong RAM `g_presence` và ghi `HEARTBEAT_TIMEOUT`.
   - Mọi broadcast TCP được thực hiện **sau khi mở khóa `g_db_mutex`** để tránh giữ khóa DB khi I/O mạng chậm.
2. **Bảo mật cơ bản (mức đồ án học thuật)**:
   - Mật khẩu băm bằng OpenSSL `SHA256(salt + password)` với salt 8 byte hex ngẫu nhiên (`rand()` gieo mầm bằng `srand(time(NULL))`).
   - Token phiên dài 32 byte (64 ký tự hex) lưu trong `g_sessions` trên RAM để khôi phục danh tính khi client reconnect TCP.
   - Đáp án đúng (`isCorrect`) chỉ được trả về client khi bài thi đã kết thúc hoặc đang ở phòng `PRACTICE`.

---

## 5. Lưu ý nghiệp vụ & giới hạn hiện tại cần biết

1. **Hồ sơ cá nhân & đổi mật khẩu**: Họ tên, Tên đăng nhập và Email đều bị khóa cố định (cả UI lẫn backend `handle_update_profile`); màn hình `/profile` chỉ hiển thị biểu mẫu đổi mật khẩu cho tài khoản **Sinh viên** (giáo viên không có form đổi mật khẩu trên UI, dù API backend hỗ trợ mọi user đã đăng nhập).
2. **Mật khẩu tạm & mật mã học thuật**: cột `users.temp_password` vẫn lưu plaintext trong DB/API phục vụ demo (UI danh sách SV `/teacher/students/import` đã **bỏ hiển thị `mk tạm`**; cột tự xóa khi sinh viên tự đổi mật khẩu); việc sinh ngẫu nhiên dùng `rand()`/`srand(time(NULL))` và băm `SHA256` 1 vòng thay vì CSPRNG (`RAND_bytes`) và KDF chậm (Argon2/bcrypt).
3. **Phân quyền & phạm vi log phía Server**:
   - Đã chặn kết nối TCP ẩn danh (`user_id <= 0`) trên `require_teacher()`, `handle_attempt_get_result()`, `handle_attempt_submit_exam()` và `handle_question_query()` (chặn SV và ẩn danh đọc đáp án qua `question_query`).
   - Điểm còn tồn tại: `handle_bank_list()` (`bank_manager.c`) chưa chặn ẩn danh/`STUDENT` lấy `questions`/`isCorrect` theo `bankId`; `handle_get_audit_logs()` chưa lọc `roomId=<id>` tại server và chưa chặn phòng `PRACTICE`; chưa kiểm tra `owner_id` giữa các giáo viên; `honor_roll.c`/`score_summary.c` fallback về `ALL` khi truyền `semesterId <= 0`.
4. **Phiên đăng nhập `g_sessions` & tệp log**: `g_sessions` nằm trong RAM (mất khi khởi động lại server, tối đa `512` phiên); `server/logs/server.log` và `client/data/logs/student/student.log` hiện chưa có cơ chế xoay vòng (log rotation).
5. **Chế độ mất mạng giữa bài thi**: đề thi và đáp án đã nhập được giữ trong `client/data/active_exam_session.json` để khôi phục khi reload, và `exam_client` tự reconnect TCP mỗi 2 giây; tuy nhiên phía UI không còn hàng đợi tự gửi bù ngầm khi có mạng lại (`useExamOfflineSync` đã được gỡ).
6. **Kiểm thử frontend**: `ReportsPage.test.tsx:201` hiện vẫn còn kỳ vọng cũ (SV thấy tab `'Đã xử lý (1)'`); nếu thư mục repo đi qua NTFS junction trên Windows, cần chạy `npx vitest run` từ đường dẫn thật.
