import { api, config } from './config.mjs'
import { readFileSync } from 'node:fs'
export async function ready(base, secret) {
  const res = await fetch(base + '/ready', {
    method: 'POST',
    redirect: 'error',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
    signal: AbortSignal.timeout(18000),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.sameBot || !body?.connected)
    throw new Error(
      'Проверка Worker → Telegram не прошла · HTTP ' + res.status + ' · ' + (body?.error ?? 'endpoint'),
    )
  return { outboundTelegram: true, webhook: true, pending: body.pending }
}
async function main() {
  const vars = config()
  const cfg = JSON.parse(readFileSync('wrangler.local.json', 'utf8'))
  const info = await api(vars.TELEGRAM_BOT_TOKEN, 'getWebhookInfo')
  const url = new URL(info.url)
  if (
    url.protocol !== 'https:' ||
    url.pathname !== '/telegram' ||
    !url.hostname.startsWith(cfg.name + '.') ||
    !url.hostname.endsWith('.workers.dev')
  )
    throw new Error('Адрес не соответствует настройкам')
  console.log(await ready(url.origin, vars.TELEGRAM_WEBHOOK_SECRET))
}
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/scripts/ready.mjs'))
  main().catch(() => {
    console.error('Проверка Worker → Telegram не прошла.')
    process.exitCode = 1
  })
