-- ============================================================================
-- CSDL SQLite3 chuẩn 1NF-3NF cho hệ thống thi trực tuyến mooc-clone (schema v10)
-- Gồm 12 bảng tạo thành đồ thị khóa ngoại có hướng không chu trình (DAG 7 tầng):
--   Tầng 1: users, semesters
--   Tầng 2: subjects
--   Tầng 3: question_banks
--   Tầng 4: questions, exam_rooms
--   Tầng 5: question_options, room_members, exam_attempts, student_reports
--   Tầng 6: attempt_answers
--   Tầng 7: attempt_answer_options
-- ============================================================================
-- Bắt buộc bật kiểm tra khóa ngoại trên kết nối SQLite3 (mặc định SQLite tắt FK).
-- Khi bật cờ này, các ràng buộc REFERENCES, ON DELETE CASCADE/RESTRICT/SET NULL
-- và khóa ngoại ghép (composite FK) trong attempt_answer_options mới có hiệu lực.
PRAGMA foreign_keys = ON;

-- ============================================================================
-- TẦNG 1: Bảng users — Lưu tài khoản giáo viên và sinh viên toàn hệ thống
-- Vai trò: gốc xác thực và phân quyền; được tham chiếu bởi hầu hết bảng còn lại.
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
    -- id: khóa chính tự tăng (INTEGER PRIMARY KEY trong SQLite là alias của rowid)
    id            INTEGER PRIMARY KEY,
    -- username: tên đăng nhập/MSSV duy nhất, không phân biệt hoa thường (COLLATE NOCASE)
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    -- email: địa chỉ email duy nhất (cho phép NULL), so sánh không phân biệt hoa thường
    email         TEXT UNIQUE COLLATE NOCASE,
    -- password_hash: chuỗi hex SHA-256 (64 ký tự) của (salt + mật khẩu)
    password_hash TEXT NOT NULL,
    -- salt: chuỗi hex ngẫu nhiên (sinh bởi auth_random_hex()) chống Rainbow Table
    salt          TEXT NOT NULL,
    -- display_name: họ tên đầy đủ hiển thị trên giao diện và bảng điểm
    display_name  TEXT NOT NULL,
    -- system_role: chỉ nhận 'TEACHER' (giáo viên) hoặc 'STUDENT' (sinh viên)
    system_role   TEXT NOT NULL DEFAULT 'STUDENT' CHECK (system_role IN ('TEACHER', 'STUDENT')),
    -- status: trạng thái tài khoản; chỉ nhận 'ACTIVE' hoặc 'SUSPENDED' (bị khóa)
    status        TEXT NOT NULL DEFAULT 'ACTIVE'  CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    -- shortcut: lưu temp_password plaintext phục vụ demo tài khoản sinh viên; xóa cột này nếu chạy production
    temp_password TEXT NOT NULL DEFAULT '',
    -- created_at: mốc tạo tài khoản theo định dạng ISO 8601 UTC (YYYY-MM-DDTHH:MM:SSZ)
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================================
-- TẦNG 1: Bảng semesters — Danh mục học kỳ (ví dụ: 2025-1, 2025-2)
-- ============================================================================
CREATE TABLE IF NOT EXISTS semesters (
    -- id: khóa chính học kỳ
    id         INTEGER PRIMARY KEY,
    -- code: mã học kỳ duy nhất không phân biệt hoa thường (schema v2 đã bỏ cột label thừa)
    code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    -- is_current: cờ đánh dấu học kỳ hiện tại (0 = không, 1 = có)
    is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1))
);

-- ============================================================================
-- TẦNG 2: Bảng subjects — Danh mục môn học gắn với từng học kỳ
-- Quan hệ: N môn học thuộc 1 học kỳ; mỗi (semester_id, code) là duy nhất.
-- ============================================================================
CREATE TABLE IF NOT EXISTS subjects (
    -- id: khóa chính môn học
    id          INTEGER PRIMARY KEY,
    -- code: mã học phần (ví dụ IT4062); được trùng nếu khác học kỳ
    code        TEXT NOT NULL COLLATE NOCASE,
    -- name: tên hiển thị đầy đủ của môn học
    name        TEXT NOT NULL,
    -- semester_id: FK tới semesters; ON DELETE CASCADE (tầng app vẫn chặn xóa kỳ còn môn)
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    -- UNIQUE (semester_id, code): cùng 1 học kỳ không được tạo 2 môn trùng mã
    UNIQUE (semester_id, code)
);

