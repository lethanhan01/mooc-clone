-- CSDL SQLite3 chuẩn 1NF-3NF (12 bảng, đồ thị khóa ngoại DAG 7 tầng không vòng tròn)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email         TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    system_role   TEXT NOT NULL DEFAULT 'STUDENT' CHECK (system_role IN ('TEACHER', 'STUDENT')),
    status        TEXT NOT NULL DEFAULT 'ACTIVE'  CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    -- shortcut: lưu temp_password plaintext phục vụ demo tài khoản sinh viên; xóa cột này nếu chạy production
    temp_password TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS semesters (
    id         INTEGER PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1))
);

CREATE TABLE IF NOT EXISTS subjects (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL COLLATE NOCASE,
    name        TEXT NOT NULL,
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    department  TEXT NOT NULL DEFAULT 'CNTT',
    UNIQUE (semester_id, code)
);

CREATE TABLE IF NOT EXISTS question_banks (
    id          INTEGER PRIMARY KEY,
    subject_id  INTEGER NOT NULL UNIQUE REFERENCES subjects(id) ON DELETE CASCADE,
    description TEXT NOT NULL DEFAULT '',
    -- shortcut: CSV tags để giữ schema gọn; tách bảng bank_tags nếu cần lọc SQL theo tag
    tags        TEXT NOT NULL DEFAULT '',
    owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS questions (
    id            INTEGER PRIMARY KEY,
    bank_id       INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    topic         TEXT NOT NULL,
    difficulty    TEXT NOT NULL CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
    question_type TEXT NOT NULL DEFAULT 'SINGLE_CHOICE'
                  CHECK (question_type IN ('SINGLE_CHOICE', 'MULTIPLE_CHOICE')),
    content       TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DRAFT', 'ARCHIVED')),
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS question_options (
    id          INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    position    INTEGER NOT NULL CHECK (position >= 1),
    is_correct  INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
    UNIQUE (question_id, position),
    UNIQUE (id, question_id)
);

CREATE TABLE IF NOT EXISTS exam_rooms (
    id               INTEGER PRIMARY KEY,
    owner_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    bank_id          INTEGER NOT NULL REFERENCES question_banks(id) ON DELETE RESTRICT,
    mode             TEXT NOT NULL DEFAULT 'EXAM'    CHECK (mode IN ('EXAM', 'PRACTICE')),
    name             TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    topic            TEXT NOT NULL DEFAULT '',
    easy_count       INTEGER NOT NULL DEFAULT 0 CHECK (easy_count >= 0),
    medium_count     INTEGER NOT NULL DEFAULT 0 CHECK (medium_count >= 0),
    hard_count       INTEGER NOT NULL DEFAULT 0 CHECK (hard_count >= 0),
    visibility       TEXT NOT NULL DEFAULT 'PUBLIC'  CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
    status           TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'RUNNING', 'ENDED', 'CANCELLED')),
    duration_seconds INTEGER NOT NULL DEFAULT 1800   CHECK (duration_seconds >= 0),
    max_participants INTEGER CHECK (max_participants IS NULL OR max_participants >= 1),
    starts_at        TEXT NOT NULL,
    ends_at          TEXT NOT NULL,
    starts_epoch     INTEGER NOT NULL,
    ends_epoch       INTEGER NOT NULL,
    ended_at         TEXT,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    CHECK (ends_epoch > starts_epoch AND 2 * (ends_epoch - starts_epoch) > 3 * duration_seconds)
);

CREATE TABLE IF NOT EXISTS room_members (
    room_id     INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_assigned INTEGER NOT NULL DEFAULT 0 CHECK (is_assigned IN (0, 1)),
    joined_at   TEXT,
    PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS exam_attempts (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    room_id         INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE RESTRICT,
    status          TEXT NOT NULL DEFAULT 'IN_PROGRESS'
                    CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'ABANDONED')),
    started_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    deadline_at     TEXT NOT NULL DEFAULT '',
    deadline_epoch  INTEGER NOT NULL DEFAULT 0,
    submitted_at    TEXT,
    graded_at       TEXT,
    score10         REAL,
    correct_count   INTEGER,
    total_questions INTEGER
);

