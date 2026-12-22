import { readFileSync } from 'node:fs'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'
import { inputDate, suggestedTimes } from '../src/calendar'
import { TeamUp } from '../src/bot'
import { Bot, ApiError } from '../src/telegram'
import type { Draft, Env, Keys } from '../src/types'
import worker from '../src/index'
import { limits, price, shares, parseTime, localTime, roster, pastedTime } from '../src/domain'

describe('Даты и деньги', () => {
  it('понимает локальное время и переходы на летнее время', () => {
    const zone = 'Europe/Kyiv'
    for (const alias of ['киев', 'Київ', 'Kyiv'])
      expect(pastedTime('29.12.2026 12:30 ' + alias, zone)).toEqual({
        zone,
        at: Date.UTC(2026, 11, 29, 10, 30) / 1000,
      })
    expect(parseTime('31.02.2027 18:30', zone)).toBeNull()
    expect(parseTime('29.03.2026 03:30', zone)).toBeNull()
    expect(parseTime('25.10.2026 03:30', zone)).toBeNull()
    expect(localTime(parseTime('3.2.2027 7:09', zone)!, zone)).toBe('03.02.2027 07:09')
  })
  it('убирает прошедшие и повторяющиеся варианты, возвращает со «Сегодня» к выбору дня', () => {
    const d: Draft = {
      step: 'day',
      key: 'test',
      zone: 'Europe/Kyiv',
      excluded: [],
      chat_id: 1,
      mode: 'poll',
    }
    const now = Date.UTC(2027, 0, 1, 16, 10) / 1000
    inputDate(d, 'today', now, true)
    expect(suggestedTimes(d, now)).toEqual([19, 20, 21, 22])
    inputDate(d, 'back', now, true)
    expect(d.step).toBe('day')
    inputDate(d, 'today', now, true)
    inputDate(d, '19:00', now, true)
    expect(inputDate(d, 'next', now, true)).toBe('noTime')
    inputDate(d, 'another', now, true)
    inputDate(d, 'same', now, true)
    expect(suggestedTimes(d, now)).toEqual([20, 21, 22])
    expect(inputDate(d, '19:00', now)).toBe('duplicate')
  })
  it('не теряет ни копейки', () => {
    expect(price('1 200,50 ₴')).toBe(120050)
    expect(price('-5')).toBeNull()
    expect(price('1.222')).toBeNull()
    expect(shares(100, 3)).toEqual([34, 33, 33])
    for (let i = 1; i < 90; i++) expect(shares(79343, i).reduce((a, b) => a + b, 0)).toBe(79343)
    expect(shares(1, 0)).toEqual([])
  })
  it('различает минимум и лимит', () => {
    expect(limits('4')).toEqual({ min_people: 4, capacity: null })
    expect(limits('4–6')).toEqual({ min_people: 4, capacity: 6 })
    expect(limits('7-3')).toBeNull()
  })
})

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>
const calls: { method: string; data: Record<string, unknown> }[] = []
let n = 0
let privateId = 500
let lastGroupMessage = 121
let administrator = 1
const bot = new Bot(async <T>(method: string, data: Record<string, unknown>) => {
  calls.push({ method, data })
  if (method === 'getChatAdministrators') return [{ user: { id: administrator } }] as T
  if (method === 'sendMessage' && data.chat_id === -77) lastGroupMessage++
  return { message_id: data.message_id ?? (data.chat_id === -77 ? lastGroupMessage : ++privateId) } as T
}, 'teamup_testing_bot')
let app: TeamUp
const t = Date.UTC(2027, 0, 1) / 1000
let seq = 0
const msg = (user: number, chat: number, text: string) => ({
  message_id: lastGroupMessage,
  from: { id: user, first_name: 'Игрок ' + user },
  chat: { id: chat, type: chat < 0 ? 'group' : 'private', title: 'Сбор <тест>' },
  text,
})
const send = (user: number, text: string, chat = user) =>
  app.handle({ update_id: ++seq, message: msg(user, chat, text) }, t)
const click = (user: number, data: string, chat = user, id = ++seq) =>
  app.handle(
    {
      update_id: id,
      callback_query: {
        from: { id: user, first_name: 'Игрок ' + user },
        id: 'cb' + id,
        data,
        message: msg(user, chat, ''),
      },
    },
    t,
  )