-- ============================================================================
-- TẦNG 3: Bảng question_banks — Ngân hàng câu hỏi theo quan hệ 1-1 với môn học
-- Ràng buộc UNIQUE trên subject_id ép bất biến: mỗi môn có đúng 1 ngân hàng.
-- ============================================================================
CREATE TABLE IF NOT EXISTS question_banks (
    -- id: khóa chính ngân hàng câu hỏi
    id          INTEGER PRIMARY KEY,
    -- subject_id: UNIQUE FK -> subjects(id), xóa môn sẽ xóa theo ngân hàng
    subject_id  INTEGER NOT NULL UNIQUE REFERENCES subjects(id) ON DELETE CASCADE,
    -- description: mô tả ngắn về phạm vi kiến thức của bộ đề
    description TEXT NOT NULL DEFAULT '',
    -- updated_at: mốc cập nhật gần nhất (UTC ISO), được cập nhật khi thêm/sửa/xóa/import câu
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================================
-- TẦNG 4: Bảng questions — Lưu câu hỏi trắc nghiệm thuộc ngân hàng câu hỏi
-- Schema v2 chỉ hỗ trợ SINGLE_CHOICE và MULTIPLE_CHOICE (đã bỏ loại FILL).
-- Khi câu đã dùng trong lượt thi, sửa câu sẽ Clone-on-Edit: chuyển bản cũ sang ARCHIVED
-- và tạo bản mới ACTIVE để giữ nguyên vẹn lịch sử và kết quả thi cũ.
-- ============================================================================
CREATE TABLE IF NOT EXISTS questions (
    -- id: khóa chính câu hỏi
    id            INTEGER PRIMARY KEY,
    -- bank_id: FK -> question_banks(id); ON DELETE SET NULL để không làm mất câu đã thi
    bank_id       INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    -- topic: chủ đề kiến thức (dùng để lọc đề và thống kê topicBreakdowns sau khi thi)
    topic         TEXT NOT NULL,
    -- difficulty: độ khó chuẩn hóa, chỉ nhận 'EASY', 'MEDIUM' hoặc 'HARD'
    difficulty    TEXT NOT NULL CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
    -- question_type: loại câu hỏi; CHECK chặn mọi giá trị ngoài SINGLE/MULTIPLE_CHOICE
    question_type TEXT NOT NULL DEFAULT 'SINGLE_CHOICE'
                  CHECK (question_type IN ('SINGLE_CHOICE', 'MULTIPLE_CHOICE')),
    -- content: nội dung đề bài câu hỏi (hỗ trợ văn bản UTF-8 nhiều dòng)
    content       TEXT NOT NULL,
    -- status: 'ACTIVE' (được phép bốc đề), 'DRAFT' (nháp), 'ARCHIVED' (đã lưu trữ/xóa mềm)
    status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DRAFT', 'ARCHIVED')),
    -- created_at: mốc tạo bản ghi câu hỏi (UTC ISO)
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================================
-- TẦNG 5: Bảng question_options — Các phương án trả lời của từng câu hỏi
-- Tầng app kiểm tra mỗi câu có từ 2..8 phương án và số đáp án đúng hợp lệ.
-- ============================================================================
CREATE TABLE IF NOT EXISTS question_options (
    -- id: khóa chính phương án
    id          INTEGER PRIMARY KEY,
    -- question_id: FK -> questions(id); xóa cứng câu hỏi sẽ xóa theo toàn bộ phương án
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    -- content: nội dung văn bản của phương án trả lời
    content     TEXT NOT NULL,
    -- position: thứ tự hiển thị (1, 2, 3...), bắt buộc >= 1
    position    INTEGER NOT NULL CHECK (position >= 1),
    -- is_correct: 1 nếu là đáp án đúng, 0 nếu sai (KHÔNG gửi về client khi đang thi EXAM)
    is_correct  INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
    -- Không cho phép 2 phương án trong cùng 1 câu trùng vị trí hiển thị
    UNIQUE (question_id, position),
    -- Khóa duy nhất ghép (id, question_id) làm đích cho composite FK từ attempt_answer_options
    UNIQUE (id, question_id)
);

-- ============================================================================
-- TẦNG 4: Bảng exam_rooms — Phòng thi chính thức (EXAM) và luyện tập (PRACTICE)
-- Schema v2: bỏ room_code, bắt buộc bank_id NOT NULL và khung giờ starts_at/ends_at.
-- Lưu song song chuỗi ISO UTC (để trả JSON) và số nguyên Unix epoch (để so sánh SQL nhanh).
-- ============================================================================
CREATE TABLE IF NOT EXISTS exam_rooms (
    -- id: khóa chính định danh phòng thi (dùng thay cho room_code ở schema v2)
    id               INTEGER PRIMARY KEY,
    -- owner_id: giáo viên tạo phòng; RESTRICT ngăn xóa giáo viên đang sở hữu phòng
    owner_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    -- bank_id: ngân hàng nguồn bắt buộc (NOT NULL); RESTRICT chặn xóa bank đang gắn phòng
    bank_id          INTEGER NOT NULL REFERENCES question_banks(id) ON DELETE RESTRICT,
    -- mode: 'EXAM' (thi 1 lần, tính giờ, ghi log) hoặc 'PRACTICE' (luyện tập tự do)
    mode             TEXT NOT NULL DEFAULT 'EXAM'    CHECK (mode IN ('EXAM', 'PRACTICE')),
    -- name: tên phòng thi hiển thị cho giáo viên và sinh viên
    name             TEXT NOT NULL,
    -- description: mô tả quy chế hoặc hướng dẫn phòng thi
    description      TEXT NOT NULL DEFAULT '',
    -- topic: chủ đề lọc câu hỏi tùy chọn (chỉ dùng khi không có bank_id ở luồng cũ)
    topic            TEXT NOT NULL DEFAULT '',
    -- easy_count / medium_count / hard_count: số lượng câu mỗi mức độ bốc cho từng đề
    easy_count       INTEGER NOT NULL DEFAULT 0 CHECK (easy_count >= 0),
    medium_count     INTEGER NOT NULL DEFAULT 0 CHECK (medium_count >= 0),
    hard_count       INTEGER NOT NULL DEFAULT 0 CHECK (hard_count >= 0),
    -- status: vòng đời phòng WAITING -> RUNNING -> ENDED (hoặc CANCELLED)
    status           TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'RUNNING', 'ENDED', 'CANCELLED')),
    -- duration_seconds: thời lượng làm bài tính bằng giây (0 cho PRACTICE, 60..7200 cho EXAM)
    duration_seconds INTEGER NOT NULL DEFAULT 1800   CHECK (duration_seconds >= 0),
    -- max_participants: sức chứa tối đa (NULL = không giới hạn, hoặc >= 1)
    max_participants INTEGER CHECK (max_participants IS NULL OR max_participants >= 1),
    -- starts_at / ends_at: mốc mở và đóng phòng dạng chuỗi ISO 8601 UTC
    starts_at        TEXT NOT NULL,
    ends_at          TEXT NOT NULL,
    -- starts_epoch / ends_epoch: Unix epoch (giây) tương ứng để timer thread so sánh O(1)
    starts_epoch     INTEGER NOT NULL,
    ends_epoch       INTEGER NOT NULL,
    -- ended_at: mốc thực tế phòng kết thúc (NULL khi chưa kết thúc)
    ended_at         TEXT,
    -- created_at: mốc tạo phòng thi (UTC ISO)
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    -- CHECK toàn vẹn khung giờ (dùng phép nhân số nguyên tránh sai số dấu phẩy động):
    --   1) ends_epoch > starts_epoch
    --   2) (ends_epoch - starts_epoch) > 1.5 * duration_seconds
    --      <=> 2 * (ends_epoch - starts_epoch) > 3 * duration_seconds
    CHECK (ends_epoch > starts_epoch AND 2 * (ends_epoch - starts_epoch) > 3 * duration_seconds)
);

