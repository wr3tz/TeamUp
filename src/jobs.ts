import { ApiError, Bot } from './telegram'
import type { Store } from './store'
import type { Job } from './types'
import { roster } from './domain'
import { language } from './i18n'

export class Outbox {
  constructor(
    readonly s: Store,
    readonly bot: Bot,
  ) {}
  async drain(t: number, event?: number) {
    for (const job of await this.s.due(t, event)) {
      // Webhook and cron can pick the same job. Only the lease holder sends it.
      const claim = await this.s
        .sql(
          `UPDATE jobs SET state='sending',lease_until=?,attempts=attempts+1
        WHERE job_id=? AND dedupe_key=? AND state='pending' AND due_at<=?`,
          t + 180,
          job.job_id,
          job.dedupe_key,
          t,
        )
        .run()
      if (!claim.meta.changes) continue
      let state = 'sent',
        due = t,
        code: string | null = null
      try {
        if (!(await this.deliver(job, t))) state = 'skipped'
      } catch (err) {
        code = err instanceof ApiError ? String(err.code) : 'runtime'
        if (err instanceof ApiError && err.unchanged) state = 'sent'
        else if (err instanceof ApiError && err.code === 403) {
          state = 'failed'
          await this.s.sql('UPDATE users SET dm_enabled=0 WHERE dm_chat_id=?', job.target_chat_id).run()
        } else if (job.attempts < 3 && (code === '429' || job.kind === 'refresh')) {
          state = 'pending'
          due = t + Math.max(5, err instanceof ApiError ? (err.retryAfter ?? 60) : 60)
        } else state = code === '0' || code === 'runtime' ? 'unknown' : 'failed'
        if (state === 'failed' || state === 'unknown') console.warn('delivery', state, code)
      }
      await this.s
        .sql(
          'UPDATE jobs SET state=?,due_at=?,error_code=?,lease_until=NULL,sent_at=? WHERE job_id=? AND dedupe_key=?',
          state,
          due,
          code,
          state === 'sent' ? t : null,
          job.job_id,
          job.dedupe_key,
        )
        .run()
    }
  }
  private async deliver(job: Job, t: number) {
    const { s, bot } = this
    const e = await s.event(job.event_id)
    if (!e) return false
    const { kind, target_chat_id: target } = job
    if (job.schedule_version !== e.schedule_version && kind !== 'refresh' && kind !== 'publish')
      return false
    const v = await s.votes(e.event_id)
    if (kind === 'publish' || kind === 'refresh') {
      if (
        kind === 'publish' &&
        (e.message_id !== null || e.status === 'cancelled' || e.status === 'done')
      )
        return false
      if (kind === 'refresh' && e.message_id === null) return false
      if (
        kind === 'refresh' &&
        job.dedupe_key.startsWith('card:') &&
        !job.dedupe_key.endsWith(':' + e.revision)
      )
        return false
      const owner = !!e.invite_code
      const uid = owner ? e.creator_id : undefined
      const me = v.find((p) => p.user_id === uid)
      const ui = language(owner ? (me?.locale ?? e.lang) : e.lang)
      const choices = e.poll_open ? await s.choices(e.event_id, uid ?? 0) : []
      const card = ui.card(e, v, owner, choices, uid, bot.username)
      const keys = owner
        ? ui.privateKeys(
            { ...e, message_id: e.message_id ?? -1 },
            true,
            !!me,
            choices,
            bot.username,
            !!me?.voted,
            me?.dm_enabled === 0,
          )
        : ui.cardKeys(e, bot.username)
      const sent = await bot.send(e.chat_id, card, keys, e.message_id)
      if (!e.message_id)
        await s.sql('UPDATE events SET message_id=? WHERE event_id=?', sent.message_id, e.event_id).run()
      const fresh = await s.event(e.event_id)
      if (fresh && fresh.revision !== e.revision) {
        await s
          .sql(
            `INSERT OR IGNORE INTO jobs(event_id,kind,target_chat_id,dedupe_key,due_at,schedule_version)
          VALUES(?,'refresh',?,?,?,?)`,
            e.event_id,
            e.chat_id,
            'reconcile:' + job.job_id,
            t,
            fresh.schedule_version,
          )
          .run()
      }
      return true
    }
    if (
      kind === 'cancelled'
        ? e.status !== 'cancelled'
        : !['open', 'closed'].includes(e.status) || e.starts_at <= t
    )
      return false
    const p = v.find((x) => x.user_id === target)
    const ui = language(p?.locale ?? (e.creator_id === target ? e.lang : null))
    const r = roster(v, e.capacity)
    if (
      kind === 'ask' &&
      (e.status !== 'open' ||
        t >= e.answer_by ||
        (e.poll_open ? p?.voted : r.full) ||
        !p ||
        !['pending', 'maybe'].includes(p.answer))
    )
      return false
    if (
      kind === 'before_start' &&
      (r.going.length < e.min_people || !r.going.some((x) => x.user_id === target))
    )
      return false
    if (kind === 'promoted' && !r.going.some((x) => x.user_id === target)) return false
    const dm = await s.dm(e.chat_id, target)
    if (!dm) {
      if (kind !== 'promoted' || !p) return false
      const owner = await s.dm(e.chat_id, e.creator_id)
      if (!owner) return false
      const ownerUi = language(e.lang)
      await bot.send(owner, ownerUi.notice(kind, e, v, p), ownerUi.openKeys(e))
      return true
    }
    await bot.send(
      dm,
      ui.notice(kind, e, v, undefined, job.dedupe_key.startsWith('winner:')),
      kind === 'cancelled' ? [] : ui.openKeys(e),
    )
    return true
  }
}