function button(prefix: string) {
  const keyboard = (calls.at(-1)!.data.reply_markup as { inline_keyboard: Keys }).inline_keyboard
  return keyboard.flat().find((b) => b.callback_data?.startsWith(prefix))!.callback_data!
}
beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false })
  const db = proxy.env.DB
  for (const file of [
    '0001_base.sql',
    '0002_bot.sql',
    '0003_invites_polls.sql',
    '0004_update_limits.sql',
    '0005_privacy.sql',
  ]) {
    if (file.startsWith('0003')) {
      const draft = { step: 'date', key: 'preupgrade', title: 'Встреча', chat_id: -88, excluded: [] }
      await db.batch([
        db.prepare("INSERT INTO users(user_id,display_name) VALUES (99,'Тест')"),
        db.prepare("INSERT INTO teams VALUES (-88,'Встречи',99,'Europe/Warsaw')"),
        db.prepare('INSERT INTO team_members(chat_id,user_id,joined_at) VALUES(-88,99,0)'),
        db
          .prepare(
            "INSERT INTO events(event_id,chat_id,creator_id,title,starts_at,answer_by,status,min_people) VALUES(0,-88,99,'Боулинг',?,?,'open',1)",
          )
          .bind(t + 90 * 86400, t + 89 * 86400),
        db.prepare("INSERT INTO rsvps(event_id,user_id,answer,queue_no) VALUES(0,99,'yes',1)"),
        db.prepare('INSERT INTO sessions VALUES (99,?,?)').bind(JSON.stringify(draft), t),
      ])
    }
    const sql = readFileSync('migrations/' + file, 'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map((q) => db.prepare(q)))
  }
  app = new TeamUp(proxy.env, bot)
}, 90000)
afterAll(async () => {
  await proxy?.dispose()
}, 30000)

