-- Online Examination System - SQLite3 Schema & Demo Seed Data
-- WAL mode + busy_timeout configured at runtime in db.c
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    system_role   TEXT NOT NULL DEFAULT 'STUDENT' CHECK (system_role IN ('TEACHER', 'STUDENT')),
    status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    temp_password TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS semesters (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    code       TEXT NOT NULL UNIQUE,
    label      TEXT NOT NULL,
    is_current INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS subjects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    department  TEXT NOT NULL DEFAULT 'CNTT'
);

CREATE TABLE IF NOT EXISTS question_banks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    subject_id  INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    description TEXT NOT NULL DEFAULT '',
    tags        TEXT NOT NULL DEFAULT '',
    owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    bank_id       INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    topic         TEXT NOT NULL,
    difficulty    TEXT NOT NULL CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
    question_type TEXT NOT NULL DEFAULT 'SINGLE_CHOICE'
                  CHECK (question_type IN ('SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'SINGLE', 'MULTI', 'FILL')),
    content       TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DRAFT', 'ARCHIVED')),
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_options (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    position    INTEGER NOT NULL,
    is_correct  INTEGER NOT NULL DEFAULT 0,
    UNIQUE (question_id, position)
);

CREATE TABLE IF NOT EXISTS exam_rooms (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code        TEXT NOT NULL UNIQUE,
    owner_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id       INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    bank_id          INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    mode             TEXT NOT NULL DEFAULT 'EXAM' CHECK (mode IN ('EXAM', 'PRACTICE')),
    name             TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    topic            TEXT NOT NULL DEFAULT '',
    easy_count       INTEGER NOT NULL DEFAULT 0,
    medium_count     INTEGER NOT NULL DEFAULT 0,
    hard_count       INTEGER NOT NULL DEFAULT 0,
    visibility       TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
    status           TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'RUNNING', 'ENDED', 'CANCELLED')),
    duration_seconds INTEGER NOT NULL DEFAULT 1800,
    max_participants INTEGER,
    open_at          TEXT,
    close_at         TEXT,
    started_at       TEXT,
    ends_at          TEXT,
    ended_at         TEXT,
    started_epoch    INTEGER NOT NULL DEFAULT 0,
    ends_epoch       INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
    room_id   INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS exam_attempts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id        INTEGER REFERENCES exam_rooms(id) ON DELETE CASCADE,
    mode           TEXT NOT NULL CHECK (mode IN ('EXAM', 'PRACTICE')),
    status         TEXT NOT NULL DEFAULT 'IN_PROGRESS'
                   CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'ABANDONED')),
    started_at     TEXT NOT NULL,
    deadline_at    TEXT NOT NULL,
    deadline_epoch INTEGER NOT NULL,
    submitted_at   TEXT,
    graded_at      TEXT
);

