import type { Team, Meeting, Draft, Vote, Member, Person, Answer, Job, Lang, Choice } from './types'

export class Store {
  constructor(readonly db: D1Database) {}
  sql(q: string, ...values: unknown[]) {
    const s = this.db.prepare(q)
    return values.length ? s.bind(...values) : s
  }
  async all<T>(q: string, ...values: unknown[]) {
    return (await this.sql(q, ...values).all<T>()).results
  }
  async accept(update: number, actor: number | null, t: number) {
    const [, saved] = await this.db.batch([
      this.sql(
        `INSERT INTO update_limits(actor_id,since,hits,last_update)
        SELECT ?1,?2,1,?3 WHERE ?1 IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM processed_updates WHERE update_id=?3)
        ON CONFLICT(actor_id) DO UPDATE SET
          since=CASE WHEN since<=?2-60 THEN ?2 ELSE since END,
          hits=CASE WHEN since<=?2-60 THEN 1 ELSE hits+1 END,last_update=?3
        WHERE since<=?2-60 OR hits<120`,
        actor,
        t,
        update,
      ),
      this.sql(
        `INSERT OR IGNORE INTO processed_updates(update_id,received_at)
        SELECT ?1,?2 WHERE ?3 IS NULL OR EXISTS(
          SELECT 1 FROM update_limits WHERE actor_id=?3 AND last_update=?1)`,
        update,
        t,
        actor,
      ),
    ])
    return !!saved.meta.changes
  }
  async user(p: Person, dm: boolean) {
    const name = Array.from(p.first_name.trim() || '·')
      .slice(0, 40)
      .join('')
      .replace(/[\r\n]/g, ' ')
    await this.sql(
      `INSERT INTO users(user_id,display_name,dm_chat_id) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,
      dm_chat_id=COALESCE(excluded.dm_chat_id,users.dm_chat_id)
      WHERE users.display_name<>excluded.display_name
        OR (users.dm_chat_id IS NULL AND excluded.dm_chat_id IS NOT NULL)`,
      p.id,
      name,
      dm ? p.id : null,
    ).run()
  }
  async profile(id: number) {
    return (await this.sql('SELECT locale,preferred_zone FROM users WHERE user_id=?', id).first<{
      locale: Lang | null
      preferred_zone: string | null
    }>())!
  }
  dm(chat: number, user: number) {
    return this.sql(
      `SELECT dm_chat_id FROM users WHERE user_id=?1 AND dm_enabled=1 AND (
      ?2>0 OR EXISTS(SELECT 1 FROM team_members WHERE user_id=?1 AND chat_id=?2 AND active=1))`,
      user,
      chat,
    ).first<number>('dm_chat_id')
  }
  async personal(user: number, zone: string) {
    // A private meetup uses the organizer’s chat ID as its team ID.
    await this.sql(
      "INSERT OR IGNORE INTO teams(chat_id,title,owner_id,time_zone) VALUES(?,'TeamUp',?,?)",
      user,
      user,
      zone,
    ).run()
    await this.join(user, user, 0)
    return (await this.team(user))!
  }
  team(chat: number) {
    return this.sql('SELECT * FROM teams WHERE chat_id=?', chat).first<Team>()
  }
  teams(user: number) {
    return this.all<Team>(
      `SELECT teams.* FROM teams JOIN team_members m USING(chat_id)
      WHERE owner_id=? AND m.user_id=owner_id AND m.active=1 AND chat_id<0 ORDER BY title`,
      user,
    )
  }
  members(chat: number) {
    return this.all<Member>(
      `SELECT user_id,display_name,dm_enabled FROM team_members
    JOIN users USING(user_id) WHERE chat_id=? AND active=1 ORDER BY joined_at,user_id`,
      chat,
    )
  }
  async join(chat: number, user: number, t: number) {
    await this.sql(
      `INSERT INTO team_members(chat_id,user_id,joined_at) VALUES(?,?,?)
      ON CONFLICT(chat_id,user_id) DO UPDATE SET active=1`,
      chat,
      user,
      t,
    ).run()
  }
  async leave(chat: number, user: number, t: number) {
    if (chat >= 0) return
    const ids = "SELECT event_id FROM events WHERE chat_id=?1 AND status IN ('open','closed')"
    // Update the RSVP first so the waitlist trigger can promote the next guest.
    await this.db.batch([
      this.sql('UPDATE team_members SET active=0 WHERE chat_id=? AND user_id=?', chat, user),
      this.sql(
        `UPDATE rsvps SET answer='no',queue_no=NULL,answered_at=?3
        WHERE event_id IN (${ids}) AND user_id=?2 AND answer='yes'`,
        chat,
        user,
        t,
      ),
      this.sql(
        `UPDATE events SET revision=revision+1 WHERE chat_id=?1 AND status IN ('open','closed')
        AND event_id IN (SELECT event_id FROM rsvps WHERE user_id=?2)`,
        chat,
        user,
      ),
      this.sql(
        `INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
        SELECT event_id,'refresh',chat_id,'card:'||event_id||':'||revision,?3,schedule_version
        FROM events WHERE chat_id=?1 AND status IN ('open','closed')
        AND event_id IN (SELECT event_id FROM rsvps WHERE user_id=?2)`,
        chat,
        user,
        t,
      ),
      this.sql(`DELETE FROM rsvps WHERE event_id IN (${ids}) AND user_id=?2`, chat, user),
      this.sql(
        `UPDATE jobs SET state='skipped' WHERE state='pending' AND target_chat_id=?2
        AND event_id IN (SELECT event_id FROM events WHERE chat_id=?1)`,
        chat,
        user,
      ),
      this.sql("DELETE FROM sessions WHERE user_id=? AND json_extract(data,'$.chat_id')=?", user, chat),
    ])
  }
  async draft(user: number, t: number) {
    const s = await this.sql(
      'SELECT data FROM sessions WHERE user_id=? AND updated_at>?',
      user,
      t - 86400,
    ).first<string>('data')
    return s ? (JSON.parse(s) as Draft) : null
  }
  async save(user: number, d: Draft | null, t: number) {
    if (!d) {
      await this.sql('DELETE FROM sessions WHERE user_id=?', user).run()
      return
    }
    await this.sql('INSERT OR REPLACE INTO sessions VALUES(?,?,?)', user, JSON.stringify(d), t).run()
  }
  event(id: number) {
    return this.sql(
      'SELECT e.*,coalesce(e.zone,teams.time_zone) AS time_zone FROM events e JOIN teams USING(chat_id) WHERE event_id=?',
      id,
    ).first<Meeting>()
  }
  accessibleEvent(id: number, user: number) {
    return this.sql(
      `SELECT e.*,coalesce(e.zone,teams.time_zone) AS time_zone
      FROM events e JOIN teams USING(chat_id) WHERE event_id=?1
      AND (e.creator_id=?2 OR EXISTS(SELECT 1 FROM rsvps r WHERE r.event_id=e.event_id AND r.user_id=?2))
      AND (e.chat_id>0 OR EXISTS(SELECT 1 FROM team_members m WHERE m.chat_id=e.chat_id AND m.user_id=?2 AND active=1))`,
      id,
      user,
    ).first<Meeting>()
  }
  votes(id: number) {
    return this.all<Vote>(
      `SELECT user_id,display_name,dm_enabled,answer,queue_no,voted,locale
    FROM rsvps JOIN users USING(user_id) WHERE event_id=? ORDER BY user_id`,
      id,
    )
  }
  async list(user: number, t: number) {
    return this.all<Meeting>(
      `SELECT e.*,coalesce(e.zone,teams.time_zone) AS time_zone FROM events e JOIN teams USING(chat_id)
      WHERE (creator_id=? OR EXISTS (SELECT 1 FROM rsvps r WHERE r.event_id=e.event_id AND r.user_id=?))
      AND (e.chat_id>0 OR EXISTS(SELECT 1 FROM team_members m WHERE m.chat_id=e.chat_id AND m.user_id=?1 AND active=1))
      AND status IN ('open','closed') AND starts_at>? ORDER BY starts_at LIMIT 20`,
      user,
      user,
      t,
    )
  }
  async vote(id: number, user: number, a: Exclude<Answer, 'pending'>, version: number, t: number) {
    const r = await this.sql(
      `UPDATE rsvps SET answer=?1,answered_at=?2,
      queue_no=CASE WHEN ?1='yes' THEN
        (SELECT COALESCE(MAX(q.queue_no),0)+1 FROM rsvps q WHERE q.event_id=?3) END
      WHERE event_id=?3 AND user_id=?4 AND answer<>?1
        AND EXISTS (SELECT 1 FROM events WHERE event_id=?3 AND status='open' AND poll_open=0 AND starts_at>?2 AND schedule_version=?5)`,
      a,
      t,
      id,
      user,
      version,
    ).run()
    return r.meta.changes > 0
  }
  private plan(
    op: string,
    t: number,
    kind: Job['kind'],
    audience: 'chat' | 'owner' | 'guests',
    due = '?2',
    when = '1',
  ) {
    const target =
      audience === 'chat' ? 'e.chat_id' : audience === 'owner' ? 'e.creator_id' : 'r.user_id'
    const join = audience === 'guests' ? 'JOIN rsvps r ON e.event_id=r.event_id' : ''
    return this.sql(
      `INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
      SELECT e.event_id,?3,${target},?1||':'||?3||':'||${target},${due},e.schedule_version
      FROM events e ${join} WHERE e.operation=?1 AND (${when})`,
      op,
      t,
      kind,
    )
  }
  private timed(op: string, t: number) {
    return [
      this.plan(op, t, 'ask', 'guests', 'e.answer_by-7200', 'e.answer_by-7200>?2'),
      this.plan(op, t, 'summary', 'owner', 'e.answer_by', 'e.answer_by>?2'),
      this.plan(op, t, 'before_start', 'guests', 'e.starts_at-3600', 'e.starts_at-3600>?2'),
    ]
  }
  async publish(d: Draft, user: number, t: number, lang: Lang = 'ru') {
    const op = 'new:' + d.key
    const poll = !!d.slots?.length
    const token = d.chat_id === user ? crypto.randomUUID().replaceAll('-', '') : null
    await this.db.batch([
      this.sql(
        `INSERT INTO events(event_id,chat_id,creator_id,title,conditions,place,starts_at,answer_by,
        min_people,capacity,total_kop,status,operation,zone,lang,invite_code,poll_open)
        SELECT (SELECT last_id+1 FROM event_sequence WHERE singleton=1),?,?,?,?,?,?,?,?,?,?,'open',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM teams WHERE chat_id=? AND owner_id=?)
        AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND data=?)`,
        d.chat_id,
        user,
        d.title,
        d.conditions,
        d.place,
        d.starts_at,
        d.answer_by,
        d.min_people,
        d.capacity,
        d.total_kop,
        op,
        d.zone ?? null,
        lang,
        token,
        +poll,
        d.chat_id,
        user,
        user,
        JSON.stringify(d),
      ),
      this.sql(
        `INSERT INTO rsvps(event_id,user_id)
        SELECT e.event_id,m.user_id FROM events e JOIN team_members m USING(chat_id)
        WHERE e.operation=? AND m.active=1 AND m.user_id NOT IN (SELECT value FROM json_each(?))`,
        op,
        JSON.stringify(d.excluded),
      ),
      this.sql(
        'INSERT INTO options(event_id,slot) SELECT e.event_id,j.value FROM events e,json_each(?) j WHERE e.operation=?',
        JSON.stringify(d.slots ?? []),
        op,
      ),
      this.plan(op, t, 'publish', 'chat'),
      ...(poll ? this.timed(op, t).slice(0, 1) : this.timed(op, t)),
      this.sql('DELETE FROM sessions WHERE user_id=? AND data=?', user, JSON.stringify(d)),
    ])
    return this.sql('SELECT event_id FROM events WHERE operation=?', op).first<number>('event_id')
  }
  async change(
    e: Meeting,
    action: 'cancel' | 'move' | 'close' | 'done',
    t: number,
    op: string,
    start = e.starts_at,
    deadline = e.answer_by,
    zone = e.time_zone,
  ) {
    const status = { cancel: 'cancelled', move: 'open', close: 'closed', done: 'done' }[action]
    const renew = action === 'cancel' || action === 'move'
    const batch = [
      this.sql(
        `UPDATE events SET status=?,starts_at=?,answer_by=?,operation=?,zone=?,revision=revision+1,
        schedule_version=schedule_version+? WHERE event_id=? AND revision=? AND status IN ('open','closed')`,
        status,
        start,
        deadline,
        op,
        zone,
        +renew,
        e.event_id,
        e.revision,
      ),
      this.plan(op, t, 'refresh', 'chat'),
    ]
    if (action === 'move') {
      batch.push(
        this.sql(
          `UPDATE rsvps SET answer='pending',queue_no=NULL,answered_at=NULL WHERE event_id=?
        AND EXISTS(SELECT 1 FROM events WHERE operation=?)`,
          e.event_id,
          op,
        ),
        this.plan(op, t, 'rescheduled', 'guests'),
        ...this.timed(op, t),
      )
    }
    if (action === 'cancel') batch.push(this.plan(op, t, 'cancelled', 'guests'))
    const r = await this.db.batch(batch)
    return r[0].meta.changes > 0
  }