describe('Сценарий на настоящей локальной D1 с тестовым Telegram', () => {
  it('сохраняет встречу, ответ, зону группы и черновик из предыдущей версии', async () => {
    expect(await app.store.event(0)).toMatchObject({
      status: 'open',
      title: 'Боулинг',
      time_zone: 'Europe/Warsaw',
      lang: 'ru',
      poll_open: 0,
      invite_code: null,
    })
    expect(await app.store.votes(0)).toMatchObject([{ answer: 'yes', queue_no: 1, voted: 0 }])
    await send(99, '/start')
    await click(99, button('lang:ru:'))
    await click(99, button('resume:'))
    expect(latest()).toContain('Как выберем время?')
    await pick(99, 'fixed', 'Europe/Warsaw', 'today', '18:00')
    expect(latest()).toContain('01.01.2027 18:00')
    expect(button('publish:')).toBe('publish:preupgrade')
  })
  it('защищает webhook и проверяет доступность D1', async () => {
    const env = {
      ...proxy.env,
      BOT_USERNAME: 'test_bot',
      TELEGRAM_BOT_TOKEN: 'dummy',
      TELEGRAM_WEBHOOK_SECRET: 'test',
    }
    const req = (secret: string, body: string) =>
      new Request('https://test/telegram', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
        body,
      })
    expect((await worker.fetch(req('bad', '{}'), env)).status).toBe(403)
    expect((await worker.fetch(req('test', '{}'), env)).status).toBe(400)
    expect((await worker.fetch(req('test', '{"update_id":77}'), env)).status).toBe(200)
    expect((await worker.fetch(new Request('https://test/health'), env)).status).toBe(200)
  })
  it('создаёт компанию только для администратора, позволяет включить личные сообщения', async () => {
    await send(2, '/team', -77)
    expect(await app.store.team(-77)).toBeNull()
    await send(1, '/team', -77)
    for (let i = 1; i <= 6; i++) {
      if (i > 1) await click(i, 'join', -77)
      await send(i, '/start notify')
      await click(i, button('lang:ru:'))
    }
    await click(2, 'join', -77)
    expect(await app.store.members(-77)).toHaveLength(6)
  })
  it('создаёт встречу со свободным текстом, экранирует HTML, исключает гостя', async () => {
    await send(1, '/new')
    await click(1, 'team:-77')
    await send(1, 'Ночной заезд <3')
    await send(1, '31.02.2027 12:10')
    expect((await app.store.draft(1, t))?.step).toBe('when')
    const info = [
      '03.01.2027 19:00',
      'Парк & пруд',
      'Берём фонари.\nБез гонок!',
      '1-2',
      '1200',
      '02.01.2027 14:00',
    ]
    await send(1, info[0])
    for (const [i, field] of ['place', 'conditions', 'limit', 'cost', 'deadline'].entries()) {
      await click(1, button('edit:').split(':').slice(0, 2).join(':') + ':' + field)
      await send(1, info[i + 1])
    }
    await click(1, button('guests:'))
    await click(1, button('pick:').split(':').slice(0, 3).join(':') + ':6')
    await click(1, button('preview:'))
    const publish = button('publish:')
    await click(1, publish)
    const e = await app.store.event(1)
    expect(e?.message_id).toBe(lastGroupMessage)
    expect(e?.total_kop).toBe(120000)
    expect(e?.conditions).toContain('Без гонок!')
    expect(await app.store.votes(1)).toHaveLength(5)
    expect(calls.some((c) => String(c.data.text).includes('Ночной заезд &lt;3'))).toBe(true)
    await click(1, publish)
    expect(await app.store.list(1, t)).toHaveLength(1)
  })
  it('отклоняет клики посторонних, другой группы и повтор уже полученного update_id', async () => {
    await click(6, 'v:1:1:yes', -77)
    await click(2, 'v:1:1:yes', -78)
    await click(2, 'confirm:1:1')
    await click(1, 'v:1:1:yes', -77, 9001)
    await click(1, 'v:1:1:no', -77, 9001)
    expect((await app.store.event(1))?.status).toBe('open')
    expect((await app.store.votes(1)).filter((p) => p.answer === 'yes').map((p) => p.user_id)).toEqual([
      1,
    ])
  })
  it('выдаёт одно последнее место при конкурентной записи, сохраняет резерв при повторном нажатии', async () => {
    const s = app.store
    await Promise.all([s.vote(1, 2, 'yes', 1, t), s.vote(1, 3, 'yes', 1, t)])
    const r = roster(await s.votes(1), 2)
    expect(r.going).toHaveLength(2)
    expect(r.waiting).toHaveLength(1)
    n = r.waiting[0].user_id
    expect(await s.vote(1, n, 'yes', 1, t)).toBe(false)
    await click(1, 'v:1:1:no', -77)
    expect(roster(await s.votes(1), 2).going.map((p) => p.user_id)).toContain(n)
    expect(
      calls.filter((c) => c.data.chat_id === n && String(c.data.text).includes('Место освободилось')),
    ).toHaveLength(1)
    await click(1, 'v:1:1:yes', -77)
    expect(roster(await s.votes(1), 2).waiting[0].user_id).toBe(1)
  })
  it('при переносе сбрасывает ответы, отвергает старую кнопку, уважает отключение ЛС', async () => {
    await click(1, 'move:1:1')
    await send(1, '05.01.2027 20:00')
    await click(1, button('publish:'))
    await click(1, 'v:1:1:yes', -77)
    expect((await app.store.votes(1)).every((p) => p.answer === 'pending')).toBe(true)
    expect((await app.store.event(1))?.schedule_version).toBe(2)
    await send(5, '/mute')
    await click(1, 'v:1:2:yes', -77)
    await click(2, 'v:1:2:maybe', -77)
    await click(3, 'v:1:2:no', -77)
    const e = (await app.store.event(1))!
    const start = calls.length
    for (let i = 0; i < 4; i++) await app.jobs.drain(e.answer_by - 7000)
    const reminders = calls.slice(start).filter((c) => String(c.data.text).includes('Сможешь прийти'))
    expect(reminders.map((c) => c.data.chat_id).sort()).toEqual([2, 4])
    await app.jobs.drain(e.answer_by)
    expect(calls.some((c) => c.data.chat_id === 1 && String(c.data.text).includes('Итоги сбора'))).toBe(
      true,
    )
  })
  it('отменяет встречу и подавляет отложенные напоминания', async () => {
    await click(1, 'confirm:1:2')
    const e = (await app.store.event(1))!
    expect(e.status).toBe('cancelled')
    await app.jobs.drain(e.starts_at - 100)
    expect(calls.some((c) => String(c.data.text).includes('Скоро встречаемся'))).toBe(false)
    expect(await app.store.vote(1, 3, 'yes', 3, t)).toBe(false)
    await app.store.maintenance(e.starts_at + 10)
  })
  it('создаёт встречу без лимита и цены и закрывает запись вручную', async () => {
    await send(1, '/new')
    await click(1, 'team:-77')
    await send(1, 'Кино')
    await send(1, '09.01.2027 19:00')
    expect(button('publish:')).toMatch(/^publish:/)
    await click(1, button('publish:'))
    expect((await app.store.event(2))?.capacity).toBeNull()
    await click(1, 'close:2:1')
    expect((await app.store.event(2))?.status).toBe('closed')
    expect(await app.store.vote(2, 1, 'yes', 1, t)).toBe(false)
  })
  it('сохраняет настройки при повторе, не переносит старые ответы и завершает встречу по времени', async () => {
    await click(1, 'copy:2:1')
    await send(1, '11.01.2027 20:00')
    await click(1, button('publish:'))
    const e = (await app.store.event(3))!
    expect(e.title).toBe('Кино')
    expect((await app.store.votes(3)).every((p) => p.answer === 'pending')).toBe(true)
    await click(1, 'v:3:1:yes', -77)
    const begin = calls.length
    for (let i = 0; i < 3; i++) await app.jobs.drain(e.starts_at - 1800, 3)
    const before = calls.slice(begin).filter((c) => String(c.data.text).includes('Скоро встречаемся'))
    expect(before.map((c) => c.data.chat_id)).toEqual([1])
    await app.store.maintenance(e.starts_at)
    expect((await app.store.event(3))?.status).toBe('done')
  })
  it('учитывает retry_after и повторяет публикацию только после паузы', async () => {
    const simulated = new Bot(async <T>(method: string, data: Record<string, unknown>) => {
      if (method === 'getChatAdministrators') return [{ user: { id: 1 } }] as T
      if (method === 'sendMessage' && data.chat_id === -77) throw new ApiError(429, 35)
      return { message_id: 999 } as T
    }, 'teamup_testing_bot')
    await send(1, '/new')
    await click(1, 'team:-77')
    const info = ['У воды', '20.01.2027 20:30', 'Берег', 'Чай с собой', '1-2', '90', '15.01.2027 18:00']
    await send(1, info[0])
    await send(1, info[1])
    for (const [i, field] of ['place', 'conditions', 'limit', 'cost', 'deadline'].entries()) {
      await click(1, button('edit:').split(':').slice(0, 2).join(':') + ':' + field)
      await send(1, info[i + 2])
    }
    const alternate = new TeamUp(proxy.env, simulated)
    await alternate.handle(
      {
        update_id: ++seq,
        callback_query: {
          from: { id: 1, first_name: 'Игрок 1' },
          id: 'delay',
          data: button('publish:'),
          message: msg(1, 1, ''),
        },
      },
      t,
    )
    await app.jobs.drain(t + 34, 4)
    expect((await app.store.event(4))?.message_id).toBeNull()
    await app.jobs.drain(t + 35, 4)
    expect((await app.store.event(4))?.message_id).toBe(lastGroupMessage)
  })
  it('не подгоняет неопределившихся, когда все места заняты', async () => {
    await click(1, 'v:4:1:yes', -77)
    await click(2, 'v:4:1:yes', -77)
    const before = calls.length
    await app.jobs.drain((await app.store.event(4))!.answer_by - 60, 4)
    expect(calls.slice(before).some((c) => String(c.data.text).includes('Сможешь прийти'))).toBe(false)
  })
})

