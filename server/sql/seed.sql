-- ============================================================================
-- Dữ liệu nền sạch cho hệ thống mooc-clone (khớp schema SQLite3 v3)
-- Khởi tạo bằng lệnh: cd server && make seed
-- Phạm vi: Chỉ nạp dữ liệu danh mục nền sạch (users, semesters, subjects,
--   question_banks 1-1, 25 câu hỏi ACTIVE gồm cả SINGLE_CHOICE & MULTIPLE_CHOICE).
--   Không nạp sẵn phòng thi, lượt thi, nhật ký hay trạng thái presence giả lập
--   để mọi luồng kiểm thử/vận hành bắt đầu từ trạng thái sạch 100%.
-- ============================================================================
-- Tài khoản demo:
--   admin                                        : admin (tạo sẵn trong schema.sql)
--   teacher_le / student_alice / student_bob     : password123
--   teacher / 20235760 / 20235761                : 123456

-- Đảm bảo SQLite kiểm tra mọi ràng buộc khóa ngoại trong quá trình nạp dữ liệu
PRAGMA foreign_keys = ON;

-- Bọc toàn bộ seed trong 1 transaction nguyên tử: lỗi giữa chừng sẽ rollback sạch
BEGIN TRANSACTION;

-- ============================================================================
-- 1. Users (id = 1 'admin' giữ nguyên mật khẩu 'admin' từ schema.sql)
-- ============================================================================
INSERT OR IGNORE INTO users (id, username, email, password_hash, salt, display_name, system_role, status, temp_password, created_at) VALUES
(2, 'teacher_le',    'teacher.le@mooc.local',      'ca53b91e7a8dbd50234322fdc709495343c7eebb3ab1089e1acb9397b6541e35', 'b2c3d4e5f6070809', 'Thầy Lê Văn Hướng',    'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 days')),
(3, 'teacher',       'teacher@mooc.edu.vn',        '4a2d0bbf7cf63b92c56697cafd9509641194934dfb0cd0c9c3bc81ecd469ba80', 'c3d4e5f60708090a', 'TS. Nguyễn Văn Giảng', 'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(4, 'student_alice', 'alice@mooc.local',           'ba3a861dc7c73d63abf5ac5e6d6db5c101eef0a6a295cd5b55efd0070fa61b76', 'd4e5f60708090a0b', 'Nguyễn Thị Alice',     'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(5, 'student_bob',   'bob@mooc.local',             '79994230eefc6559ed533dee733852dbc5a8f5a982073bb7549d165f5dcaf308', 'e5f60708090a0b0c', 'Trần Văn Bob',         'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(6, '20235760',      'a.nv235760@sis.hust.edu.vn', 'e322f86cc56682c764b0e617006bafbb1e024fae2bacaedadc89def51be94c77', '1122334455667788', 'Nguyễn Văn A',         'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days')),
(7, '20235761',      'b.tt235761@sis.hust.edu.vn', '064c8db0a5f8a8b053868baa7c7fdd2b006109f13da1f5ce6b95c7a3fed15ec1', '9988776655443322', 'Trần Thị B',           'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days'));

-- ============================================================================
-- 2. Semesters, Subjects & Question Banks (bất biến 1 môn = 1 ngân hàng)
-- ============================================================================
-- Duy nhất học kỳ hiện tại '2025-2' (id = 1) có is_current = 1
INSERT OR IGNORE INTO semesters (id, code, is_current) VALUES
(1, '2025-2', 1),
(2, '2025-1', 0),
(3, '2024-2', 0);

INSERT OR IGNORE INTO subjects (id, code, name, semester_id) VALUES
(1, 'IT4062', 'Lập trình mạng',                      1),
(2, 'IT3090', 'Cơ sở dữ liệu',                       1),
(3, 'IT3030', 'Kiến trúc máy tính',                  1),
(4, 'IT4409', 'Công nghệ Web và dịch vụ trực tuyến', 1),
(5, 'IT4015', 'Nhập môn An toàn thông tin',          2);

INSERT OR IGNORE INTO question_banks (id, subject_id, description, owner_id, updated_at) VALUES
(1, 1, 'Ngân hàng câu hỏi Lập trình mạng POSIX, framing và đa luồng',  1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(2, 2, 'Ngân hàng câu hỏi Cơ sở dữ liệu chuẩn 3NF và SQLite WAL',      1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 3, 'Ngân hàng câu hỏi Kiến trúc máy tính, Cache và Pipeline',      2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days')),
(4, 4, 'Ngân hàng câu hỏi Công nghệ Web và dịch vụ trực tuyến',        1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days')),
(5, 5, 'Ngân hàng câu hỏi Nhập môn An toàn thông tin',                 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days'));

-- ============================================================================
-- 3. Questions (25 câu ACTIVE: 20 SINGLE_CHOICE + 5 MULTIPLE_CHOICE)
--    Phân bổ đúng 100% vào 5 ngân hàng; mỗi ngân hàng có đủ EASY/MEDIUM/HARD
--    và có ít nhất 1 câu MULTIPLE_CHOICE.
-- ============================================================================
INSERT OR IGNORE INTO questions (id, bank_id, topic, difficulty, question_type, content, status, created_by, created_at) VALUES
-- Ngân hàng 1 (IT4062 - Lập trình mạng): 7 câu (2 EASY, 3 MEDIUM, 2 HARD; 1 MULTI)
(1,  1, 'Mạng máy tính',      'EASY',   'SINGLE_CHOICE',   'Giao thức nào đảm bảo truyền dữ liệu tin cậy theo thứ tự qua kết nối TCP/IP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(2,  1, 'Mạng máy tính',      'EASY',   'SINGLE_CHOICE',   'Hàm POSIX nào dùng để gắn socket với địa chỉ IP và cổng lắng nghe?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(3,  1, 'Mạng máy tính',      'MEDIUM', 'SINGLE_CHOICE',   'Vì sao cần đóng khung gói tin (length-prefixed framing) trên luồng TCP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(4,  1, 'Mạng máy tính',      'MEDIUM', 'SINGLE_CHOICE',   'Hàm htonl() trong lập trình mạng C dùng để làm gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(5,  1, 'Mạng máy tính',      'HARD',   'SINGLE_CHOICE',   'Khi nhiều pthread cùng ghi vào một socket client fd, giải pháp an toàn là gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(6,  1, 'Mạng máy tính',      'HARD',   'SINGLE_CHOICE',   'Cờ SO_REUSEADDR trước bind() giúp giải quyết vấn đề gì khi khởi động lại server?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(21, 1, 'Mạng máy tính',      'MEDIUM', 'MULTIPLE_CHOICE', 'Những nhận định nào sau đây đúng về giao thức TCP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),

-- Ngân hàng 2 (IT3090 - Cơ sở dữ liệu): 5 câu (2 EASY, 2 MEDIUM, 1 HARD; 1 MULTI)
(7,  2, 'Cơ sở dữ liệu',      'EASY',   'SINGLE_CHOICE',   'Dạng chuẩn 3NF trong cơ sở dữ liệu quan hệ yêu cầu điều kiện nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(8,  2, 'Cơ sở dữ liệu',      'EASY',   'SINGLE_CHOICE',   'Chế độ WAL (Write-Ahead Logging) trong SQLite mang lại lợi ích chính nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(9,  2, 'Cơ sở dữ liệu',      'MEDIUM', 'SINGLE_CHOICE',   'Vì sao nên dùng sqlite3_prepare_v2 + bind thay vì ghép chuỗi SQL trực tiếp?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(10, 2, 'Cơ sở dữ liệu',      'HARD',   'SINGLE_CHOICE',   'Thiết lập PRAGMA busy_timeout = 5000 trong SQLite có tác dụng gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(22, 2, 'Cơ sở dữ liệu',      'MEDIUM', 'MULTIPLE_CHOICE', 'Những ràng buộc nào giúp đảm bảo toàn vẹn dữ liệu trong SQLite3?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

-- Ngân hàng 3 (IT3030 - Kiến trúc máy tính): 5 câu (1 EASY, 3 MEDIUM, 1 HARD; 1 MULTI)
(11, 3, 'Kiến trúc máy tính', 'EASY',   'SINGLE_CHOICE',   'Thanh ghi Program Counter (PC) lưu trữ thông tin gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(12, 3, 'Kiến trúc máy tính', 'MEDIUM', 'SINGLE_CHOICE',   'Bộ nhớ đệm Cache L1 thường có đặc điểm nào so với RAM chính?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(13, 3, 'Kiến trúc máy tính', 'MEDIUM', 'SINGLE_CHOICE',   'Pipeline trong CPU có thể gặp loại xung đột (hazard) nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(14, 3, 'Kiến trúc máy tính', 'HARD',   'SINGLE_CHOICE',   'Hiện tượng False Sharing xảy ra khi hai luồng CPU truy cập dữ liệu như thế nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(23, 3, 'Kiến trúc máy tính', 'MEDIUM', 'MULTIPLE_CHOICE', 'Những kỹ thuật nào được CPU sử dụng để tăng thông lượng thực thi lệnh?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

-- Ngân hàng 4 (IT4409 - Công nghệ Web và dịch vụ trực tuyến): 4 câu (1 EASY, 2 MEDIUM, 1 HARD; 1 MULTI)
(15, 4, 'Lập trình Web',      'EASY',   'SINGLE_CHOICE',   'Trong React, hook nào dùng để đồng bộ dữ liệu bất đồng bộ từ bên ngoài sau khi render?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(16, 4, 'Lập trình Web',      'MEDIUM', 'SINGLE_CHOICE',   'WebSocket khác với HTTP Polling ở điểm nào cốt lõi nhất?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(17, 4, 'Lập trình Web',      'HARD',   'SINGLE_CHOICE',   'Để đồng hồ đếm ngược bài thi trên trình duyệt chống lệch giờ máy trạm, ta cần gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(24, 4, 'Lập trình Web',      'MEDIUM', 'MULTIPLE_CHOICE', 'Những phương thức HTTP nào mang tính lũy đẳng (idempotent) theo chuẩn RFC?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),

-- Ngân hàng 5 (IT4015 - Nhập môn An toàn thông tin): 4 câu (1 EASY, 2 MEDIUM, 1 HARD; 1 MULTI)
(18, 5, 'An toàn thông tin',  'EASY',   'SINGLE_CHOICE',   'Vì sao khi băm mật khẩu bằng SHA-256 cần kết hợp thêm chuỗi Salt ngẫu nhiên?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(19, 5, 'An toàn thông tin',  'MEDIUM', 'SINGLE_CHOICE',   'Hàm nào của OpenSSL dùng để sinh byte ngẫu nhiên an toàn về mặt mật mã?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),
(20, 5, 'An toàn thông tin',  'HARD',   'SINGLE_CHOICE',   'Nguyên tắc tối thiểu nào ngăn thí sinh gian lận biết trước đáp án khi đang thi?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),
(25, 5, 'An toàn thông tin',  'MEDIUM', 'MULTIPLE_CHOICE', 'Những biện pháp nào giúp bảo vệ xác thực và phiên đăng nhập an toàn?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days'));

-- ============================================================================
-- 4. Question Options (100 phương án: 4 phương án/câu x 25 câu)
--    SINGLE_CHOICE: đúng 1 phương án is_correct = 1
--    MULTIPLE_CHOICE: 2 phương án is_correct = 1
-- ============================================================================
INSERT OR IGNORE INTO question_options (id, question_id, content, position, is_correct) VALUES
(1,   1,  'UDP', 1, 0),
(2,   1,  'TCP', 2, 1),
(3,   1,  'ICMP', 3, 0),
(4,   1,  'ARP', 4, 0),

(5,   2,  'connect()', 1, 0),
(6,   2,  'bind()', 2, 1),
(7,   2,  'accept()', 3, 0),
(8,   2,  'recv()', 4, 0),

(9,   3,  'TCP là luồng byte liên tục, có thể dính hoặc cắt gói khi recv()', 1, 1),
(10,  3,  'TCP tự động tách từng thông điệp JSON theo dấu xuống dòng', 2, 0),
(11,  3,  'Để giảm băng thông DNS', 3, 0),
(12,  3,  'Vì hệ điều hành không hỗ trợ JSON', 4, 0),

(13,  4,  'Đổi thứ tự byte số nguyên 32-bit từ Host sang Network (Big-Endian)', 1, 1),
(14,  4,  'Chuyển tên miền sang địa chỉ IPv4', 2, 0),
(15,  4,  'Mã hóa payload JSON bằng Base64', 3, 0),
(16,  4,  'Mở khóa mutex đa luồng', 4, 0),

(17,  5,  'Bảo vệ thao tác ghi socket của client đó bằng pthread_mutex_t riêng', 1, 1),
(18,  5,  'Gọi sleep(1) trước mỗi lần send()', 2, 0),
(19,  5,  'Tạo lại socket mới sau mỗi byte', 3, 0),
(20,  5,  'Bỏ qua giá trị trả về của send()', 4, 0),

(21,  6,  'Cho phép bind lại cổng ngay khi socket cũ đang ở trạng thái TIME_WAIT', 1, 1),
(22,  6,  'Tăng kích thước MTU lên 64KB', 2, 0),
(23,  6,  'Tự động mã hóa TLS cho kết nối TCP', 3, 0),
(24,  6,  'Chặn các kết nối từ mạng LAN', 4, 0),

(25,  7,  'Đạt 2NF và không có phụ thuộc bắc cầu của thuộc tính không khóa vào khóa chính', 1, 1),
(26,  7,  'Mọi cột đều phải là kiểu TEXT', 2, 0),
(27,  7,  'Không được sử dụng khóa ngoại FOREIGN KEY', 3, 0),
(28,  7,  'Chỉ có tối đa 3 bảng trong CSDL', 4, 0),

(29,  8,  'Cho phép đọc đồng thời không chặn người ghi và tăng tốc độ commit', 1, 1),
(30,  8,  'Tự động sao lưu CSDL lên đám mây', 2, 0),
(31,  8,  'Thay thế hoàn toàn chỉ mục B-Tree', 3, 0),
(32,  8,  'Xóa dữ liệu cũ sau mỗi 5 phút', 4, 0),

(33,  9,  'Ngăn chặn lỗi SQL Injection và tái sử dụng kế hoạch thực thi truy vấn', 1, 1),
(34,  9,  'Để tự động nén tệp ảnh trong SQLite', 2, 0),
(35,  9,  'Vì SQLite không hỗ trợ chuỗi UTF-8', 3, 0),
(36,  9,  'Để bỏ qua khóa ngoại khi INSERT', 4, 0),

(37,  10, 'Chờ tối đa 5000ms khi DB bị khóa tạm thời trước khi trả về SQLITE_BUSY', 1, 1),
(38,  10, 'Ngắt kết nối TCP sau 5 giây không hoạt động', 2, 0),
(39,  10, 'Xóa toàn bộ WAL log mỗi 5 giây', 3, 0),
(40,  10, 'Giới hạn truy vấn SELECT tối đa 5000 dòng', 4, 0),

(41,  11, 'Địa chỉ của lệnh tiếp theo cần thực thi', 1, 1),
(42,  11, 'Kết quả phép nhân dấu phẩy động gần nhất', 2, 0),
(43,  11, 'Kích thước vùng nhớ Heap của tiến trình', 3, 0),
(44,  11, 'Số lượng lõi vật lý của CPU', 4, 0),

(45,  12, 'Dung lượng nhỏ hơn nhưng tốc độ truy cập nhanh hơn rất nhiều', 1, 1),
(46,  12, 'Lưu dữ liệu bền vững ngay cả khi mất điện', 2, 0),
(47,  12, 'Chỉ dùng cho thiết bị lưu trữ NVMe', 3, 0),
(48,  12, 'Có độ trễ cao hơn RAM chính', 4, 0),

(49,  13, 'Structural, Data và Control Hazard', 1, 1),
(50,  13, 'Chỉ xảy ra với bộ nhớ ngoài USB', 2, 0),
(51,  13, 'Lỗi tràn cổng TCP khi dùng Ethernet', 3, 0),
(52,  13, 'Xung đột tên biến trong CSS', 4, 0),

(53,  14, 'Ghi vào các biến khác nhau nhưng nằm chung một Cache Line', 1, 1),
(54,  14, 'Đọc cùng một tệp cấu hình chỉ đọc trên ổ đĩa', 2, 0),
(55,  14, 'Dùng mutex quá nhanh trên 1 lõi CPU', 3, 0),
(56,  14, 'Cấp phát bộ nhớ trên Stack quá 1MB', 4, 0),

(57,  15, 'useEffect', 1, 1),
(58,  15, 'useId', 2, 0),
(59,  15, 'useDebugValue', 3, 0),
(60,  15, 'useImperativeHandle', 4, 0),

(61,  16, 'Giữ kênh song công liên tục, Server chủ động đẩy dữ liệu tức thì', 1, 1),
(62,  16, 'Không sử dụng giao thức TCP ở tầng giao vận', 2, 0),
(63,  16, 'Chỉ gửi được tệp hình ảnh nhị phân', 3, 0),
(64,  16, 'Tự động lưu mật khẩu vào localStorage', 4, 0),

(65,  17, 'Dùng serverNow và endsAt từ máy chủ để tính độ lệch clockOffsetMs', 1, 1),
(66,  17, 'Tin tưởng hoàn toàn đồng hồ hệ thống của trình duyệt', 2, 0),
(67,  17, 'Tắt toàn bộ nút điều hướng câu hỏi', 3, 0),
(68,  17, 'Tăng tốc độ khung hình CSS animation', 4, 0),

(69,  18, 'Chống tấn công Rainbow Table và khiến hai mật khẩu giống nhau có hash khác nhau', 1, 1),
(70,  18, 'Giúp giải mã ngược ra mật khẩu gốc dễ dàng hơn', 2, 0),
(71,  18, 'Giảm độ dài chuỗi hash xuống 8 ký tự', 3, 0),
(72,  18, 'Để lưu mật khẩu dạng văn bản thuần trong log', 4, 0),

(73,  19, 'RAND_bytes()', 1, 1),
(74,  19, 'strcpy()', 2, 0),
(75,  19, 'atoi()', 3, 0),
(76,  19, 'printf()', 4, 0),

(77,  20, 'Không trả về trường isCorrect cho client khi bài thi chưa nộp/chưa kết thúc', 1, 1),
(78,  20, 'Gửi toàn bộ đáp án đúng trong HTML ban đầu để tiện chấm offline', 2, 0),
(79,  20, 'Ẩn nút nộp bài trên giao diện', 3, 0),
(80,  20, 'Tắt kiểm tra token ở router', 4, 0),

(81,  21, 'Thiết lập kết nối bằng bắt tay 3 bước (3-way handshake)', 1, 1),
(82,  21, 'Hỗ trợ kiểm soát luồng (flow control) và kiểm soát tắc nghẽn', 2, 1),
(83,  21, 'Không cần thiết lập kết nối trước khi gửi gói tin', 3, 0),
(84,  21, 'Luôn bảo toàn ranh giới từng lần gọi send() tại phía recv()', 4, 0),

(85,  22, 'Ràng buộc khóa ngoại (FOREIGN KEY) khi bật PRAGMA foreign_keys = ON', 1, 1),
(86,  22, 'Ràng buộc CHECK và UNIQUE trên các cột nghiệp vụ', 2, 1),
(87,  22, 'Đặt tên bảng viết hoa toàn bộ chữ cái', 3, 0),
(88,  22, 'Tắt chế độ transaction khi ghi nhiều bảng liên quan', 4, 0),

(89,  23, 'Thực thi đường ống (Instruction Pipelining)', 1, 1),
(90,  23, 'Dự đoán rẽ nhánh (Branch Prediction)', 2, 1),
(91,  23, 'Giảm tần số xung nhịp xuống mức cố định 1 MHz', 3, 0),
(92,  23, 'Loại bỏ hoàn toàn bộ nhớ đệm Cache', 4, 0),

(93,  24, 'GET', 1, 1),
(94,  24, 'PUT', 2, 1),
(95,  24, 'POST', 3, 0),
(96,  24, 'CONNECT', 4, 0),

(97,  25, 'Băm mật khẩu kèm Salt ngẫu nhiên riêng cho từng tài khoản', 1, 1),
(98,  25, 'Thu hồi token phiên trên máy chủ khi người dùng đăng xuất', 2, 1),
(99,  25, 'Ghi mật khẩu gốc vào tệp log để tiện gỡ lỗi', 3, 0),
(100, 25, 'Chấp nhận mọi yêu cầu quản trị mà không cần kiểm tra vai trò', 4, 0);

-- Kết thúc và ghi bền vững dữ liệu nền sạch vào CSDL SQLite3
COMMIT;