-- ============================================================================
-- TẦNG 5: Bảng room_members — Danh sách thành viên và phân công phòng thi
-- Khóa chính ghép (room_id, user_id) tránh trùng lặp bản ghi cho 1 sinh viên/phòng.
-- ============================================================================
CREATE TABLE IF NOT EXISTS room_members (
    -- room_id: FK -> exam_rooms(id), xóa phòng sẽ xóa danh sách thành viên
    room_id     INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    -- user_id: FK -> users(id), xóa tài khoản sẽ xóa khỏi phòng
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- is_assigned: 1 nếu được giáo viên phân công vào phòng (mọi phòng đều riêng tư), 0 nếu bị gỡ quyền
    is_assigned INTEGER NOT NULL DEFAULT 0 CHECK (is_assigned IN (0, 1)),
    -- joined_at: thời điểm vào phòng chờ; NULL nếu mới chỉ phân công hoặc đã rời phòng chờ
    joined_at   TEXT,
    PRIMARY KEY (room_id, user_id)
);

-- ============================================================================
-- TẦNG 5: Bảng exam_attempts — Lưu từng lượt làm bài của thí sinh trong phòng
-- Chứa snapshot điểm sau khi nộp để bảng điểm và lịch sử không lệch nếu DB thay đổi.
-- ============================================================================
CREATE TABLE IF NOT EXISTS exam_attempts (
    -- id: khóa chính lượt làm bài
    id              INTEGER PRIMARY KEY,
    -- user_id: thí sinh làm bài; RESTRICT chặn xóa user đã có lịch sử thi
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    -- room_id: phòng thi bắt buộc (NOT NULL); RESTRICT chặn xóa phòng đã có lượt làm bài
    room_id         INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE RESTRICT,
    -- status: 'IN_PROGRESS', 'SUBMITTED' (tự nộp), 'AUTO_SUBMITTED' (hết giờ), 'ABANDONED'
    status          TEXT NOT NULL DEFAULT 'IN_PROGRESS'
                    CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'ABANDONED')),
    -- started_at: thời điểm bắt đầu lượt thi (UTC ISO)
    started_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    -- deadline_at: hạn nộp cá nhân UTC ISO (chuỗi rỗng '' với PRACTICE)
    deadline_at     TEXT NOT NULL DEFAULT '',
    -- deadline_epoch: min(ends_epoch, started + duration_seconds); 0 nếu không giới hạn giờ
    deadline_epoch  INTEGER NOT NULL DEFAULT 0,
    -- submitted_at: mốc nộp bài thực tế (NULL khi đang IN_PROGRESS)
    submitted_at    TEXT,
    -- graded_at: mốc hệ thống chốt điểm và ghi snapshot
    graded_at       TEXT,
    -- score10: snapshot điểm thang 10 làm tròn 2 chữ số thập phân (NULL khi chưa nộp)
    score10         REAL,
    -- correct_count: snapshot số câu trả lời đúng
    correct_count    INTEGER,
    -- total_questions: snapshot tổng số câu trong đề của lượt thi
    total_questions  INTEGER
);

