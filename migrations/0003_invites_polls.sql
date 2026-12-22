-- Старые встречи остаются открытыми в исходных группах и часовом поясе.
ALTER TABLE users ADD COLUMN locale TEXT CHECK (locale IN ('uk','ru','en'));
ALTER TABLE users ADD COLUMN preferred_zone TEXT;
ALTER TABLE events ADD COLUMN zone TEXT;
ALTER TABLE events ADD COLUMN lang TEXT NOT NULL DEFAULT 'ru';
ALTER TABLE events ADD COLUMN invite_code TEXT;
ALTER TABLE events ADD COLUMN poll_open INTEGER NOT NULL DEFAULT 0 CHECK(poll_open IN (0,1));
CREATE UNIQUE INDEX event_invite ON events(invite_code) WHERE invite_code IS NOT NULL;
CREATE INDEX poll_until ON events(poll_open, status, answer_by);
CREATE TABLE options (
  event_id INTEGER NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  PRIMARY KEY(event_id,slot)
);
CREATE TABLE availability (
  event_id INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY(event_id,slot,user_id),
  FOREIGN KEY(event_id,slot) REFERENCES options(event_id,slot) ON DELETE CASCADE,
  FOREIGN KEY(event_id,user_id) REFERENCES rsvps(event_id,user_id) ON DELETE CASCADE
);
CREATE INDEX availability_by_user ON availability(event_id,user_id);
ALTER TABLE rsvps ADD COLUMN voted INTEGER NOT NULL DEFAULT 0;
CREATE VIEW poll_scores AS
SELECT o.event_id,o.slot,count(a.user_id) AS votes
FROM options o LEFT JOIN availability a USING(event_id,slot) GROUP BY o.event_id,o.slot;
