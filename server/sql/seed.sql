-- ============================================================================
-- Dữ liệu mẫu demo cho hệ thống mooc-clone (khớp schema SQLite3 v2 — 12 bảng)
-- Khởi tạo bằng lệnh: cd server && make seed
-- Lưu ý: các giá trị epoch tính tương đối theo strftime('now') lúc nạp dữ liệu
--        để phòng WAITING/RUNNING luôn mở đúng trạng thái ngay sau khi seed.
-- ============================================================================
-- Tài khoản demo:
--   admin                                        : admin (giữ nguyên từ schema.sql)
--   teacher_le / student_alice / student_bob     : password123
--   teacher / 20235760 / 20235761                : 123456
-- Đảm bảo SQLite kiểm tra mọi ràng buộc khóa ngoại trong quá trình nạp dữ liệu mẫu
PRAGMA foreign_keys = ON;

-- Bọc toàn bộ seed trong 1 transaction nguyên tử: lỗi giữa chừng sẽ rollback sạch
BEGIN TRANSACTION;

-- ============================================================================
-- 1. Users (id = 1 'admin' giữ nguyên mật khẩu 'admin' từ schema.sql)
-- ============================================================================
-- Sử dụng INSERT OR IGNORE để có thể chạy lại an toàn nếu id/username đã tồn tại
-- Nhóm tài khoản giáo viên (id 2..3) và sinh viên (id 4..7); cột temp_password để rỗng
INSERT OR IGNORE INTO users (id, username, email, password_hash, salt, display_name, system_role, status, temp_password, created_at) VALUES
(2, 'teacher_le',    'teacher.le@mooc.local',      'ca53b91e7a8dbd50234322fdc709495343c7eebb3ab1089e1acb9397b6541e35', 'b2c3d4e5f6070809', 'Thầy Lê Văn Hướng',    'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 days')),
(3, 'teacher',       'teacher@mooc.edu.vn',        '4a2d0bbf7cf63b92c56697cafd9509641194934dfb0cd0c9c3bc81ecd469ba80', 'c3d4e5f60708090a', 'TS. Nguyễn Văn Giảng', 'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(4, 'student_alice', 'alice@mooc.local',           'ba3a861dc7c73d63abf5ac5e6d6db5c101eef0a6a295cd5b55efd0070fa61b76', 'd4e5f60708090a0b', 'Nguyễn Thị Alice',     'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(5, 'student_bob',   'bob@mooc.local',             '79994230eefc6559ed533dee733852dbc5a8f5a982073bb7549d165f5dcaf308', 'e5f60708090a0b0c', 'Trần Văn Bob',         'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(6, '20235760',      'a.nv235760@sis.hust.edu.vn', 'e322f86cc56682c764b0e617006bafbb1e024fae2bacaedadc89def51be94c77', '1122334455667788', 'Nguyễn Văn A',         'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days')),
(7, '20235761',      'b.tt235761@sis.hust.edu.vn', '064c8db0a5f8a8b053868baa7c7fdd2b006109f13da1f5ce6b95c7a3fed15ec1', '9988776655443322', 'Trần Thị B',           'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days'));

-- ============================================================================
-- 2. Semesters, Subjects & Question Banks
-- ============================================================================
-- 3 học kỳ mẫu; duy nhất học kỳ '2025-2' (id = 1) có is_current = 1
INSERT OR IGNORE INTO semesters (id, code, is_current) VALUES
(1, '2025-2', 1),
(2, '2025-1', 0),
(3, '2024-2', 0);

-- 5 môn học mẫu: 4 môn thuộc kỳ hiện tại 2025-2, 1 môn (IT4015) thuộc kỳ trước 2025-1
INSERT OR IGNORE INTO subjects (id, code, name, semester_id) VALUES
(1, 'IT4062', 'Lập trình mạng',                      1),
(2, 'IT3090', 'Cơ sở dữ liệu',                       1),
(3, 'IT3030', 'Kiến trúc máy tính',                  1),
(4, 'IT4409', 'Công nghệ Web và dịch vụ trực tuyến', 1),
(5, 'IT4015', 'Nhập môn An toàn thông tin',          2);

-- 5 ngân hàng câu hỏi tương ứng 1-1 với 5 môn học ở trên (subject_id từ 1 đến 5)
INSERT OR IGNORE INTO question_banks (id, subject_id, description, owner_id, updated_at) VALUES
(1, 1, 'Bộ câu hỏi lập trình mạng POSIX, framing và đa luồng',  1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(2, 2, 'Bộ câu hỏi thiết kế CSDL chuẩn 3NF và WAL',            1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 3, 'Tổng hợp Kiến trúc máy tính, Web và An toàn thông tin', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days')),
(4, 4, 'Ngân hàng câu hỏi Công nghệ Web và dịch vụ trực tuyến', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days')),
(5, 5, 'Ngân hàng câu hỏi Nhập môn An toàn thông tin',          2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days'));

-- ============================================================================
-- 3. Questions (20 câu SINGLE_CHOICE) & Question Options (80 đáp án)
-- ============================================================================
-- Nhóm 1 (bank_id = 1, IT4062): 6 câu Mạng máy tính (2 EASY, 2 MEDIUM, 2 HARD)
INSERT OR IGNORE INTO questions (id, bank_id, topic, difficulty, question_type, content, status, created_by, created_at) VALUES
(1,  1, 'Mạng máy tính',      'EASY',   'SINGLE_CHOICE', 'Giao thức nào đảm bảo truyền dữ liệu tin cậy theo thứ tự qua kết nối TCP/IP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(2,  1, 'Mạng máy tính',      'EASY',   'SINGLE_CHOICE', 'Hàm POSIX nào dùng để gắn socket với địa chỉ IP và cổng lắng nghe?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(3,  1, 'Mạng máy tính',      'MEDIUM', 'SINGLE_CHOICE', 'Vì sao cần đóng khung gói tin (length-prefixed framing) trên luồng TCP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(4,  1, 'Mạng máy tính',      'MEDIUM', 'SINGLE_CHOICE', 'Hàm htonl() trong lập trình mạng C dùng để làm gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(5,  1, 'Mạng máy tính',      'HARD',   'SINGLE_CHOICE', 'Khi nhiều pthread cùng ghi vào một socket client fd, giải pháp an toàn là gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(6,  1, 'Mạng máy tính',      'HARD',   'SINGLE_CHOICE', 'Cờ SO_REUSEADDR trước bind() giúp giải quyết vấn đề gì khi khởi động lại server?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),

-- Nhóm 2 (bank_id = 2, IT3090): 4 câu Cơ sở dữ liệu (2 EASY, 1 MEDIUM, 1 HARD)
(7,  2, 'Cơ sở dữ liệu',      'EASY',   'SINGLE_CHOICE', 'Dạng chuẩn 3NF trong cơ sở dữ liệu quan hệ yêu cầu điều kiện nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(8,  2, 'Cơ sở dữ liệu',      'EASY',   'SINGLE_CHOICE', 'Chế độ WAL (Write-Ahead Logging) trong SQLite mang lại lợi ích chính nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(9,  2, 'Cơ sở dữ liệu',      'MEDIUM', 'SINGLE_CHOICE', 'Vì sao nên dùng sqlite3_prepare_v2 + bind thay vì ghép chuỗi SQL trực tiếp?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(10, 2, 'Cơ sở dữ liệu',      'HARD',   'SINGLE_CHOICE', 'Thiết lập PRAGMA busy_timeout = 5000 trong SQLite có tác dụng gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

-- Nhóm 3 (bank_id = 3, IT3030): 4 câu Kiến trúc máy tính (1 EASY, 2 MEDIUM, 1 HARD)
(11, 3, 'Kiến trúc máy tính', 'EASY',   'SINGLE_CHOICE', 'Thanh ghi Program Counter (PC) lưu trữ thông tin gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(12, 3, 'Kiến trúc máy tính', 'MEDIUM', 'SINGLE_CHOICE', 'Bộ nhớ đệm Cache L1 thường có đặc điểm nào so với RAM chính?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(13, 3, 'Kiến trúc máy tính', 'MEDIUM', 'SINGLE_CHOICE', 'Pipeline trong CPU có thể gặp loại xung đột (hazard) nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(14, 3, 'Kiến trúc máy tính', 'HARD',   'SINGLE_CHOICE', 'Hiện tượng False Sharing xảy ra khi hai luồng CPU truy cập dữ liệu như thế nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

-- Nhóm 4 (bank_id = 3): 3 câu Lập trình Web (1 EASY, 1 MEDIUM, 1 HARD)
(15, 3, 'Lập trình Web',      'EASY',   'SINGLE_CHOICE', 'Trong React, hook nào dùng để đồng bộ dữ liệu bất đồng bộ từ bên ngoài sau khi render?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(16, 3, 'Lập trình Web',      'MEDIUM', 'SINGLE_CHOICE', 'WebSocket khác với HTTP Polling ở điểm nào cốt lõi nhất?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(17, 3, 'Lập trình Web',      'HARD',   'SINGLE_CHOICE', 'Để đồng hồ đếm ngược bài thi trên trình duyệt chống lệch giờ máy trạm, ta cần gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),

-- Nhóm 5 (bank_id = 3): 3 câu An toàn thông tin (1 EASY, 1 MEDIUM, 1 HARD)
(18, 3, 'An toàn thông tin',  'EASY',   'SINGLE_CHOICE', 'Vì sao khi băm mật khẩu bằng SHA-256 cần kết hợp thêm chuỗi Salt ngẫu nhiên?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(19, 3, 'An toàn thông tin',  'MEDIUM', 'SINGLE_CHOICE', 'Hàm nào của OpenSSL dùng để sinh byte ngẫu nhiên an toàn về mặt mật mã?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),
(20, 3, 'An toàn thông tin',  'HARD',   'SINGLE_CHOICE', 'Nguyên tắc tối thiểu nào ngăn thí sinh gian lận biết trước đáp án khi đang thi?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days'));

-- 80 phương án trả lời (4 phương án/câu x 20 câu); mỗi câu SINGLE_CHOICE có đúng 1 is_correct=1
INSERT OR IGNORE INTO question_options (id, question_id, content, position, is_correct) VALUES
(1,  1, 'UDP', 1, 0),
(2,  1, 'TCP', 2, 1),
(3,  1, 'ICMP', 3, 0),
(4,  1, 'ARP', 4, 0),

(5,  2, 'connect()', 1, 0),
(6,  2, 'bind()', 2, 1),
(7,  2, 'accept()', 3, 0),
(8,  2, 'recv()', 4, 0),

(9,  3, 'TCP là luồng byte liên tục, có thể dính hoặc cắt gói khi recv()', 1, 1),
(10, 3, 'TCP tự động tách từng thông điệp JSON theo dấu xuống dòng', 2, 0),
(11, 3, 'Để giảm băng thông DNS', 3, 0),
(12, 3, 'Vì hệ điều hành không hỗ trợ JSON', 4, 0),

(13, 4, 'Đổi thứ tự byte số nguyên 32-bit từ Host sang Network (Big-Endian)', 1, 1),
(14, 4, 'Chuyển tên miền sang địa chỉ IPv4', 2, 0),
(15, 4, 'Mã hóa payload JSON bằng Base64', 3, 0),
(16, 4, 'Mở khóa mutex đa luồng', 4, 0),

(17, 5, 'Bảo vệ thao tác ghi socket của client đó bằng pthread_mutex_t riêng', 1, 1),
(18, 5, 'Gọi sleep(1) trước mỗi lần send()', 2, 0),
(19, 5, 'Tạo lại socket mới sau mỗi byte', 3, 0),
(20, 5, 'Bỏ qua giá trị trả về của send()', 4, 0),

(21, 6, 'Cho phép bind lại cổng ngay khi socket cũ đang ở trạng thái TIME_WAIT', 1, 1),
(22, 6, 'Tăng kích thước MTU lên 64KB', 2, 0),
(23, 6, 'Tự động mã hóa TLS cho kết nối TCP', 3, 0),
(24, 6, 'Chặn các kết nối từ mạng LAN', 4, 0),

(25, 7, 'Đạt 2NF và không có phụ thuộc bắc cầu của thuộc tính không khóa vào khóa chính', 1, 1),
(26, 7, 'Mọi cột đều phải là kiểu TEXT', 2, 0),
(27, 7, 'Không được sử dụng khóa ngoại FOREIGN KEY', 3, 0),
(28, 7, 'Chỉ có tối đa 3 bảng trong CSDL', 4, 0),

(29, 8, 'Cho phép đọc đồng thời không chặn người ghi và tăng tốc độ commit', 1, 1),
(30, 8, 'Tự động sao lưu CSDL lên đám mây', 2, 0),
(31, 8, 'Thay thế hoàn toàn chỉ mục B-Tree', 3, 0),
(32, 8, 'Xóa dữ liệu cũ sau mỗi 5 phút', 4, 0),

(33, 9, 'Ngăn chặn lỗi SQL Injection và tái sử dụng kế hoạch thực thi truy vấn', 1, 1),
(34, 9, 'Để tự động nén tệp ảnh trong SQLite', 2, 0),
(35, 9, 'Vì SQLite không hỗ trợ chuỗi UTF-8', 3, 0),
(36, 9, 'Để bỏ qua khóa ngoại khi INSERT', 4, 0),

(37, 10, 'Chờ tối đa 5000ms khi DB bị khóa tạm thời trước khi trả về SQLITE_BUSY', 1, 1),
(38, 10, 'Ngắt kết nối TCP sau 5 giây không hoạt động', 2, 0),
(39, 10, 'Xóa toàn bộ WAL log mỗi 5 giây', 3, 0),
(40, 10, 'Giới hạn truy vấn SELECT tối đa 5000 dòng', 4, 0),

(41, 11, 'Địa chỉ của lệnh tiếp theo cần thực thi', 1, 1),
(42, 11, 'Kết quả phép nhân dấu phẩy động gần nhất', 2, 0),
(43, 11, 'Kích thước vùng nhớ Heap của tiến trình', 3, 0),
(44, 11, 'Số lượng lõi vật lý của CPU', 4, 0),

(45, 12, 'Dung lượng nhỏ hơn nhưng tốc độ truy cập nhanh hơn rất nhiều', 1, 1),
(46, 12, 'Lưu dữ liệu bền vững ngay cả khi mất điện', 2, 0),
(47, 12, 'Chỉ dùng cho thiết bị lưu trữ NVMe', 3, 0),
(48, 12, 'Có độ trễ cao hơn RAM chính', 4, 0),

(49, 13, 'Structural, Data và Control Hazard', 1, 1),
(50, 13, 'Chỉ xảy ra với bộ nhớ ngoài USB', 2, 0),
(51, 13, 'Lỗi tràn cổng TCP khi dùng Ethernet', 3, 0),
(52, 13, 'Xung đột tên biến trong CSS', 4, 0),

(53, 14, 'Ghi vào các biến khác nhau nhưng nằm chung một Cache Line', 1, 1),
(54, 14, 'Đọc cùng một tệp cấu hình chỉ đọc trên ổ đĩa', 2, 0),
(55, 14, 'Dùng mutex quá nhanh trên 1 lõi CPU', 3, 0),
(56, 14, 'Cấp phát bộ nhớ trên Stack quá 1MB', 4, 0),

(57, 15, 'useEffect', 1, 1),
(58, 15, 'useId', 2, 0),
(59, 15, 'useDebugValue', 3, 0),
(60, 15, 'useImperativeHandle', 4, 0),

(61, 16, 'Giữ kênh song công liên tục, Server chủ động đẩy dữ liệu tức thì', 1, 1),
(62, 16, 'Không sử dụng giao thức TCP ở tầng giao vận', 2, 0),
(63, 16, 'Chỉ gửi được tệp hình ảnh nhị phân', 3, 0),
(64, 16, 'Tự động lưu mật khẩu vào localStorage', 4, 0),

(65, 17, 'Dùng serverNow và endsAt từ máy chủ để tính độ lệch clockOffsetMs', 1, 1),
(66, 17, 'Tin tưởng hoàn toàn đồng hồ hệ thống của trình duyệt', 2, 0),
(67, 17, 'Tắt toàn bộ nút điều hướng câu hỏi', 3, 0),
(68, 17, 'Tăng tốc độ khung hình CSS animation', 4, 0),

(69, 18, 'Chống tấn công Rainbow Table và khiến hai mật khẩu giống nhau có hash khác nhau', 1, 1),
(70, 18, 'Giúp giải mã ngược ra mật khẩu gốc dễ dàng hơn', 2, 0),
(71, 18, 'Giảm độ dài chuỗi hash xuống 8 ký tự', 3, 0),
(72, 18, 'Để lưu mật khẩu dạng văn bản thuần trong log', 4, 0),

(73, 19, 'RAND_bytes()', 1, 1),
(74, 19, 'strcpy()', 2, 0),
(75, 19, 'atoi()', 3, 0),
(76, 19, 'printf()', 4, 0),

(77, 20, 'Không trả về trường isCorrect cho client khi bài thi chưa nộp/chưa kết thúc', 1, 1),
(78, 20, 'Gửi toàn bộ đáp án đúng trong HTML ban đầu để tiện chấm offline', 2, 0),
(79, 20, 'Ẩn nút nộp bài trên giao diện', 3, 0),
(80, 20, 'Tắt kiểm tra token ở router', 4, 0);

-- ============================================================================
-- 4. Exam Rooms (schema v2: bỏ room_code, bắt buộc bank_id và khung giờ starts/ends;
--    ràng buộc CHECK: ends_epoch - starts_epoch > 1.5 * duration_seconds)
-- ============================================================================
INSERT OR IGNORE INTO exam_rooms
(id, owner_id, bank_id, mode, name, description, topic, easy_count, medium_count, hard_count, status, duration_seconds, max_participants, starts_at, ends_at, starts_epoch, ends_epoch, ended_at, created_at)
VALUES
-- Phòng 1: EXAM đang WAITING (mở sau 10 phút, đóng sau 70 phút; span 3600 > 1.5*1800)
(1, 1, 1, 'EXAM', 'Kiểm tra giữa kỳ Mạng máy tính',
 'Phòng thi chính thức môn Lập trình mạng (IT4062) — Tự động mở đúng giờ bắt đầu',
 'Mạng máy tính', 2, 2, 1, 'WAITING', 1800, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+10 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+70 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) + 600,
 CAST(strftime('%s', 'now') AS INTEGER) + 4200,
 NULL,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours')),

-- Phòng 2: EXAM đang RUNNING (đã mở 5 phút, còn 115 phút; span 7200 > 1.5*3600)
(2, 2, 1, 'EXAM', 'Thực hành TCP Socket & Đa luồng',
 'Phòng thi đang diễn ra — Hỗ trợ vào thi và đồng bộ đồng hồ thời gian thực',
 'Mạng máy tính', 2, 2, 1, 'RUNNING', 3600, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+115 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) - 300,
 CAST(strftime('%s', 'now') AS INTEGER) + 6900,
 NULL,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hours')),

-- Phòng 3: EXAM đã ENDED (cách đây 2 ngày, span 3600 > 1.5*1800, có 3 bài đã nộp)
(3, 1, 2, 'EXAM', 'Thi thử Cơ sở dữ liệu 3NF',
 'Phòng thi đã hoàn tất và công bố kết quả chấm điểm',
 'Cơ sở dữ liệu', 2, 1, 1, 'ENDED', 1800, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+60 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) - 172800,
 CAST(strftime('%s', 'now') AS INTEGER) - 169200,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+60 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),

-- Phòng 4: EXAM đang WAITING (mở sau 15 phút, tối đa 50 SV, chỉ phân công id 4 và 6 để demo chặn SV chưa gán)
(4, 3, 3, 'EXAM', 'Đánh giá An toàn thông tin',
 'Phòng thi chuyên đề bảo mật mật khẩu & phiên TCP',
 'An toàn thông tin', 1, 1, 1, 'WAITING', 1200, 50,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+15 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+60 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) + 900,
 CAST(strftime('%s', 'now') AS INTEGER) + 3600,
 NULL,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 minutes')),

-- Phòng 5: PRACTICE đang RUNNING (duration=0 không giới hạn giờ, max_participants=NULL)
(5, 1, 1, 'PRACTICE', 'Luyện tập Mạng máy tính',
 'Phòng luyện tập tự do môn Lập trình mạng (IT4062) — Không giới hạn thời gian',
 'Mạng máy tính', 2, 2, 0, 'RUNNING', 0, NULL,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+30 days'),
 CAST(strftime('%s', 'now') AS INTEGER) - 172800,
 CAST(strftime('%s', 'now') AS INTEGER) + 2592000,
 NULL,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'));

-- ============================================================================
-- 5. Room Members (danh sách phân công và trạng thái vào phòng chờ)
-- ============================================================================
-- Mọi phòng đều riêng tư: is_assigned = 1 cho SV được phân công.
-- Phòng 1, 2, 3, 5 gán sẵn cả 4 SV mẫu (id 4..7); phòng 4 chỉ gán Alice (4) và 20235760 (6).
INSERT OR IGNORE INTO room_members (room_id, user_id, is_assigned, joined_at) VALUES
(1, 4, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hours')),
(1, 5, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-50 minutes')),
(1, 6, 1, NULL),
(1, 7, 1, NULL),
(2, 4, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes')),
(2, 5, 1, NULL),
(2, 6, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 minutes')),
(2, 7, 1, NULL),
(3, 4, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 5, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 6, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 7, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(4, 4, 1, NULL),
(4, 6, 1, NULL),
(5, 4, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days')),
(5, 5, 1, NULL),
(5, 6, 1, NULL),
(5, 7, 1, NULL);

-- ============================================================================
-- 6. Exam Attempts (kèm snapshot điểm số score10 / correct_count / total_questions)
-- ============================================================================
-- Lượt 1: Alice (4) nộp phòng CSDL #3 — 3/4 câu đúng = 7.5 điểm
-- Lượt 2: Alice (4) luyện tập phòng PRACTICE #5 — 4/4 câu đúng = 10.0 điểm (deadline rỗng/0)
-- Lượt 3: 20235760 (6) nộp phòng CSDL #3 — 4/4 câu đúng = 10.0 điểm
-- Lượt 4: 20235761 (7) tự động thu bài phòng CSDL #3 — 2 đúng, 1 sai, 1 bỏ trống = 5.0 điểm
INSERT OR IGNORE INTO exam_attempts
(id, user_id, room_id, status, started_at, deadline_at, deadline_epoch, submitted_at, graded_at, score10, correct_count, total_questions)
VALUES
(1, 4, 3, 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes'),
 7.5, 3, 4),

(2, 4, 5, 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days'),
 '', 0,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+12 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+12 minutes'),
 10.0, 4, 4),

(3, 6, 3, 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes'),
 10.0, 4, 4),

(4, 7, 3, 'AUTO_SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 CAST(strftime('%s', 'now') AS INTEGER) - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 5.0, 2, 4);

-- ============================================================================
-- 7. Attempt Answers & Attempt Answer Options (tách phương án đã chọn theo chuẩn 1NF)
-- ============================================================================
-- Mỗi lượt thi gồm 4 dòng câu hỏi với position 1..4 và cờ is_correct đã snapshot
INSERT OR IGNORE INTO attempt_answers (attempt_id, question_id, position, is_flagged, is_correct, answered_at) VALUES
(1, 7,  1, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+5 minutes')),
(1, 8,  2, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+10 minutes')),
(1, 9,  3, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+15 minutes')),
(1, 10, 4, 0, 0, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+20 minutes')),

(2, 1,  1, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+3 minutes')),
(2, 2,  2, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+6 minutes')),
(2, 3,  3, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+9 minutes')),
(2, 4,  4, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+11 minutes')),

(3, 7,  1, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+5 minutes')),
(3, 8,  2, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+10 minutes')),
(3, 9,  3, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+15 minutes')),
(3, 10, 4, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+20 minutes')),

(4, 7,  1, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+4 minutes')),
(4, 8,  2, 1, 0, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+8 minutes')),
(4, 9,  3, 1, 0, NULL),
(4, 10, 4, 0, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+16 minutes'));

-- Lựa chọn thực tế của thí sinh tách sang bảng attempt_answer_options (chuẩn 1NF)
-- Lượt 1 câu 10 chọn option 38 (sai); lượt 4 câu 8 chọn 30 (sai), câu 9 bỏ trống (không có dòng)
INSERT OR IGNORE INTO attempt_answer_options (attempt_id, question_id, option_id) VALUES
(1, 7,  25),
(1, 8,  29),
(1, 9,  33),
(1, 10, 38),

(2, 1,  2),
(2, 2,  6),
(2, 3,  9),
(2, 4,  13),

(3, 7,  25),
(3, 8,  29),
(3, 9,  33),
(3, 10, 37),

(4, 7,  25),
(4, 8,  30),
(4, 10, 37);

-- ============================================================================
-- 8. Audit Logs (chuẩn hóa room_id / attempt_id & metadata key=value)
-- ============================================================================
-- 5 bản ghi audit log mẫu dùng metadata key=value để minh họa màn hình xem log của giáo viên
INSERT OR IGNORE INTO audit_logs (id, actor_user_id, action, room_id, attempt_id, ip_address, metadata, occurred_at) VALUES
(1, 1, 'CREATE_ROOM', 1, NULL, '127.0.0.1', 'roomId=1',                             strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours')),
(2, 2, 'START_ROOM',  2, NULL, '127.0.0.1', 'roomId=2',                             strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 minutes')),
(3, 4, 'SUBMIT_EXAM', 3, 1,    '127.0.0.1', 'roomId=3 attemptId=1 score10=7.50',    strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes')),
(4, 6, 'SUBMIT_EXAM', 3, 3,    '127.0.0.1', 'roomId=3 attemptId=3 score10=10.00',   strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes')),
(5, 7, 'SUBMIT_EXAM', 3, 4,    '127.0.0.1', 'roomId=3 attemptId=4 score10=5.00 auto=1', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'));

-- ============================================================================
-- 9. Room Client Presence (trạng thái kết nối Online/Offline mẫu theo phòng)
-- ============================================================================
INSERT OR IGNORE INTO room_client_presence (room_id, user_id, connection_status, last_seen_epoch, last_seen_at) VALUES
(2, 4, 'OFFLINE', CAST(strftime('%s', 'now') AS INTEGER) - 600, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes')),
(2, 6, 'OFFLINE', CAST(strftime('%s', 'now') AS INTEGER) - 480, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 minutes')),
(3, 4, 'OFFLINE', CAST(strftime('%s', 'now') AS INTEGER) - 171000, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes')),
(3, 6, 'OFFLINE', CAST(strftime('%s', 'now') AS INTEGER) - 171000, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes')),
(3, 7, 'OFFLINE', CAST(strftime('%s', 'now') AS INTEGER) - 171000, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'));

-- Kết thúc và ghi bền vững toàn bộ dữ liệu mẫu vào CSDL SQLite3
COMMIT;