CREATE TABLE IF NOT EXISTS attempt_answers (
    attempt_id         INTEGER NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
    question_id        INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    position           INTEGER NOT NULL,
    selected_option_id INTEGER REFERENCES question_options(id) ON DELETE SET NULL,
    answer_text        TEXT NOT NULL DEFAULT '',
    is_flagged         INTEGER NOT NULL DEFAULT 0,
    answered_at        TEXT,
    PRIMARY KEY (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action        TEXT NOT NULL,
    entity_type   TEXT NOT NULL DEFAULT '',
    entity_id     INTEGER,
    ip_address    TEXT NOT NULL DEFAULT '127.0.0.1',
    metadata      TEXT NOT NULL DEFAULT '{}',
    occurred_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_questions_status_topic ON questions (status, topic, difficulty);
CREATE INDEX IF NOT EXISTS ix_questions_bank ON questions (bank_id, status);
CREATE INDEX IF NOT EXISTS ix_question_options_qid ON question_options (question_id, position);
CREATE INDEX IF NOT EXISTS ix_exam_rooms_status ON exam_rooms (status, id);
CREATE INDEX IF NOT EXISTS ix_exam_attempts_user ON exam_attempts (user_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_exam_attempts_room ON exam_attempts (room_id, status);
CREATE INDEX IF NOT EXISTS ix_audit_logs_time ON audit_logs (id DESC);

-- ============================================================================
-- Seed Users (admin/teacher_le/student_alice/student_bob: password123;
--             teacher/20235760/20235761: 123456)
-- ============================================================================
INSERT OR IGNORE INTO users (id, username, email, password_hash, salt, display_name, system_role, status, temp_password, created_at) VALUES
(1, 'admin',         'admin@mooc.local',           'b4812914af1d9319773b59c709c733f00e27c7006cadd247575a8bbaa26cad63', 'a1b2c3d4e5f60708', 'Giáo viên Quản trị',  'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 days')),
(2, 'teacher_le',    'teacher.le@mooc.local',      'ca53b91e7a8dbd50234322fdc709495343c7eebb3ab1089e1acb9397b6541e35', 'b2c3d4e5f6070809', 'Thầy Lê Văn Hướng',   'TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 days')),
(3, 'teacher',       'teacher@mooc.edu.vn',        '4a2d0bbf7cf63b92c56697cafd9509641194934dfb0cd0c9c3bc81ecd469ba80', 'c3d4e5f60708090a', 'TS. Nguyễn Văn Giảng','TEACHER', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(4, 'student_alice', 'alice@mooc.local',           'ba3a861dc7c73d63abf5ac5e6d6db5c101eef0a6a295cd5b55efd0070fa61b76', 'd4e5f60708090a0b', 'Nguyễn Thị Alice',    'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(5, 'student_bob',   'bob@mooc.local',             '79994230eefc6559ed533dee733852dbc5a8f5a982073bb7549d165f5dcaf308', 'e5f60708090a0b0c', 'Trần Văn Bob',        'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-9 days')),
(6, '20235760',      'a.nv235760@sis.hust.edu.vn', 'e322f86cc56682c764b0e617006bafbb1e024fae2bacaedadc89def51be94c77', '1122334455667788', 'Nguyễn Văn A',        'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days')),
(7, '20235761',      'b.tt235761@sis.hust.edu.vn', '064c8db0a5f8a8b053868baa7c7fdd2b006109f13da1f5ce6b95c7a3fed15ec1', '9988776655443322', 'Trần Thị B',          'STUDENT', 'ACTIVE', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 days'));

INSERT OR IGNORE INTO semesters (id, code, label, is_current) VALUES
(1, '2025-2', 'Học kỳ 2025-2', 1),
(2, '2025-1', 'Học kỳ 2025-1', 0),
(3, '2024-2', 'Học kỳ 2024-2', 0);

INSERT OR IGNORE INTO subjects (id, code, name, semester_id, department) VALUES
(1, 'IT4062',  'Lập trình mạng',                               1, 'Trường CNTT&TT'),
(2, 'IT3090',  'Cơ sở dữ liệu',                                1, 'Trường CNTT&TT'),
(3, 'IT3030',  'Kiến trúc máy tính',                           1, 'Trường CNTT&TT'),
(4, 'IT4409',  'Công nghệ Web và dịch vụ trực tuyến',          1, 'Trường CNTT&TT'),
(5, 'IT4015',  'Nhập môn An toàn thông tin',                   2, 'Trường CNTT&TT');

INSERT OR IGNORE INTO question_banks (id, name, subject_id, description, tags, owner_id, updated_at) VALUES
(1, 'Ngân hàng IT4062 — TCP & Socket C11', 1, 'Bộ câu hỏi lập trình mạng POSIX, framing và đa luồng', 'Mạng máy tính, TCP, POSIX', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(2, 'Ngân hàng IT3090 — SQLite & 3NF',     2, 'Bộ câu hỏi thiết kế CSDL chuẩn 3NF và WAL',           'Cơ sở dữ liệu, SQLite, 3NF', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 'Ngân hàng Kiến trúc, Web & Bảo mật',  3, 'Tổng hợp Kiến trúc máy tính, Web và An toàn thông tin','Kiến trúc, Web, Security',   2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days'));

-- ============================================================================
-- Seed Questions (20 questions linked to question_banks)
-- ============================================================================
INSERT OR IGNORE INTO questions (id, bank_id, topic, difficulty, question_type, content, status, created_by, created_at) VALUES
(1,  1, 'Mạng máy tính',       'EASY',   'SINGLE_CHOICE', 'Giao thức nào đảm bảo truyền dữ liệu tin cậy theo thứ tự qua kết nối TCP/IP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(2,  1, 'Mạng máy tính',       'EASY',   'SINGLE_CHOICE', 'Hàm POSIX nào dùng để gắn socket với địa chỉ IP và cổng lắng nghe?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(3,  1, 'Mạng máy tính',       'MEDIUM', 'SINGLE_CHOICE', 'Vì sao cần đóng khung gói tin (length-prefixed framing) trên luồng TCP?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(4,  1, 'Mạng máy tính',       'MEDIUM', 'SINGLE_CHOICE', 'Hàm htonl() trong lập trình mạng C dùng để làm gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')),
(5,  1, 'Mạng máy tính',       'HARD',   'SINGLE_CHOICE', 'Khi nhiều pthread cùng ghi vào một socket client fd, giải pháp an toàn là gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(6,  1, 'Mạng máy tính',       'HARD',   'SINGLE_CHOICE', 'Cờ SO_REUSEADDR trước bind() giúp giải quyết vấn đề gì khi khởi động lại server?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),

(7,  2, 'Cơ sở dữ liệu',       'EASY',   'SINGLE_CHOICE', 'Dạng chuẩn 3NF trong cơ sở dữ liệu quan hệ yêu cầu điều kiện nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(8,  2, 'Cơ sở dữ liệu',       'EASY',   'SINGLE_CHOICE', 'Chế độ WAL (Write-Ahead Logging) trong SQLite mang lại lợi ích chính nào?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(9,  2, 'Cơ sở dữ liệu',       'MEDIUM', 'SINGLE_CHOICE', 'Vì sao nên dùng sqlite3_prepare_v2 + bind thay vì ghép chuỗi SQL trực tiếp?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days')),
(10, 2, 'Cơ sở dữ liệu',       'HARD',   'SINGLE_CHOICE', 'Thiết lập PRAGMA busy_timeout = 5000 trong SQLite có tác dụng gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

(11, 3, 'Kiến trúc máy tính',  'EASY',   'SINGLE_CHOICE', 'Thanh ghi Program Counter (PC) lưu trữ thông tin gì?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(12, 3, 'Kiến trúc máy tính',  'MEDIUM', 'SINGLE_CHOICE', 'Bộ nhớ đệm Cache L1 thường có đặc điểm nào so với RAM chính?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(13, 3, 'Kiến trúc máy tính',  'MEDIUM', 'SINGLE_CHOICE', 'Pipeline trong CPU có thể gặp loại xung đột (hazard) nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),
(14, 3, 'Kiến trúc máy tính',  'HARD',   'SINGLE_CHOICE', 'Hiện tượng False Sharing xảy ra khi hai luồng CPU truy cập dữ liệu như thế nào?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 days')),

(15, 3, 'Lập trình Web',       'EASY',   'SINGLE_CHOICE', 'Trong React, hook nào dùng để đồng bộ dữ liệu bất đồng bộ từ bên ngoài sau khi render?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(16, 3, 'Lập trình Web',       'MEDIUM', 'SINGLE_CHOICE', 'WebSocket khác với HTTP Polling ở điểm nào cốt lõi nhất?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(17, 3, 'Lập trình Web',       'HARD',   'SINGLE_CHOICE', 'Để đồng hồ đếm ngược bài thi trên trình duyệt chống lệch giờ máy trạm, ta cần gì?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),

(18, 3, 'An toàn thông tin',   'EASY',   'SINGLE_CHOICE', 'Vì sao khi băm mật khẩu bằng SHA-256 cần kết hợp thêm chuỗi Salt ngẫu nhiên?', 'ACTIVE', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days')),
(19, 3, 'An toàn thông tin',   'MEDIUM', 'SINGLE_CHOICE', 'Hàm nào của OpenSSL dùng để sinh byte ngẫu nhiên an toàn về mặt mật mã?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),
(20, 3, 'An toàn thông tin',   'HARD',   'SINGLE_CHOICE', 'Nguyên tắc tối thiểu nào ngăn thí sinh gian lận biết trước đáp án khi đang thi?', 'ACTIVE', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days'));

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
-- Seed Exam Rooms (WAITING, RUNNING, ENDED)
-- ============================================================================
INSERT OR IGNORE INTO exam_rooms
(id, room_code, owner_id, subject_id, bank_id, mode, name, description, topic, easy_count, medium_count, hard_count, visibility, status, duration_seconds, max_participants, open_at, close_at, started_at, ends_at, ended_at, started_epoch, ends_epoch, created_at)
VALUES
(1, 'NET101', 1, 1, 1, 'EXAM', 'Kiểm tra giữa kỳ Mạng máy tính',
 'Phòng thi chính thức môn Lập trình mạng (IT4062) — Chờ giáo viên mở đề',
 'Mạng máy tính', 2, 2, 1, 'PUBLIC', 'WAITING', 1800, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+12 hours'),
 NULL, NULL, NULL, 0, 0,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours')),

(2, 'CS101', 2, 1, 1, 'EXAM', 'Thực hành TCP Socket & Đa luồng',
 'Phòng thi đang diễn ra — Hỗ trợ vào thi và đồng bộ đồng hồ thời gian thực',
 'Mạng máy tính', 2, 2, 1, 'PUBLIC', 'RUNNING', 3600, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hours'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+6 hours'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+55 minutes'),
 NULL,
 strftime('%s', 'now') - 300,
 strftime('%s', 'now') + 3300,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hours')),

(3, 'DB202', 1, 2, 2, 'EXAM', 'Thi thử Cơ sở dữ liệu 3NF',
 'Phòng thi đã hoàn tất và công bố kết quả chấm điểm',
 'Cơ sở dữ liệu', 2, 1, 1, 'PUBLIC', 'ENDED', 1800, 100,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 strftime('%s', 'now') - 172800,
 strftime('%s', 'now') - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days')),

(4, 'SEC303', 3, 5, 3, 'EXAM', 'Đánh giá An toàn thông tin',
 'Phòng thi chuyên đề bảo mật mật khẩu & phiên TCP',
 'An toàn thông tin', 1, 1, 1, 'PRIVATE', 'WAITING', 1200, 50,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+12 hours'),
 NULL, NULL, NULL, 0, 0,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 minutes'));

INSERT OR IGNORE INTO room_members (room_id, user_id, joined_at) VALUES
(1, 4, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hours')),
(1, 5, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-50 minutes')),
(2, 4, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes')),
(2, 6, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-8 minutes')),
(3, 4, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 5, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')),
(3, 6, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'));

-- ============================================================================
-- Seed Completed Attempts for History Charts & Review
-- ============================================================================
INSERT OR IGNORE INTO exam_attempts
(id, user_id, room_id, mode, status, started_at, deadline_at, deadline_epoch, submitted_at, graded_at)
VALUES
(1, 4, 3, 'EXAM', 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 strftime('%s', 'now') - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes')),

(2, 4, NULL, 'PRACTICE', 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+30 minutes'),
 strftime('%s', 'now') - 84600,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+12 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+12 minutes')),

(3, 6, 3, 'EXAM', 'SUBMITTED',
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+30 minutes'),
 strftime('%s', 'now') - 171000,
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes'),
 strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes'));

INSERT OR IGNORE INTO attempt_answers (attempt_id, question_id, position, selected_option_id, answer_text, answered_at) VALUES
(1, 7,  1, 25, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+5 minutes')),
(1, 8,  2, 29, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+10 minutes')),
(1, 9,  3, 33, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+15 minutes')),
(1, 10, 4, 38, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+20 minutes')),

(2, 1, 1, 2,  '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+3 minutes')),
(2, 2, 2, 6,  '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+6 minutes')),
(2, 3, 3, 9,  '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+9 minutes')),
(2, 4, 4, 13, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 days', '+11 minutes')),

(3, 7,  1, 25, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+5 minutes')),
(3, 8,  2, 29, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+10 minutes')),
(3, 9,  3, 33, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+15 minutes')),
(3, 10, 4, 37, '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+20 minutes'));

INSERT OR IGNORE INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, ip_address, metadata, occurred_at) VALUES
(1, 1, 'CREATE_ROOM', 'EXAM_ROOM', 1, '127.0.0.1', '{"roomCode":"NET101"}', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 hours')),
(2, 2, 'START_ROOM',  'EXAM_ROOM', 2, '127.0.0.1', '{"roomCode":"CS101"}',  strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 minutes')),
(3, 4, 'SUBMIT_EXAM', 'EXAM_ATTEMPT', 1, '127.0.0.1', '{"score10":7.5,"roomCode":"DB202"}', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+22 minutes')),
(4, 6, 'SUBMIT_EXAM', 'EXAM_ATTEMPT', 3, '127.0.0.1', '{"score10":10.0,"roomCode":"DB202"}', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days', '+25 minutes'));