CREATE TABLE IF NOT EXISTS attempt_answers (
    attempt_id  INTEGER NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    position    INTEGER NOT NULL CHECK (position >= 1),
    is_flagged  INTEGER NOT NULL DEFAULT 0 CHECK (is_flagged IN (0, 1)),
    is_correct  INTEGER CHECK (is_correct IS NULL OR is_correct IN (0, 1)),
    answered_at TEXT,
    PRIMARY KEY (attempt_id, question_id),
    UNIQUE (attempt_id, position)
);

CREATE TABLE IF NOT EXISTS attempt_answer_options (
    attempt_id  INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    option_id   INTEGER NOT NULL,
    PRIMARY KEY (attempt_id, question_id, option_id),
    FOREIGN KEY (attempt_id, question_id)
        REFERENCES attempt_answers(attempt_id, question_id) ON DELETE CASCADE,
    FOREIGN KEY (option_id, question_id)
        REFERENCES question_options(id, question_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id            INTEGER PRIMARY KEY,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action        TEXT NOT NULL,
    -- shortcut: denormalized room_id để lọc log theo phòng qua index kể cả khi attempt_id NULL
    room_id       INTEGER REFERENCES exam_rooms(id) ON DELETE SET NULL,
    attempt_id    INTEGER REFERENCES exam_attempts(id) ON DELETE SET NULL,
    ip_address    TEXT NOT NULL DEFAULT '127.0.0.1',
    metadata      TEXT NOT NULL DEFAULT '',
    occurred_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Chỉ mục cho các truy vấn nóng và khóa ngoại
CREATE INDEX IF NOT EXISTS ix_subjects_semester ON subjects (semester_id);
CREATE INDEX IF NOT EXISTS ix_questions_bank_status ON questions (bank_id, status);
CREATE INDEX IF NOT EXISTS ix_exam_rooms_bank ON exam_rooms (bank_id);
CREATE INDEX IF NOT EXISTS ix_exam_rooms_status_starts ON exam_rooms (status, starts_epoch);
CREATE INDEX IF NOT EXISTS ix_exam_rooms_status_ends ON exam_rooms (status, ends_epoch);
CREATE INDEX IF NOT EXISTS ix_room_members_user ON room_members (user_id);
CREATE INDEX IF NOT EXISTS ix_exam_attempts_room_status ON exam_attempts (room_id, status);
CREATE INDEX IF NOT EXISTS ix_exam_attempts_user_id ON exam_attempts (user_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_attempt_answer_options_opt ON attempt_answer_options (option_id);
CREATE INDEX IF NOT EXISTS ix_audit_logs_room_id ON audit_logs (room_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_audit_logs_room_actor_action ON audit_logs (room_id, actor_user_id, action);

-- Chặn thi quá 1 lần trong phòng chế độ EXAM ở tầng CSDL
CREATE TRIGGER IF NOT EXISTS trg_exam_attempts_one_per_exam
BEFORE INSERT ON exam_attempts
WHEN (SELECT mode FROM exam_rooms WHERE id = NEW.room_id) = 'EXAM'
 AND EXISTS (SELECT 1 FROM exam_attempts WHERE user_id = NEW.user_id AND room_id = NEW.room_id)
BEGIN
    SELECT RAISE(ABORT, 'Sinh viên chỉ được thi 1 lần trong phòng EXAM');
END;

-- Tài khoản giáo viên mặc định (admin / admin)
INSERT INTO users (id, username, email, password_hash, salt, display_name, system_role)
VALUES (1, 'admin', 'admin@mooc.local', 'fca822c85880348170a905a08099087c84a98bc0b7ca7db5d45f01da12123a42', 'a1b2c3d4e5f60708', 'Quản trị hệ thống', 'TEACHER');

PRAGMA user_version = 2;
