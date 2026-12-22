-- TeamUp • 001 • Cloudflare D1 / SQLite
-- Первая миграция для пустой базы. Время в секундах Unix UTC, суммы в копейках UAH.
-- Идентификаторы чатов Telegram могут быть отрицательными.
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  user_id INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  dm_chat_id INTEGER UNIQUE,
  dm_enabled INTEGER NOT NULL DEFAULT 0 CHECK (dm_enabled IN (0, 1)),
  CHECK (dm_enabled = 0 OR dm_chat_id IS NOT NULL)
);

CREATE TABLE teams (
  chat_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users(user_id),
  time_zone TEXT NOT NULL
);

CREATE TABLE team_members (
  chat_id INTEGER NOT NULL REFERENCES teams(chat_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(user_id),
  joined_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE events (
  event_id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES teams(chat_id),
  creator_id INTEGER NOT NULL REFERENCES users(user_id),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
  conditions TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  starts_at INTEGER NOT NULL,
  answer_by INTEGER NOT NULL CHECK (answer_by < starts_at),
  min_people INTEGER NOT NULL CHECK (min_people >= 1),
  capacity INTEGER CHECK (capacity IS NULL OR capacity >= min_people),
  total_kop INTEGER CHECK (total_kop IS NULL OR total_kop >= 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','open','closed','cancelled','done')),
  message_id INTEGER,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  schedule_version INTEGER NOT NULL DEFAULT 1 CHECK (schedule_version >= 1),
  UNIQUE (chat_id, message_id)
);

CREATE INDEX events_by_chat ON events(chat_id, status, starts_at);

-- При публикации здесь появляется одна строка на каждого приглашённого.
-- queue_no выдаётся при переходе в yes. Смена ответа освобождает позицию.
CREATE TABLE rsvps (
  event_id INTEGER NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(user_id),
  answer TEXT NOT NULL DEFAULT 'pending'
    CHECK (answer IN ('pending','yes','maybe','no')),
  queue_no INTEGER,
  answered_at INTEGER,
  PRIMARY KEY (event_id, user_id),
  UNIQUE (event_id, queue_no),
  CHECK ((answer = 'yes' AND queue_no IS NOT NULL AND queue_no > 0)
      OR (answer <> 'yes' AND queue_no IS NULL))
);

CREATE INDEX rsvps_by_user ON rsvps(user_id, event_id);

-- Первые N согласившихся играют. У остальных номер в резерве начинается с 1.
CREATE VIEW roster AS
WITH willing AS (
  SELECT r.event_id, r.user_id, e.capacity,
         row_number() OVER (PARTITION BY r.event_id ORDER BY r.queue_no) AS pos
  FROM rsvps r JOIN events e ON e.event_id = r.event_id
  WHERE r.answer = 'yes'
)
SELECT event_id, user_id, pos,
       CASE WHEN capacity IS NULL OR pos <= capacity THEN 'going' ELSE 'reserve' END AS role,
       CASE WHEN pos > capacity THEN pos - capacity END AS reserve_no
FROM willing;

-- Одно задание на получателя, событие, действие и соответствующую версию.
-- target_chat_id может обозначать личный чат или группу.
CREATE TABLE jobs (
  job_id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN
    ('publish','refresh','ask','summary','before_start','promoted','cancelled','rescheduled')),
  target_chat_id INTEGER NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','sending','sent','skipped','failed','unknown')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_until INTEGER,
  sent_at INTEGER,
  error_code TEXT
);

CREATE INDEX jobs_due ON jobs(state, due_at);
CREATE INDEX jobs_by_event ON jobs(event_id, kind, state);

CREATE TABLE processed_updates (
  update_id INTEGER PRIMARY KEY,
  received_at INTEGER NOT NULL
);
CREATE INDEX updates_by_age ON processed_updates(received_at);