const latest = () => String(calls.at(-1)?.data.text)
function keyboard() {
  return (calls.at(-1)!.data.reply_markup as { inline_keyboard: Keys }).inline_keyboard.flat()
}
async function pick(user: number, ...items: string[]) {
  for (const item of items) {
    const key = keyboard().find(
      (b) => b.callback_data?.startsWith('cal:') && b.callback_data.endsWith(':' + item),
    )?.callback_data
    expect(key, latest() + ' → ' + item).toBeDefined()
    await click(user, key!)
  }
}
async function openPoll(user: number, chat?: number) {
  await send(user, '/new')
  await click(user, chat ? 'team:' + chat : 'personal')
  await send(user, 'Пикник')
  await pick(user, 'poll', 'Europe/Kyiv', 'tomorrow', '18:00', 'another', 'same', '20:00', 'next')
  await click(user, button('publish:'))
  return (await app.store.list(user, t)).find((e) => e.poll_open && e.status === 'open')!
}
describe('Встречи по ссылке, язык и выбор времени', () => {
  it('при первом запуске предлагает три языка и ведёт по одному полю за раз', async () => {
    await send(10, '/new')
    expect(latest()).toContain('Which language')
    expect(keyboard().map((b) => b.text)).toEqual(['Українська', 'Русский', 'English'])
    await click(10, button('lang:ru:'))
    expect(keyboard().map((b) => b.callback_data)).toEqual(['personal', 'home'])
    await click(10, 'personal')
    await send(10, 'Прогулка <3')
    await pick(10, 'fixed', 'Europe/Kyiv')
    const stale = button('cal:')
    await send(10, '31')
    await send(10, '2')
    expect((await app.store.draft(10, t))?.step).toBe('month')
    await pick(10, 'back')
    await click(10, stale)
    expect((await app.store.draft(10, t))?.step).toBe('day')
    for (const x of ['12', '1', '2027', '16', '05']) await send(10, x)
    expect(latest()).toContain('12.01.2027 16:05')
    expect(latest()).toContain('Прогулка &lt;3')
    expect((await app.store.profile(10)).preferred_zone).toBe('Europe/Kyiv')
    await click(10, button('publish:'))
    const [e] = await app.store.list(10, t)
    expect(e.chat_id).toBe(10)
    expect(e.invite_code).toMatch(/^[a-f0-9]{32}$/)
    expect(e.starts_at).toBe(Date.UTC(2027, 0, 12, 14, 5) / 1000)
    expect(e.total_kop).toBeNull()
    await click(10, button('view:'))
    const url = keyboard().find((b) => b.url?.includes('share/url'))!.url!
    expect(new URL(url).searchParams.get('url')).toBe(
      'https://t.me/teamup_testing_bot?start=m_' + e.invite_code,
    )
  })
  it('открывает конкретное приглашение после выбора языка, повторно не добавляет гостя', async () => {
    const [e] = await app.store.list(10, t)
    const cmd = '/start m_' + e.invite_code
    await send(11, cmd)
    await click(11, button('lang:uk:'))
    expect(latest()).toContain('Прогулка')
    expect(keyboard().some((b) => b.text === '✓ Іду')).toBe(true)
    expect(latest()).not.toContain(e.invite_code!)
    await send(11, cmd)
    expect((await app.store.votes(e.event_id)).map((p) => p.answer)).toEqual(['pending', 'pending'])
    await click(11, button('v:'))
    expect(latest()).toContain('Ви у складі')
    expect(latest()).not.toContain('Игрок')
    await send(11, '/language')
    await click(11, button('lang:en:'))
    expect(latest()).toContain('Meet your friends')
    await send(11, '/events')
    expect(latest()).toContain('My meetings')
    await send(12, '/start m_' + 'a'.repeat(32))
    await click(12, button('lang:en:'))
    expect(latest()).toContain('unavailable')
    await send(12, '/start p_' + e.event_id)
    expect(latest()).toContain('unavailable')
    expect(await app.store.vote(e.event_id, 12, 'yes', 1, t)).toBe(false)
    await click(10, 'close:' + e.event_id + ':1')
    await send(12, cmd)
    expect(latest()).toContain('unavailable')
  })
  it('создаёт встречу сегодня двумя кнопками даты и времени без остальных полей', async () => {
    await send(12, '/new')
    await click(12, 'personal')
    await send(12, 'Games')
    await pick(12, 'fixed', 'Europe/Warsaw', 'today', '18:00')
    expect(latest()).toContain('01.01.2027 18:00')
    await click(12, button('publish:'))
    const [e] = await app.store.list(12, t)
    expect(e.starts_at).toBe(t + 17 * 3600)
    expect(e.lang).toBe('en')
  })
  it('сохраняет несколько отметок, позволяет снять выбор и автоматически назначает лучшую дату', async () => {
    const e = await openPoll(10)
    const id = e.event_id
    const [a, b] = await app.store.choices(id, 10)
    expect(e.answer_by).toBe(t + 20 * 3600)
    expect(await app.store.select(id, 11, a.slot, true, t)).toBe(false)
    expect(await app.store.select(id, 10, b.slot + 10, true, t)).toBe(false)
    await send(11, '/start m_' + e.invite_code)
    await send(11, '/notify')
    await click(11, 'view:' + id)
    expect(latest()).toContain('Tap every time')
    await click(11, button('take:'))
    await click(11, 'take:' + id + ':' + b.slot)
    await click(11, 'take:' + id + ':' + b.slot)
    expect((await app.store.choices(id, 11)).map((c) => c.votes)).toEqual([1, 1])
    await click(11, 'drop:' + id + ':0')
    expect((await app.store.choices(id, 11)).map((c) => c.votes)).toEqual([0, 0])
    expect((await app.store.votes(id)).find((p) => p.user_id === 11)?.voted).toBe(1)
    await click(11, 'take:' + id + ':' + b.slot)
    await click(10, 'take:' + id + ':' + a.slot)
    await click(10, 'take:' + id + ':' + b.slot)
    expect((await app.store.choices(id, 11)).map((c) => c.votes)).toEqual([1, 2])
    await click(11, 'decide:' + id + ':1')
    expect((await app.store.event(id))?.poll_open).toBe(1)
    expect(await app.store.vote(id, 11, 'yes', 1, t)).toBe(false)
    expect(await app.store.select(id, 11, b.slot, false, e.answer_by)).toBe(false)
    await app.store.maintenance(e.answer_by)
    const done = (await app.store.event(id))!
    expect(done.poll_open).toBe(0)
    expect(done.schedule_version).toBe(2)
    expect(done.starts_at).toBe(b.slot)
    expect(await app.store.decide(e, e.answer_by)).toBe(false)
    expect((await app.store.votes(id)).every((p) => p.answer === 'pending')).toBe(true)
    const before = calls.length
    for (let i = 0; i < 3; i++) await app.jobs.drain(e.answer_by, id)
    expect(
      calls
        .slice(before)
        .filter((c) => c.data.chat_id === 11 && String(c.data.text).includes('Time selected')),
    ).toHaveLength(1)
    expect(await app.store.vote(id, 11, 'yes', 2, e.answer_by + 60)).toBe(true)
  })
  it('ограничивает опрос в группе приглашёнными и при равном счёте выбирает ранний вариант', async () => {
    const e = await openPoll(1, -77)
    const id = e.event_id
    expect(e.invite_code).toBeNull()
    await send(12, '/start p_' + id)
    expect(latest()).toContain('unavailable')
    await send(1, '/start p_' + id)
    expect(latest()).toContain('Отметь все')
    for (const x of await app.store.choices(id, 1)) await click(1, 'take:' + id + ':' + x.slot)
    await click(1, 'decide:' + id + ':1')
    const done = (await app.store.event(id))!
    expect(done.poll_open).toBe(0)
    expect(done.starts_at).toBe(e.starts_at)
  })
  it('не назначает произвольное время при отсутствии голосов', async () => {
    const e = await openPoll(12)
    expect(await app.store.decide(e, t, true)).toBe(false)
    expect((await app.store.event(e.event_id))?.status).toBe('open')
    await app.store.maintenance(e.answer_by)
    expect((await app.store.event(e.event_id))?.status).toBe('closed')
    expect(await app.store.enter(e.invite_code!, 11, e.answer_by)).toBeNull()
  })
  it('все кнопки укладываются в лимит Telegram', () => {
    for (const { data } of calls) {
      const buttons =
        (data.reply_markup as { inline_keyboard?: Keys } | undefined)?.inline_keyboard?.flat() ?? []
      for (const b of buttons)
        if (b.callback_data) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64)
    }
  })
})

