import { menu } from './i18n/commands'
import type { Keys, Env, Message, Person, Lang } from './types'
export type Call = <T>(method: string, data: Record<string, unknown>) => Promise<T>
export class ApiError extends Error {
  constructor(
    readonly code: number,
    readonly retryAfter?: number,
    readonly unchanged = false,
  ) {
    super('Telegram ' + code)
  }
}
export function telegram(env: Env, transport: typeof fetch = fetch): Call {
  return async <T>(method: string, data: Record<string, unknown>) => {
    let res: Response
    const multipart = data.photo instanceof Blob ? new FormData() : undefined
    if (multipart) {
      for (const [name, value] of Object.entries(data)) {
        if (value instanceof Blob) multipart.append(name, value, 'teamup.jpg')
        else multipart.append(name, typeof value === 'object' ? JSON.stringify(value) : String(value))
      }
    }
    try {
      res = await transport('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
        method: 'POST',
        // The request URL contains the token. Reject redirects in the Worker.
        redirect: 'manual',
        headers: multipart ? undefined : { 'Content-Type': 'application/json' },
        body: multipart ?? JSON.stringify(data),
        signal: AbortSignal.timeout(8000),
      })
    } catch {
      throw new ApiError(0)
    }
    if (res.status >= 300 && res.status < 400) throw new ApiError(res.status)
    const body = await res
      .json<{
        ok: boolean
        result: T
        error_code?: number
        description?: string
        parameters?: { retry_after?: number }
      }>()
      .catch(() => null)
    if (!body?.ok)
      throw new ApiError(
        body?.error_code ?? res.status,
        body?.parameters?.retry_after,
        body?.description?.includes('message is not modified'),
      )
    return body.result
  }
}
export class Bot {
  constructor(
    readonly call: Call,
    readonly username: string,
  ) {}
  send(chat_id: number, text: string, keys: Keys = [], message_id?: number | null) {
    return this.call<Message>(message_id ? 'editMessageText' : 'sendMessage', {
      chat_id,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(message_id ? { message_id } : {}),
      reply_markup: { inline_keyboard: keys },
    })
  }
  async welcome(chat_id: number, caption: string, keys: Keys, photo?: Blob) {
    if (!photo) return this.send(chat_id, caption, keys)
    try {
      return await this.call<Message>('sendPhoto', {
        chat_id,
        photo,
        caption,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: keys },
      })
    } catch (err) {
      if (err instanceof ApiError && [401, 403, 429].includes(err.code)) throw err
      return this.send(chat_id, caption, keys)
    }
  }
  async ack(id: string, text?: string) {
    try {
      await this.call('answerCallbackQuery', { callback_query_id: id, text })
    } catch {
      // Telegram may have expired the callback before delivery.
    }
  }
  async setLanguageMenu(chat_id: number, lang: Lang) {
    try {
      await this.call('setMyCommands', { scope: { type: 'chat', chat_id }, commands: menu(lang) })
    } catch (err) {
      console.warn('chat menu', err instanceof ApiError ? err.code : 'runtime')
    }
  }
  async admin(chat_id: number, user: number) {
    const admins = await this.call<{ user: Person }[]>('getChatAdministrators', { chat_id })
    return admins.some((a) => a.user.id === user)
  }
}