-- ============================================================================
-- TẦNG 6: Bảng attempt_answers — Đề thi riêng đã bốc cho từng lượt làm bài
-- Mỗi dòng tương ứng 1 câu hỏi trong đề của thí sinh (hỗ trợ trộn thứ tự riêng).
-- ============================================================================
CREATE TABLE IF NOT EXISTS attempt_answers (
    -- attempt_id: FK -> exam_attempts(id), xóa lượt thi sẽ xóa toàn bộ ô câu hỏi
    attempt_id  INTEGER NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
    -- question_id: FK -> questions(id), RESTRICT bảo vệ câu hỏi đã xuất hiện trong đề thi
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    -- position: thứ tự hiển thị câu hỏi trong đề riêng của thí sinh (1..N)
    position    INTEGER NOT NULL CHECK (position >= 1),
    -- is_flagged: 1 nếu sinh viên đánh dấu xem lại (cắm cờ), 0 nếu bình thường
    is_flagged  INTEGER NOT NULL DEFAULT 0 CHECK (is_flagged IN (0, 1)),
    -- is_correct: snapshot kết quả đúng/sai sau khi chấm (NULL khi đang làm bài)
    is_correct  INTEGER CHECK (is_correct IS NULL OR is_correct IN (0, 1)),
    -- answered_at: mốc thời gian cập nhật đáp án gần nhất (NULL nếu chưa chọn/bỏ chọn hết)
    answered_at TEXT,
    -- Mỗi câu hỏi chỉ xuất hiện tối đa 1 lần trong cùng 1 lượt thi
    PRIMARY KEY (attempt_id, question_id),
    -- Mỗi vị trí thứ tự trong 1 lượt thi chỉ gắn với đúng 1 câu hỏi
    UNIQUE (attempt_id, position)
);

