import { readFileSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'

export function tokenFromInput(value) {
  if (typeof value !== 'string') return null
  let s = value.replace(/[\u200B-\u200F\u2060\uFEFF]/gu, '').trim()
  s = s.replace(/^TELEGRAM_BOT_TOKEN\s*=\s*/i, '')
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim()
  }
  s = s.replace(/^bot(?=\d+:)/i, '')
  return /^\d+:[a-zA-Z0-9_-]{20,}$/.test(s) ? s : null
}

export function config() {
  if (!existsSync('.dev.vars')) throw new Error('Сначала запусти npm run setup')
  const vars = parseEnv(readFileSync('.dev.vars', 'utf8'))
  const { TELEGRAM_WEBHOOK_SECRET, BOT_USERNAME } = vars
  const TELEGRAM_BOT_TOKEN = tokenFromInput(vars.TELEGRAM_BOT_TOKEN)
  if (
    !TELEGRAM_BOT_TOKEN ||
    !/^\w{5,32}$/.test(BOT_USERNAME ?? '') ||
    !/^[-\w]{32,256}$/.test(TELEGRAM_WEBHOOK_SECRET ?? '')
  ) {
    throw new Error('Проверь .dev.vars или запусти npm run setup заново.')
  }
  return { TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, BOT_USERNAME }
}

export async function api(token, method, data = {}) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    redirect: 'error',
    ...(data instanceof FormData
      ? { body: data }
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }),
    signal: AbortSignal.timeout(35000),
  }).catch(() => null)
  if (!response) throw new Error('Telegram не отвечает. Проверь интернет и повтори попытку.')
  const result = await response.json().catch(() => null)
  if (method === 'getMe' && [401, 404].includes(response.status))
    throw new Error(
      'Telegram отклонил токен. Проверь актуальный токен в @BotFather и повтори npm run setup.',
    )
  if (!result?.ok) throw new Error('Telegram · ' + method + ' · код ' + response.status)
  return result.result
}
