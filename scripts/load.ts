import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { TeamUp } from '../src/bot'
import { Bot } from '../src/telegram'
import { roster } from '../src/domain'
import type { Env, Draft } from '../src/types'

const proxy = await getPlatformProxy<Env>({ persist: false })
try {
  const env = { DB: proxy.env.DB, BOT_USERNAME: 'teamup_local_bot' }
  for (const f of readdirSync('migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync('migrations/' + f, 'utf8')
    await env.DB.batch(unstable_splitSqlQuery(sql).map((q) => env.DB.prepare(q)))
  }
  let seq = 0,
    sent = 0
  const app = new TeamUp(
    env,
    new Bot(async <T>(method: string, data: Record<string, unknown>) => {
      if (method === 'sendMessage') sent++
      return { message_id: data.message_id ?? sent } as T
    }, env.BOT_USERNAME),
  )
  const s = app.store
  const now = Date.UTC(2027, 1, 1) / 1000
  const host = 900
  const slots = [now + 90000, now + 93600]
  const draft: Draft = {
    title: 'Local load',
    chat_id: host,
    key: 'test',
    excluded: [],
    step: 'preview',
    mode: 'poll',
    zone: 'Europe/Kyiv',
    slots,
    starts_at: slots[0],
    answer_by: now + 3600,
    place: '',
    conditions: '',
    min_people: 1,
    capacity: 10,
    total_kop: null,
  }
  await s.user({ id: host, first_name: 'Host' }, true)
  await s.personal(host, 'Europe/Kyiv')
  await s.save(host, draft, now)
  const id = (await s.publish(draft, host, now))!
  await app.jobs.drain(now, id)
  const e = (await s.event(id))!
  const clients = Array.from({ length: 50 }, (_, i) => 1000 + i)
  const parallel = 10
  const timings: number[] = []
  async function simulate(action: (user: number) => Promise<void>) {
    for (let i = 0; i < clients.length; i += parallel)
      await Promise.all(
        clients.slice(i, i + parallel).map(async (user) => {
          const start = performance.now()
          await action(user)
          timings.push(performance.now() - start)
        }),
      )
  }
  const start = performance.now()
  await simulate(async (user) => {
    const from = { id: user, first_name: 'Local ' + user }
    const chat = { id: user, type: 'private' }
    const message = { chat, from, message_id: user, text: '/start m_' + e.invite_code }
    await app.handle({ update_id: ++seq, message }, now)
    const press = (data: string) => ({
      update_id: ++seq,
      callback_query: { from, message, id: 'cb' + seq, data },
    })
    await app.handle(press('lang:ru:m_' + e.invite_code), now + 1)
    const vote = press('take:' + id + ':' + slots[user % 5 === 0 ? 0 : 1])
    await app.handle(vote, now + 2)
    await app.handle(vote, now + 3)
  })
  const totals = (await s.choices(id, host)).map((v) => v.votes)
  assert.deepEqual(totals, [10, 40])
  assert.equal((await s.votes(id)).length, 51)
  await Promise.all([s.decide(e, e.answer_by), s.decide(e, e.answer_by)])
  const chosen = (await s.event(id))!
  assert.equal(chosen.starts_at, slots[1])
  assert.equal(chosen.schedule_version, 2)
  await s.maintenance(e.answer_by)
  await app.jobs.drain(e.answer_by, id)
  await simulate(async (user) => {
    assert.equal(await s.vote(id, user, 'yes', 2, e.answer_by + 1), true)
  })
  const final = roster(await s.votes(id), 10)
  assert.equal(final.going.length, 10)
  assert.equal(final.waiting.length, 40)
  const queued = (await s.due(e.answer_by + 2, id)).length
  assert.equal(queued, 1)
  await app.jobs.drain(e.answer_by + 2, id)
  assert.equal((await s.due(e.answer_by + 2, id)).length, 0)
  assert.equal((await s.all('PRAGMA foreign_key_check')).length, 0)
  console.log({
    clients: clients.length,
    parallel,
    updates: seq + clients.length,
    totals,
    going: final.going.length,
    waiting: final.waiting.length,
    queuedCards: queued,
    durationSeconds: +((performance.now() - start) / 1000).toFixed(1),
    maxBatchClientMs: Math.round(Math.max(...timings)),
  })
} finally {
  await proxy.dispose()
}