-- ============================================================================
-- TẦNG 7: Bảng attempt_answer_options — Các phương án thí sinh đã chọn (chuẩn 1NF)
-- Tách riêng khỏi attempt_answers để hỗ trợ sạch MULTIPLE_CHOICE và ràng buộc FK.
-- ============================================================================
CREATE TABLE IF NOT EXISTS attempt_answer_options (
    -- attempt_id, question_id, option_id: bộ 3 khóa chính ghép tránh chọn trùng 1 đáp án
    attempt_id  INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    option_id   INTEGER NOT NULL,
    PRIMARY KEY (attempt_id, question_id, option_id),
    -- Composite FK 1: đảm bảo câu hỏi này thực sự nằm trong đề của attempt_id
    FOREIGN KEY (attempt_id, question_id)
        REFERENCES attempt_answers(attempt_id, question_id) ON DELETE CASCADE,
    -- Composite FK 2: chặn gian lận gửi option_id của câu hỏi khác sang question_id này
    FOREIGN KEY (option_id, question_id)
        REFERENCES question_options(id, question_id) ON DELETE RESTRICT
);

-- Chỉ mục cho các truy vấn nóng và khóa ngoại
-- Hỗ trợ lọc môn học theo học kỳ (JOIN subjects ON semester_id)
CREATE INDEX IF NOT EXISTS ix_subjects_semester ON subjects (semester_id);
-- Hỗ trợ đếm/liệt kê câu hỏi ACTIVE trong 1 ngân hàng (question_bank.c, bank_manager.c)
CREATE INDEX IF NOT EXISTS ix_questions_bank_status ON questions (bank_id, status);
-- Hỗ trợ kiểm tra ngân hàng có đang gắn với phòng thi nào không trước khi xóa
CREATE INDEX IF NOT EXISTS ix_exam_rooms_bank ON exam_rooms (bank_id);
-- Tăng tốc truy vấn luồng nền 1 giây: tìm phòng WAITING đã tới starts_epoch
CREATE INDEX IF NOT EXISTS ix_exam_rooms_status_starts ON exam_rooms (status, starts_epoch);
-- Tăng tốc truy vấn luồng nền 1 giây: tìm phòng WAITING/RUNNING đã quá ends_epoch
CREATE INDEX IF NOT EXISTS ix_exam_rooms_status_ends ON exam_rooms (status, ends_epoch);
-- Tăng tốc tìm danh sách phòng mà 1 user_id tham gia/được phân công
CREATE INDEX IF NOT EXISTS ix_room_members_user ON room_members (user_id);
-- Tăng tốc tìm các bài IN_PROGRESS trong phòng khi kết thúc phòng (finish_room_by_id)
CREATE INDEX IF NOT EXISTS ix_exam_attempts_room_status ON exam_attempts (room_id, status);
-- Tăng tốc lấy lịch sử thi của 1 sinh viên theo thứ tự mới nhất trước
CREATE INDEX IF NOT EXISTS ix_exam_attempts_user_id ON exam_attempts (user_id, id DESC);
-- Hỗ trợ kiểm tra khóa ngoại RESTRICT khi xóa option_id khỏi question_options
CREATE INDEX IF NOT EXISTS ix_attempt_answer_options_opt ON attempt_answer_options (option_id);

-- Chặn thi quá 1 lần trong phòng chế độ EXAM ở tầng CSDL
-- Ràng buộc toàn vẹn nghiệp vụ ở mức CSDL: chặn tuyệt đối thi lần 2 trong phòng EXAM
-- (kể cả khi có lỗi ở tầng ứng dụng C hoặc chèn trực tiếp bằng SQL).
-- Phòng PRACTICE vẫn được phép INSERT nhiều lượt thi để luyện tập không giới hạn.
CREATE TRIGGER IF NOT EXISTS trg_exam_attempts_one_per_exam
BEFORE INSERT ON exam_attempts
WHEN (SELECT mode FROM exam_rooms WHERE id = NEW.room_id) = 'EXAM'
 AND EXISTS (SELECT 1 FROM exam_attempts WHERE user_id = NEW.user_id AND room_id = NEW.room_id)
BEGIN
    SELECT RAISE(ABORT, 'Sinh viên chỉ được thi 1 lần trong phòng EXAM');
END;

-- Tự động bỏ qua câu hỏi ACTIVE trùng nội dung (chuẩn hóa trim/hoa thường) trong cùng ngân hàng
-- Dùng RAISE(IGNORE) để lệnh INSERT (kể cả SQL trực tiếp hay import hàng loạt) bỏ qua bản ghi thừa.
-- Lưu ý: tầng C kiểm tra sqlite3_changes() == 0 để tăng skippedCount và không chèn nhầm question_options.
CREATE TRIGGER IF NOT EXISTS trg_questions_ignore_duplicate
BEFORE INSERT ON questions
WHEN NEW.bank_id IS NOT NULL
 AND NEW.status = 'ACTIVE'
 AND EXISTS (
     SELECT 1 FROM questions
     WHERE bank_id = NEW.bank_id
       AND status = 'ACTIVE'
       AND lower(trim(content)) = lower(trim(NEW.content))
 )