describe('Готовность к публикации', () => {
  it('показывает /help при первом запуске, в группе и после смены языка', async () => {
    const start = calls.length
    await send(30, '/help@teamup_testing_bot')
    await click(30, button('lang:uk:'))
    expect(latest()).toContain('Приватний чат')
    expect(latest()).toContain('/privacy')
    const cmd = calls.slice(start).find((c) => c.method === 'setMyCommands')
    expect(cmd?.data.scope).toEqual({ type: 'chat', chat_id: 30 })
    expect(cmd?.data.commands).toContainEqual({ command: 'language', description: 'Змінити мову' })
    await send(30, '/help@teamup_testing_bot', -77)
    expect(latest()).toContain('/team')
    expect(keyboard()).toEqual([
      expect.objectContaining({ url: 'https://t.me/teamup_testing_bot?start=home' }),
    ])
    await send(30, '/language')
    await click(30, button('lang:en:'))
    await send(30, '/privacy')
    expect(latest()).toContain('Cloudflare D1')
    await send(30, '/help')
    expect(latest()).toContain('Discard the current draft')
  })
  it('команда не попадает в название встречи, запрос к другому боту игнорируется', async () => {
    const n = calls.length
    await send(31, '/help@some_other_bot', -77)
    await send(31, '/help@some_other_bot')
    expect(calls).toHaveLength(n)
    expect(await app.store.sql('SELECT user_id FROM users WHERE user_id=31').first()).toBeNull()
    await send(30, '/new')
    await click(30, 'personal')
    await send(30, '/unknown')
    expect(latest()).toContain('/help')
    await send(30, '/help')
    expect((await app.store.draft(30, t))?.step).toBe('title')
    await send(30, '/cancel')
    expect(await app.store.draft(30, t)).toBeNull()
  })
  it('сдерживает частые действия, не списывает повтор и не блокирует других людей', async () => {
    const s = app.store
    await s.sql('INSERT INTO update_limits VALUES(40,?,119,0)', t).run()
    expect(await s.accept(899001, 40, t)).toBe(true)
    expect(await s.accept(899001, 40, t)).toBe(false)
    expect(await s.accept(899002, 40, t + 59)).toBe(false)
    expect(await s.accept(899003, 41, t + 59)).toBe(true)
    expect(await s.accept(899004, 40, t + 60)).toBe(true)
    expect(await s.accept(899004, 40, t + 61)).toBe(false)
    expect(await s.sql('SELECT hits FROM update_limits WHERE actor_id=40').first('hits')).toBe(1)
  })
  it('не публикует черновик, если создатель больше не администратор', async () => {
    await send(1, '/new')
    await click(1, 'team:-77')
    await send(1, 'Проверка доступа')
    await send(1, '05.02.2027 18:30')
    const publish = button('publish:')
    try {
      administrator = 2
      await click(1, publish)
      expect(latest()).toContain('права администратора')
      expect((await app.store.list(1, t)).some((e) => e.title === 'Проверка доступа')).toBe(false)
    } finally {
      administrator = 1
    }
  })
  it('при выходе из группы отзывает приглашения и голоса только этой группы', async () => {
    const e = await openPoll(1, -77)
    const id = e.event_id
    await send(2, '/start p_' + id)
    await click(2, button('take:'))
    expect((await app.store.choices(id, 2))[0].votes).toBe(1)
    const personal = await openPoll(30)
    await send(2, '/start m_' + personal.invite_code)
    const departure = {
      update_id: ++seq,
      message: { ...msg(1, -77, ''), left_chat_member: { id: 2, first_name: 'Тест' } },
    }
    await app.handle(departure, t)
    expect((await app.store.choices(id, 2))[0].votes).toBe(0)
    expect((await app.store.members(-77)).some((x) => x.user_id === 2)).toBe(false)
    expect((await app.store.list(2, t)).every((x) => x.chat_id !== -77)).toBe(true)
    expect(await app.store.accessibleEvent(id, 2)).toBeNull()
    expect(await app.store.accessibleEvent(personal.event_id, 2)).toBeTruthy()
    expect(await app.store.dm(e.chat_id, 2)).toBeNull()
    expect(await app.store.dm(personal.chat_id, 2)).toBe(2)
    await send(2, '/start p_' + id)
    expect(latest()).toContain('недоступна')
    await click(2, 'join', -77)
    await app.handle(departure, t)
    expect((await app.store.members(-77)).some((x) => x.user_id === 2)).toBe(true)
    expect(await app.store.accessibleEvent(id, 2)).toBeNull()
  })
})

