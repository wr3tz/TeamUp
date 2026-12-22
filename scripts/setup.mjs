import { randomBytes } from 'node:crypto'
import { writeFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { api, tokenFromInput } from './config.mjs'

async function setup() {
  if (!process.stdin.isTTY) throw new Error('Нужен интерактивный терминал.')
  if (existsSync('.dev.vars')) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await prompt.question('Заменить локальные настройки бота? [да/нет] ')
    prompt.close()
    if (answer.trim().toLowerCase() !== 'да') return
  }
  const input = createInterface({
    input: process.stdin,
    terminal: true,
    output: new Writable({
      write(_chunk, _encoding, cb) {
        cb()
      },
    }),
  })
  console.log('Вставь токен от @BotFather одной строкой и нажми Enter. Символы скрыты.')
  console.log('Если Ctrl+V не вставляет текст, используй правую кнопку мыши или Shift+Insert.')
  const raw = await input.question('')
  input.close()
  if (!raw.trim())
    throw new Error('Терминал получил пустую строку. Попробуй вставить токен через Shift+Insert.')
  const token = tokenFromInput(raw)
  if (!token)
    throw new Error(
      'Не удалось разобрать ввод. Скопируй только токен из @BotFather. Запрос в Telegram не отправлялся.',
    )
  const me = await api(token, 'getMe')
  const secret = randomBytes(32).toString('hex')
  writeFileSync(
    '.dev.vars',
    [
      'TELEGRAM_BOT_TOKEN=' + token,
      'TELEGRAM_WEBHOOK_SECRET=' + secret,
      'BOT_USERNAME=' + me.username,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
  console.log('Готово · @' + me.username + ' · настройки в .dev.vars')
  if (me.can_join_groups === false)
    console.warn('В @BotFather разреши боту добавление в группы через /setjoingroups.')
}
setup().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
