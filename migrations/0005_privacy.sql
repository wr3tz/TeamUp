-- Запрос подтверждения одноразовый. Сохраняется только последняя кнопка.
CREATE TABLE erase_requests (
  user_id INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  nonce TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
);
CREATE INDEX erase_expiry ON erase_requests(expires);

-- Старые ссылки и кнопки никогда не должны открывать другую встречу после удаления.
CREATE TABLE event_sequence (singleton INTEGER PRIMARY KEY CHECK(singleton=1), last_id INTEGER NOT NULL);
INSERT INTO event_sequence SELECT 1,coalesce(max(event_id),0) FROM events;
CREATE TRIGGER remember_event_id AFTER INSERT ON events
BEGIN
  UPDATE event_sequence SET last_id=max(last_id,NEW.event_id) WHERE singleton=1;
END;
CREATE INDEX meetings_owner ON events(creator_id);
CREATE INDEX job_target ON jobs(target_chat_id);
CREATE INDEX teams_owner ON teams(owner_id);
-- Для одной карточки достаточно обновить последнее состояние.
CREATE TRIGGER compact_pending_cards AFTER INSERT ON jobs
WHEN NEW.kind='refresh'
BEGIN
  DELETE FROM jobs WHERE event_id=NEW.event_id AND kind='refresh'
    AND state='pending' AND job_id<>NEW.job_id;
END;