BEGIN
    SELECT RAISE(IGNORE);
END;

-- ============================================================================
-- TẦNG 5: Bảng student_reports — Báo cáo sự cố & yêu cầu quên mật khẩu
-- Gộp chung báo cáo lỗi có phân loại (SYSTEM/QUESTION/EXAM) và yêu cầu cấp lại
-- MK (category = 'PASSWORD_RESET'); lưu ngữ cảnh room_id/question_id, 3 trạng
-- thái xử lý (OPEN/RESOLVED/REJECTED), ghi chú phản hồi và mốc resolved_at.
-- ============================================================================
CREATE TABLE IF NOT EXISTS student_reports (
    -- id: khóa chính tự tăng của báo cáo
    id           INTEGER PRIMARY KEY,
    -- user_id: FK -> users(id); xóa tài khoản sẽ xóa kèm báo cáo của người đó
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- category: phân loại báo cáo (PASSWORD_RESET chỉ tạo từ luồng quên MK)
    category     TEXT NOT NULL DEFAULT 'SYSTEM'
                 CHECK (category IN ('SYSTEM', 'QUESTION', 'EXAM', 'PASSWORD_RESET')),
    -- room_id: phòng thi liên quan (bắt buộc với EXAM/QUESTION, NULL với SYSTEM/PASSWORD_RESET)
    room_id      INTEGER REFERENCES exam_rooms(id) ON DELETE SET NULL,
    -- question_id: câu hỏi liên quan (bắt buộc với QUESTION, NULL với các loại khác)
    question_id  INTEGER REFERENCES questions(id) ON DELETE SET NULL,
    -- title: tên lỗi (1..120 ký tự UTF-8 sau trim)
    title        TEXT NOT NULL,
    -- content: nội dung miêu tả lỗi (1..1000 ký tự UTF-8 sau trim)
    content      TEXT NOT NULL,
    -- status: vòng đời xử lý ('OPEN' = chờ xử lý, 'RESOLVED' = đã xử lý, 'REJECTED' = từ chối)
    status       TEXT NOT NULL DEFAULT 'OPEN'
                 CHECK (status IN ('OPEN', 'RESOLVED', 'REJECTED')),
    -- teacher_note: ghi chú phản hồi của giáo viên (bắt buộc khi REJECTED, <= 500 ký tự)
    teacher_note TEXT NOT NULL DEFAULT '',
    -- resolved_at: thời điểm giáo viên xử lý/từ chối (UTC ISO; NULL khi đang OPEN)
    resolved_at  TEXT,
    -- created_at: thời điểm tạo báo cáo theo định dạng ISO 8601 UTC
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Tăng tốc lọc báo cáo của 1 sinh viên và kiểm tra cờ resetPending (EXISTS)
CREATE INDEX IF NOT EXISTS ix_student_reports_user ON student_reports (user_id, id DESC);
-- Tăng tốc lọc danh sách báo cáo theo trạng thái & loại trên trang quản trị
CREATE INDEX IF NOT EXISTS ix_student_reports_status_cat ON student_reports (status, category, id DESC);

-- Tài khoản giáo viên mặc định (admin / admin)
-- Lưu sẵn salt + SHA-256('a1b2c3d4e5f60708' + 'admin') để đăng nhập quản trị lần đầu.
-- Chỉ chèn trực tiếp khi chạy schema.sql tạo DB mới (không dùng OR IGNORE).
INSERT INTO users (id, username, email, password_hash, salt, display_name, system_role)
VALUES (1, 'admin', 'admin@mooc.local', 'fca822c85880348170a905a08099087c84a98bc0b7ca7db5d45f01da12123a42', 'a1b2c3d4e5f60708', 'Quản trị hệ thống', 'TEACHER');

-- Đánh dấu phiên bản schema = 10 (khớp hằng DB_SCHEMA_VERSION trong include/db.h).
-- Khi server khởi động, db_init() kiểm tra PRAGMA user_version (tự nâng từ v8/v9 lên v10).
PRAGMA user_version = 10;