describe('Управление данными', () => {
  it('меняет личную ссылку один раз, сохраняет старых гостей и закрывает вход по старой ссылке', async () => {
    for (const user of [61, 62, 63]) {
      await send(user, '/start')
      await click(user, button('lang:ru:'))
    }
    const e = await openPoll(61)
    const id = e.event_id
    const old = '/start m_' + e.invite_code
    await send(62, old)
    await click(62, button('take:'))
    await click(61, 'view:' + id)
    await click(61, button('rotate:'))
    const renew = button('renew:')
    await click(62, renew)
    expect((await app.store.event(id))?.invite_code).toBe(e.invite_code)
    await click(61, renew)
    const updated = (await app.store.event(id))!
    expect(updated.invite_code).not.toBe(e.invite_code)
    expect(keyboard().some((k) => k.url?.includes(updated.invite_code!))).toBe(true)
    await click(61, renew)
    expect((await app.store.event(id))?.invite_code).toBe(updated.invite_code)
    await send(63, old)
    expect(latest()).toContain('недоступна')
    expect(await app.store.accessibleEvent(id, 63)).toBeNull()
    expect(await app.store.accessibleEvent(id, 62)).toBeTruthy()
    expect((await app.store.choices(id, 62))[0].mine).toBe(1)
    await send(63, '/start m_' + updated.invite_code)
    expect(await app.store.accessibleEvent(id, 63)).toBeTruthy()
  })
  it('привязывает подтверждение к профилю, уважает отмену и срок действия', async () => {
    await send(62, '/privacy')
    await click(62, button('forget'))
    const yes = button('erase:')
    const no = button('keep:')
    await click(63, yes)
    expect(await app.store.profile(63)).toBeTruthy()
    await click(62, no)
    await click(62, yes)
    expect(await app.store.profile(62)).toBeTruthy()
    const token = await app.store.requestErase(62, t)
    expect(await app.store.erase(62, token, t + 300)).toBe(false)
    const replacement = await app.store.requestErase(62, t)
    expect(await app.store.erase(62, token, t)).toBe(false)
    expect(await app.store.erase(63, replacement, t)).toBe(false)
  })
  it('удаляет данные гостя и его отметки, сохраняет встречу и других участников', async () => {
    const s = app.store
    const [e] = await s.list(61, t)
    await send(62, '/new')
    await click(62, 'personal')
    await send(62, '/privacy')
    await click(62, button('forget'))
    const yes = button('erase:')
    await click(62, yes)
    expect(latest()).toContain('удалены')
    await click(62, yes)
    expect(await s.profile(62)).toBeNull()
    expect(await s.draft(62, t)).toBeNull()
    expect(await s.team(62)).toBeNull()
    expect((await s.choices(e.event_id, 63))[0].votes).toBe(0)
    expect((await s.votes(e.event_id)).map((v) => v.user_id)).toEqual([61, 63])
    expect(await s.sql('SELECT count(*) n FROM jobs WHERE target_chat_id=62').first('n')).toBe(0)
  })
  it('удаляет встречи организатора, старые номера и приглашения не используются повторно', async () => {
    const s = app.store
    const [e] = await s.list(61, t)
    expect(await s.erase(61, await s.requestErase(61, t), t)).toBe(true)
    expect(await s.event(e.event_id)).toBeNull()
    expect(await s.enter(e.invite_code!, 63, t)).toBeNull()
    const fresh = await openPoll(63)
    expect(fresh.event_id).toBeGreaterThan(e.event_id)
    expect(await s.profile(63)).toBeTruthy()
  })
  it('сохраняет участников при удалении владельца группы и проверяет нового администратора', async () => {
    const s = app.store
    try {
      administrator = 71
      await send(71, '/team', -97)
      await click(72, 'join', -97)
      expect(await s.erase(71, await s.requestErase(71, t), t)).toBe(true)
      expect(await s.profile(71)).toBeNull()
      await send(72, '/team', -97)
      expect((await s.team(-97))?.owner_id).toBe(0)
      administrator = 73
      await send(73, '/team', -97)
      expect((await s.team(-97))?.owner_id).toBe(73)
      expect((await s.members(-97)).map((m) => m.user_id)).toEqual([72, 73])
      expect(await s.all('PRAGMA foreign_key_check')).toHaveLength(0)
    } finally {
      administrator = 1
    }
  })
  it('очищает историю спустя 30 дней, сохраняя недавние встречи', async () => {
    const s = app.store
    const current = (await s.list(63, t))[0]
    await s.change(current, 'cancel', t, 'privacy-cancel')
    await s.maintenance(current.starts_at + 29 * 86400)
    expect(await s.event(current.event_id)).toBeTruthy()
    await s.maintenance(current.starts_at + 31 * 86400)
    expect(await s.event(current.event_id)).toBeNull()
  })
})

