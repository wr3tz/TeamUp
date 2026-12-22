import { readFileSync } from 'node:fs'
import { syncCommands } from './commands.mjs'
import { getPlatformProxy } from 'wrangler'
import { setTimeout as sleep } from 'node:timers/promises'
import { TeamUp } from '../src/bot'
import type { Env, Update } from '../src/types'
import { api, config } from './config.mjs'

async function start() {
  const vars = config()
  const call = (name: string, data = {}) => api(vars.TELEGRAM_BOT_TOKEN, name, data)
  const info = await call('getWebhookInfo')
  const me = await call('getMe')
  if (me.username !== vars.BOT_USERNAME) throw new Error('Имя бота изменилось. Повтори npm run setup.')
  if (info.url && !process.argv.includes('--check'))
    throw new Error('У бота уже есть webhook. Для локальной проверки используй отдельного бота.')
  const proxy = await getPlatformProxy<Env>({ persist: { path: '.wrangler/state/v3' } })
  try {
    const photo = new Blob([readFileSync('assets/welcome.jpg')], { type: 'image/jpeg' })
    const app = new TeamUp({ ...proxy.env, ...vars }, undefined, photo)
    await app.store
      .sql('SELECT conditions,operation FROM events LEFT JOIN jobs USING(event_id) LIMIT 1')
      .first()
    if (process.argv.includes('--check')) {
      console.log('Telegram · @' + me.username + ' · токен принят')
      console.log('Локальная D1 · готова')
      console.log('Группы · ' + (me.can_join_groups ? 'разрешены' : 'выключены в BotFather'))
      console.log('Webhook · ' + (info.url ? 'подключён' : 'отсутствует'))
      return
    }
    await syncCommands(call)
    console.log('TeamUp · @' + me.username + ' запущен. Напиши ему /start. Для остановки нажми Ctrl+C.')
    let offset: number | undefined
    let nextTick = 0
    for (;;) {
      try {
        const now = Math.floor(Date.now() / 1000)
        if (now >= nextTick) {
          await app.store.maintenance(now)
          await app.jobs.drain(now)
          nextTick = now + 60
        }
        const updates: Update[] = await call('getUpdates', {
          timeout: 15,
          offset,
          allowed_updates: ['message', 'callback_query'],
        })
        for (const update of updates) {
          await app.handle(update, Math.floor(Date.now() / 1000))
          offset = update.update_id + 1
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Ошибка соединения'
        if (message.includes('409') || message.includes('401'))
          throw new Error('Проверь токен и убедись, что бот запущен только один раз.')
        console.warn(
          'Повтор через 5 секунд.',
          message.startsWith('Telegram') ? message : 'Проверь локальную D1.',
        )
        await sleep(5000)
      }
    }
  } finally {
    await proxy.dispose()
  }
}
start().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
