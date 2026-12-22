-- Отдельное окно на пользователя, общее для всех экземпляров Worker.
-- Схема processed_updates совместима с предыдущим Worker при откате.
CREATE TABLE update_limits (
  actor_id INTEGER PRIMARY KEY,
  since INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  last_update INTEGER NOT NULL
);
CREATE INDEX update_limits_since ON update_limits(since);
