import { telegram, Bot, ApiError } from '../src/telegram'
import type { Env } from '../src/types'

export default {
  async test() {
    const env = { TELEGRAM_BOT_TOKEN: 'test-only' } as Env
    let sent = false
    const bot = new Bot(
      telegram(env, async (url, init) => {
        const req = new Request(url, init)
        const body = await req.json<{ text: string }>()
        if (req.redirect !== 'manual' || body.text !== 'test' || !req.url.endsWith('/sendMessage'))
          throw new Error('Unsafe transport')
        sent = true
        return Response.json({ ok: true, result: { message_id: 1 } })
      }),
      'example_bot',
    )
    await bot.send(123, 'test')
    if (!sent) throw new Error('Message did not reach transport')
    const greeting = new Bot(
      telegram(env, async (url, init) => {
        const request = new Request(url, init)
        const data = await request.formData()
        const photo = data.get('photo')
        if (
          !request.url.endsWith('/sendPhoto') ||
          request.redirect !== 'manual' ||
          typeof photo === 'string' ||
          !photo ||
          photo.type !== 'image/jpeg' ||
          data.get('chat_id') !== '123' ||
          data.get('caption') !== 'hello' ||
          JSON.parse(String(data.get('reply_markup'))).inline_keyboard[0][0].callback_data !==
            'lang:uk:home'
        )
          throw new Error('Invalid upload')
        return Response.json({ ok: true, result: { message_id: 2 } })
      }),
      'example_bot',
    )
    const delivered = await greeting.welcome(
      123,
      'hello',
      [[{ text: 'Українська', callback_data: 'lang:uk:home' }]],
      new Blob(['test'], { type: 'image/jpeg' }),
    )
    if (delivered.message_id !== 2) throw new Error('The image could not be sent')
    const api = telegram(
      env,
      async () => new Response(null, { status: 302, headers: { Location: 'https://example.invalid' } }),
    )
    try {
      await api('getMe', {})
      throw new Error('Accepted a redirect')
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 302)) throw e
    }
  },
}
