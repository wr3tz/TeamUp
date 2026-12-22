import welcomeBytes from '../assets/welcome.jpg'
import { TeamUp } from './bot'
import { telegram, ApiError } from './telegram'
import type { Env, Update } from './types'

const welcomePhoto = new Blob([welcomeBytes], { type: 'image/jpeg' })
const now = () => Math.floor(Date.now() / 1000)
const ready = (env: Env) => !!(env.TELEGRAM_BOT_TOKEN && env.BOT_USERNAME && env.TELEGRAM_WEBHOOK_SECRET)
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (pathname === '/health' && req.method === 'GET') {
      try {
        await env.DB.prepare(
          'SELECT e.poll_open, u.locale, p.votes, a.actor_id FROM events e, users u, poll_scores p, update_limits a, erase_requests d, event_sequence s WHERE 0',
        ).first()
        return Response.json({ service: 'TeamUp', database: 'ok', configured: ready(env) })
      } catch {
        return new Response('D1 migration required', { status: 503 })
      }
    }
    if (!['/telegram', '/ready'].includes(pathname) || req.method !== 'POST')
      return new Response('Not found', { status: 404 })
    if (!ready(env)) return new Response('Configuration required', { status: 503 })
    if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET)
      return new Response('Forbidden', { status: 403 })
    if (pathname === '/ready') {
      try {
        const api = telegram(env)
        const [me, webhook, seq] = await Promise.all([
          api<{ username: string }>('getMe', {}),
          api<{ url: string; pending_update_count: number }>('getWebhookInfo', {}),
          env.DB.prepare('SELECT last_id FROM event_sequence WHERE singleton=1').first(),
        ])
        const sameBot = me.username === env.BOT_USERNAME
        if (!seq) throw new Error('D1 not ready')
        const connected = webhook.url === new URL('/telegram', req.url).href
        return Response.json(
          { sameBot, connected, pending: webhook.pending_update_count },
          { status: sameBot && connected ? 200 : 503 },
        )
      } catch (e) {
        return Response.json(
          { ready: false, error: e instanceof ApiError ? e.code : 'runtime' },
          { status: 503 },
        )
      }
    }
    if (Number(req.headers.get('content-length')) > 1024 * 1024)
      return new Response('Update too large', { status: 413 })
    const update = await req.json<Update>().catch(() => null)
    if (!update || !Number.isSafeInteger(update.update_id))
      return new Response('Invalid update', { status: 400 })
    await new TeamUp(env, undefined, welcomePhoto).handle(update, now())
    return new Response('ok')
  },
  async scheduled(_event: ScheduledController, env: Env) {
    const app = new TeamUp(env)
    const t = now()
    await app.store.maintenance(t)
    if (ready(env)) await app.jobs.drain(t)
  },
} satisfies ExportedHandler<Env>
