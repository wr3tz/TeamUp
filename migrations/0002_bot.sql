-- Состояние диалогов хранится в D1 между независимыми вызовами Worker.
CREATE TABLE sessions (
  user_id INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
ALTER TABLE events ADD COLUMN operation TEXT;
CREATE UNIQUE INDEX event_operation ON events(operation);
CREATE INDEX events_to_close ON events(status, starts_at);
ALTER TABLE jobs ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 1;
CREATE INDEX jobs_lease ON jobs(state, lease_until);
CREATE INDEX members_by_user ON team_members(user_id,active);

-- Запоминаем первого резервиста до потери места. Второй UPDATE другого
-- участника не может перехватить запись между триггером и сменой ответа.
CREATE TRIGGER on_release BEFORE UPDATE OF answer ON rsvps
WHEN OLD.answer='yes' AND NEW.answer IN ('no','maybe')
BEGIN
  INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
  SELECT e.event_id,'promoted',w.user_id,'up:'||e.event_id||':'||e.revision,NEW.answered_at,e.schedule_version
  FROM events e JOIN roster w ON w.event_id=e.event_id AND w.reserve_no=1
    JOIN roster p ON p.event_id=e.event_id AND p.user_id=OLD.user_id AND p.role='going'
  WHERE e.event_id=OLD.event_id AND e.status='open';
END;

CREATE TRIGGER answer_changed AFTER UPDATE OF answer ON rsvps
WHEN OLD.answer<>NEW.answer AND NEW.answer<>'pending'
BEGIN
  UPDATE events SET revision=revision+1 WHERE event_id=NEW.event_id;
  INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
  SELECT event_id,'refresh',chat_id,'card:'||event_id||':'||revision,NEW.answered_at,schedule_version
  FROM events WHERE event_id=NEW.event_id AND status='open';
END;
