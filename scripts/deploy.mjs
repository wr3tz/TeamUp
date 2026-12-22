import { ready } from './ready.mjs'
import { syncCommands } from './commands.mjs'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { api, config } from './config.mjs'

function wrangler(...args) {
  console.log('Wrangler · ' + (args[0] === 'd1' ? args.slice(0, 2).join(' ') : args[0]))
  const child = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', WRANGLER_HIDE_BANNER: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const output = child.stdout ?? ''
  if (child.status !== 0 && /10034\b|verify your email address/i.test(output + child.stderr)) {
    throw new Error(
      'Cloudflare требует подтверждения почты (10034). Проверь письмо или открой https://dash.cloudflare.com/profile и нажми Send verification email. После подтверждения повтори публикацию. Уже созданная D1 сохранена.',
    )
  }
  if (child.status !== 0)
    throw new Error('Wrangler не выполнил команду. Проверь авторизацию и настройки Cloudflare.')
  return output
}
async function deploy() {
  if (!process.stdin.isTTY) throw new Error('Запускай публикацию в интерактивном терминале.')
  const vars = config()
  const token = vars.TELEGRAM_BOT_TOKEN
  const me = await api(token, 'getMe')
  const name = 'teamup-' + me.username.toLowerCase().replaceAll('_', '-')
  if (me.username !== vars.BOT_USERNAME) throw new Error('Обнови имя бота через npm run setup.')
  const current = await api(token, 'getWebhookInfo')
  const file = 'wrangler.local.json'
  if (current.url && (!existsSync(file) || !new URL(current.url).hostname.startsWith(name + '.')))
    throw new Error('У бота подключён другой webhook. Проверь его перед публикацией.')
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(
    'Останови локального бота. Подтверди Workers Free и публикацию ' +
      name +
      ' с удалённой D1 и webhook [да/нет] ',
  )
  prompt.close()
  if (answer.trim().toLowerCase() !== 'да') return
  const cfg = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
  cfg.name = name
  const db = cfg.d1_databases[0]
  db.database_name = name
  if (!existsSync(file)) {
    const output = wrangler('d1', 'create', name, '--update-config=false')
    const uuid = output.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0]
    if (!uuid) throw new Error('Не удалось прочитать ID новой D1. Сохрани ID из вывода Wrangler.')
    db.database_id = uuid
  } else {
    const old = JSON.parse(readFileSync(file, 'utf8'))
    if (old.name !== name || !old.d1_databases[0]?.database_id)
      throw new Error('Этот каталог привязан к другой конфигурации Cloudflare.')
    db.database_id = old.d1_databases[0].database_id
  }
  writeFileSync(file, JSON.stringify(cfg, null, 2))
  wrangler('d1', 'migrations', 'apply', 'DB', '--remote', '--config', file)
  const output = wrangler('deploy', '--config', file, '--secrets-file', '.dev.vars')
  const base = output
    .match(/https:\/\/[\w-]+\.[\w-]+\.workers\.dev\b/gi)
    ?.find((v) => v.startsWith('https://' + name + '.'))
  if (!base)
    throw new Error('Адрес workers.dev не найден. Проверь поддомен в Cloudflare и повтори публикацию.')
  const url = base + '/telegram'
  if (current.url && current.url !== url)
    throw new Error('Адрес webhook изменился. Автоматическая замена отключена.')
  for (let i = 0; i < 8; i++) {
    const health = await fetch(base + '/health', { signal: AbortSignal.timeout(4000) })
      .then((r) => r.json())
      .catch(() => null)
    if (health?.service === 'TeamUp' && health.configured && health.database === 'ok') {
      await api(token, 'setWebhook', {
        url,
        secret_token: vars.TELEGRAM_WEBHOOK_SECRET,
        max_connections: 1,
        allowed_updates: ['message', 'callback_query'],
      })
      if ((await api(token, 'getWebhookInfo')).url !== url)
        throw new Error('Telegram не подтвердил адрес.')
      await ready(base, vars.TELEGRAM_WEBHOOK_SECRET)
      await syncCommands((method, data) => api(token, method, data))
      console.log('Готово. Напиши /start боту @' + me.username)
      return
    }
    await sleep(3000)
  }
  throw new Error(
    'Worker пока не прошёл проверку. Webhook не установлен. Повтори после проверки /health.',
  )
}
deploy().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
