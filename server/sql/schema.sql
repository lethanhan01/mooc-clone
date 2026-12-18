-- CSDL SQLite3 đơn giản, dễ học (toàn lệnh SQL cơ bản)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    system_role   TEXT NOT NULL DEFAULT 'STUDENT',
    status        TEXT NOT NULL DEFAULT 'ACTIVE',
    temp_password TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS semesters (
    id         INTEGER PRIMARY KEY,
    code       TEXT NOT NULL UNIQUE,
    label      TEXT NOT NULL,
    is_current INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS subjects (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    department  TEXT NOT NULL DEFAULT 'CNTT'
);

CREATE TABLE IF NOT EXISTS question_banks (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    subject_id  INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    description TEXT NOT NULL DEFAULT '',
    tags        TEXT NOT NULL DEFAULT '',
    owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS questions (
    id            INTEGER PRIMARY KEY,
    bank_id       INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    topic         TEXT NOT NULL,
    difficulty    TEXT NOT NULL,
    question_type TEXT NOT NULL DEFAULT 'SINGLE_CHOICE',
    content       TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'ACTIVE',
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS question_options (
    id          INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    position    INTEGER NOT NULL,
    is_correct  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS exam_rooms (
    id               INTEGER PRIMARY KEY,
    room_code        TEXT NOT NULL UNIQUE,
    owner_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id       INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    bank_id          INTEGER REFERENCES question_banks(id) ON DELETE SET NULL,
    mode             TEXT NOT NULL DEFAULT 'EXAM',
    name             TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    topic            TEXT NOT NULL DEFAULT '',
    easy_count       INTEGER NOT NULL DEFAULT 0,
    medium_count     INTEGER NOT NULL DEFAULT 0,
    hard_count       INTEGER NOT NULL DEFAULT 0,
    visibility       TEXT NOT NULL DEFAULT 'PUBLIC',
    status           TEXT NOT NULL DEFAULT 'WAITING',
    duration_seconds INTEGER NOT NULL DEFAULT 1800,
    max_participants INTEGER,
    started_at       TEXT,
    ends_at          TEXT,
    ended_at         TEXT,
    started_epoch    INTEGER NOT NULL DEFAULT 0,
    ends_epoch       INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS room_members (
    room_id   INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS exam_attempts (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id        INTEGER REFERENCES exam_rooms(id) ON DELETE CASCADE,
    mode           TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    started_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deadline_at    TEXT NOT NULL DEFAULT '',
    deadline_epoch INTEGER NOT NULL DEFAULT 0,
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
    id            INTEGER PRIMARY KEY,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action        TEXT NOT NULL,
    entity_type   TEXT NOT NULL DEFAULT '',
    entity_id     INTEGER,
    ip_address    TEXT NOT NULL DEFAULT '127.0.0.1',
    metadata      TEXT NOT NULL DEFAULT '{}',
    occurred_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Tài khoản giáo viên mặc định (admin / admin)
INSERT INTO users (id, username, email, password_hash, salt, display_name, system_role)
VALUES (1, 'admin', 'admin@mooc.local', 'fca822c85880348170a905a08099087c84a98bc0b7ca7db5d45f01da12123a42', 'a1b2c3d4e5f60708', 'Quản trị hệ thống', 'TEACHER');