describe('Проверка связи из Worker', () => {
  const probe = (secret: string) =>
    worker.fetch(
      new Request('https://test/ready', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
      }),
      {
        DB: proxy.env.DB,
        TELEGRAM_WEBHOOK_SECRET: 'abc',
        TELEGRAM_BOT_TOKEN: 'test-only',
        BOT_USERNAME: 'test_bot',
      },
    )
  it('вызывает только методы чтения с верным секретом', async () => {
    const send = vi.fn(async (url: string) =>
      Response.json({
        ok: true,
        result: url.endsWith('/getMe')
          ? { username: 'test_bot' }
          : { url: 'https://test/telegram', pending_update_count: 0 },
      }),
    )
    vi.stubGlobal('fetch', send)
    try {
      expect((await probe('bad')).status).toBe(403)
      expect(send).not.toHaveBeenCalled()
      expect((await probe('abc')).status).toBe(200)
      expect(send.mock.calls.map(([uri]) => uri.split('/').at(-1))).toEqual(['getMe', 'getWebhookInfo'])
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('показывает недоступность Telegram даже при исправном подключении D1', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('test-only')))
    try {
      const r = await probe('abc')
      expect(r.status).toBe(503)
      expect(await r.text()).not.toContain('test-only')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('Приветственное сообщение TeamUp', () => {
  const cover = new Blob([readFileSync('assets/welcome.jpg')], { type: 'image/jpeg' })
  it('показывает картинку с языками и сохраняет ссылку при первом входе', async () => {
    const illustrated = new TeamUp(proxy.env, bot, cover)
    const e = await openPoll(30)
    const entry = 'm_' + e.invite_code
    await illustrated.handle({ update_id: ++seq, message: msg(102, 102, '/start ' + entry) }, t)
    expect(calls.at(-1)?.method).toBe('sendPhoto')
    expect(calls.at(-1)?.data.caption).toContain('Which language')
    expect(calls.at(-1)?.data.photo).toBe(cover)
    expect(button('lang:uk:')).toBe('lang:uk:' + entry)
    await click(102, button('lang:uk:'))
    expect(latest()).toContain(e.title)
    const first = calls.length
    await illustrated.handle({ update_id: ++seq, message: msg(102, 102, '/start ' + entry) }, t)
    expect(calls.slice(first).some((c) => c.method === 'sendPhoto')).toBe(false)
    expect(latest()).toContain(e.title)
    await illustrated.handle({ update_id: ++seq, message: msg(102, 102, '/start') }, t)
    expect(calls.at(-1)?.method).toBe('sendPhoto')
    expect(calls.at(-1)?.data.caption).toContain('Зустрічі з друзями')
    expect(button('new')).toBe('new')
    await illustrated.handle({ update_id: ++seq, message: msg(102, 102, '/language') }, t)
    expect(calls.at(-1)?.method).toBe('sendMessage')
  })
  it('если Telegram отклонит фото, вернёт все кнопки в текстовом сообщении', async () => {
    const client = new Bot(async <T>(method: string, data: Record<string, unknown>) => {
      if (method === 'sendPhoto') throw new ApiError(400)
      return bot.call<T>(method, data)
    }, bot.username)
    const illustrated = new TeamUp(proxy.env, client, cover)
    await illustrated.handle({ update_id: ++seq, message: msg(103, 103, '/start') }, t)
    expect(calls.at(-1)?.method).toBe('sendMessage')
    expect(latest()).toContain('Which language')
    expect(keyboard().map((k) => k.text)).toEqual(['Українська', 'Русский', 'English'])
  })
})