  async renewInvite(id: number, user: number, code: string, t: number) {
    const next = crypto.randomUUID().replaceAll('-', '')
    const [saved] = await this.db.batch([
      this.sql(
        `UPDATE events SET invite_code=?,revision=revision+1
        WHERE event_id=? AND creator_id=? AND chat_id=creator_id AND invite_code=?
        AND status='open' AND starts_at>? AND (poll_open=0 OR answer_by>?)`,
        next,
        id,
        user,
        code,
        t,
        t,
      ),
      this.sql(
        `INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
        SELECT event_id,'refresh',chat_id,'card:'||event_id||':'||revision,?,schedule_version
        FROM events WHERE invite_code=?`,
        t,
        next,
      ),
    ])
    return !!saved.meta.changes
  }
  async requestErase(user: number, t: number) {
    const nonce = crypto.randomUUID().replaceAll('-', '')
    await this.sql(
      'INSERT OR REPLACE INTO erase_requests(user_id,nonce,expires) VALUES(?,?,?)',
      user,
      nonce,
      t + 300,
    ).run()
    return nonce
  }
  async erase(user: number, nonce: string, t: number) {
    if (user <= 0 || !/^[0-9a-f]{32}$/.test(nonce)) return false
    // Delete the user last. Cascading the confirmation earlier would invalidate the batch.
    const guarded = (q: string) =>
      this.sql(
        q +
          ` AND EXISTS(SELECT 1 FROM erase_requests
      WHERE user_id=?1 AND nonce=?2 AND expires>?3)`,
        user,
        nonce,
        t,
      )
    const affected =
      "event_id IN (SELECT event_id FROM rsvps WHERE user_id=?1) AND creator_id<>?1 AND status IN ('open','closed')"
    const batch = await this.db.batch([
      guarded(`UPDATE rsvps SET answer='no',queue_no=NULL,answered_at=?3
        WHERE user_id=?1 AND answer='yes' AND event_id IN
        (SELECT event_id FROM events WHERE creator_id<>?1 AND status='open')`),
      guarded('UPDATE events SET revision=revision+1 WHERE ' + affected),
      guarded(`INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
        SELECT event_id,'refresh',chat_id,'card:'||event_id||':'||revision,?3,schedule_version
        FROM events WHERE ${affected}`),
      guarded('DELETE FROM jobs WHERE target_chat_id=?1'),
      guarded('DELETE FROM rsvps WHERE user_id=?1'),
      guarded('DELETE FROM team_members WHERE user_id=?1'),
      guarded('DELETE FROM events WHERE creator_id=?1'),
      guarded('DELETE FROM teams WHERE chat_id=?1 AND owner_id=?1'),
      // Owner 0 leaves the group available to its next administrator.
      guarded(
        "INSERT OR IGNORE INTO users(user_id,display_name) SELECT 0,'—' WHERE EXISTS(SELECT 1 FROM teams WHERE owner_id=?1)",
      ),
      guarded('UPDATE teams SET owner_id=0 WHERE owner_id=?1'),
      guarded(`UPDATE sessions SET data=json_set(data,'$.excluded',json(
          (SELECT json_group_array(value) FROM json_each(sessions.data,'$.excluded') WHERE value<>?1)))
          WHERE user_id<>?1 AND EXISTS(SELECT 1 FROM json_each(sessions.data,'$.excluded') WHERE value=?1)`),
      guarded('DELETE FROM update_limits WHERE actor_id=?1'),
      guarded('DELETE FROM users WHERE user_id=?1'),
    ])
    return !!batch.at(-1)!.meta.changes
  }
  async enter(token: string, user: number, t: number) {
    // A valid invitation grants access only to the matching event.
    const e = await this.sql(
      "SELECT event_id FROM events WHERE invite_code=? AND chat_id=creator_id AND status='open' AND starts_at>? AND (poll_open=0 OR answer_by>?)",
      token,
      t,
      t,
    ).first<number>('event_id')
    if (!e) return null
    const schedule = (kind: 'ask' | 'before_start', expr: string) =>
      this.sql(
        `
      INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
      SELECT event_id,?1,?2,operation||':'||?1||':'||?2,${expr},schedule_version FROM events
      WHERE event_id=?3 AND status='open' AND ${expr}>?4 AND (?1='ask' OR poll_open=0)
      AND EXISTS (SELECT 1 FROM rsvps WHERE user_id=?2 AND event_id=?3)`,
        kind,
        user,
        e,
        t,
      )
    await this.db.batch([
      this.sql(
        `INSERT OR IGNORE INTO rsvps(event_id,user_id)
        SELECT event_id,? FROM events WHERE event_id=? AND invite_code=? AND status='open' AND starts_at>? AND (poll_open=0 OR answer_by>?)`,
        user,
        e,
        token,
        t,
        t,
      ),
      schedule('ask', 'answer_by-7200'),
      schedule('before_start', 'starts_at-3600'),
    ])
    return this.event(e)
  }
  choices(id: number, user: number) {
    return this.all<Choice>(
      `SELECT p.slot,p.votes,EXISTS(SELECT 1 FROM availability a
      WHERE a.event_id=p.event_id AND a.user_id=? AND a.slot=p.slot) AS mine
      FROM poll_scores p WHERE p.event_id=? ORDER BY slot`,
      user,
      id,
    )
  }
  async select(id: number, user: number, slot: number, add: boolean, t: number) {
    const guard = `EXISTS(SELECT 1 FROM events e JOIN rsvps r USING(event_id)
      WHERE e.event_id=?1 AND r.user_id=?2 AND e.poll_open=1 AND e.status='open' AND e.answer_by>?3
      AND (?4=0 OR EXISTS(SELECT 1 FROM options WHERE event_id=?1 AND slot=?4 AND slot>?3)))`
    const args = [id, user, t, slot]
    const change =
      slot && add
        ? 'INSERT OR IGNORE INTO availability(event_id,user_id,slot) SELECT ?1,?2,?4 WHERE '
        : 'DELETE FROM availability WHERE event_id=?1 AND user_id=?2 AND (?4=0 OR slot=?4) AND '
    const result = await this.db.batch([
      this.sql(change + guard, ...args),
      this.sql('UPDATE rsvps SET voted=1 WHERE event_id=?1 AND user_id=?2 AND ' + guard, ...args),
      this.sql('UPDATE events SET revision=revision+1 WHERE event_id=?1 AND ' + guard, ...args),
      this.sql(
        `INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
        SELECT event_id,'refresh',chat_id,'card:'||event_id||':'||revision,?3,schedule_version FROM events WHERE event_id=?1 AND ${guard}`,
        ...args,
      ),
    ])
    return !!result[1].meta.changes
  }
  async decide(e: Meeting, t: number, manual = false) {
    if (!e.poll_open || e.status !== 'open') return false
    const op = 'winner:' + crypto.randomUUID()
    // Only the transaction that closes the poll can queue the result.
    const batch = await this.db.batch([
      this.sql(
        `WITH best AS (
        SELECT slot FROM poll_scores WHERE event_id=?1 AND slot>?2 AND votes>0
        ORDER BY votes DESC,slot ASC LIMIT 1
      ) UPDATE events SET starts_at=(SELECT slot FROM best),
      answer_by=max((SELECT slot FROM best)-86400,CAST(((SELECT slot FROM best)+?2)/2 AS INTEGER)),
      operation=?3,poll_open=0,revision=revision+1,schedule_version=schedule_version+1
      WHERE event_id=?1 AND poll_open=1 AND status='open' AND EXISTS(SELECT slot FROM best)
      AND (?4=1 OR answer_by<=?2)`,
        e.event_id,
        t,
        op,
        +manual,
      ),
      this.plan(op, t, 'refresh', 'chat'),
      this.plan(op, t, 'rescheduled', 'guests'),
      ...this.timed(op, t),
    ])
    if (batch[0].meta.changes) return true
    if (!manual && e.answer_by <= t) await this.change(e, 'close', t, 'empty:' + crypto.randomUUID())
    return false
  }
  async maintenance(t: number) {
    const polls = await this.all<Meeting>(
      `SELECT e.*,coalesce(e.zone,teams.time_zone) AS time_zone FROM events e JOIN teams USING(chat_id)
      WHERE poll_open=1 AND status='open' AND answer_by<=? ORDER BY answer_by LIMIT 2`,
      t,
    )
    for (const p of polls) await this.decide(p, t)

    const ended = await this.all<Meeting>(
      `SELECT e.*,coalesce(e.zone,teams.time_zone) AS time_zone FROM events e JOIN teams USING(chat_id) WHERE starts_at<=? AND status IN ('open','closed') AND (poll_open=0 OR status='closed') LIMIT 2`,
      t,
    )
    for (const e of ended) await this.change(e, 'done', t, 'end:' + e.event_id)
    await this.db.batch([
      this.sql("UPDATE jobs SET state='unknown' WHERE state='sending' AND lease_until<?", t),
      this.sql('DELETE FROM erase_requests WHERE expires<=?', t),
      this.sql(
        `DELETE FROM events WHERE event_id IN (SELECT event_id FROM events
        WHERE status IN ('done','cancelled') AND starts_at<? ORDER BY starts_at LIMIT 12)`,
        t - 30 * 86400,
      ),
      this.sql('DELETE FROM sessions WHERE updated_at<?', t - 86400),
      this.sql('DELETE FROM update_limits WHERE since<=?', t - 60),
      this.sql(
        `UPDATE jobs SET state='skipped' WHERE state='pending' AND due_at<=?1
        AND kind IN ('ask','rescheduled','summary','before_start','cancelled')
        AND (NOT EXISTS(SELECT 1 FROM users WHERE user_id=jobs.target_chat_id AND dm_enabled=1)
        OR EXISTS(SELECT 1 FROM events e WHERE e.event_id=jobs.event_id
          AND (e.schedule_version<>jobs.schedule_version OR (jobs.kind='ask' AND e.answer_by<=?1))))`,
        t,
      ),
      this.sql('DELETE FROM processed_updates WHERE received_at<?', t - 3 * 86400),
      this.sql("DELETE FROM jobs WHERE state IN ('sent','skipped') AND due_at<?", t - 30 * 86400),
    ])
  }
  due(t: number, event?: number) {
    const where = event ? 'AND event_id=?' : ''
    return this.all<Job>(
      `SELECT * FROM jobs WHERE state='pending' AND due_at<=? ${where}
      ORDER BY CASE WHEN kind IN ('publish','refresh') THEN 0 ELSE 1 END,due_at,job_id LIMIT 4`,
      t,
      ...(event ? [event] : []),
    )
  }
}
