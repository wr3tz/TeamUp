import { profile, botName } from '../src/i18n/profile'
import { describe, expect, it, vi } from 'vitest'
import { menu, helpText } from '../src/i18n/commands'
import { syncCommands } from '../scripts/commands.mjs'
import { Bot, telegram } from '../src/telegram'

describe('Меню Telegram', () => {
  it.each(['uk', 'ru', 'en'] as const)('сверяет подсказки и /help для %s', (lang) => {
    const privateCommands = menu(lang)
    const groupCommands = menu(lang, true)
    expect(groupCommands.map((x) => x.command)).toEqual(['team', 'help'])
    expect(privateCommands.map((x) => x.command)).toEqual([
      'new',
      'events',
      'start',
      'language',
      'notify',
      'mute',
      'cancel',
      'help',
      'privacy',
    ])
    const help = helpText(lang)
    for (const { command, description } of [...groupCommands, ...privateCommands]) {
      expect(command).toMatch(/^[a-z0-9_]{1,32}$/)
      expect(description.length).toBeGreaterThan(0)
      expect(description.length).toBeLessThanOrEqual(256)
      expect(help).toContain('/' + command + ' · ' + description)
    }
    expect(help.length).toBeLessThan(4096)
  })
  it('устанавливает меню, сверяет результат и не перезаписывает его повторно', async () => {
    const entries = new Map<string, unknown>()
    let button = { type: 'default' }
    let writes = 0
    const call = async (method: string, data: Record<string, any> = {}) => {
      const id = data.scope?.type + ':' + data.language_code
      if (method === 'getMyCommands') return entries.get(id) ?? []
      if (method === 'getChatMenuButton') return button
      writes++
      if (method === 'setChatMenuButton') button = data.menu_button
      else if (method === 'setMyCommands') entries.set(id, data.commands)
      else throw Error('Unexpected method')
      return true
    }
    await expect(syncCommands(call, true)).rejects.toThrow()
    expect(writes).toBe(0)
    expect(await syncCommands(call)).toMatchObject({ checked: 12, changed: 12 })
    expect(entries.get('default:')).toEqual(menu('ru'))
    expect(entries.get('all_group_chats:uk')).toEqual(menu('uk', true))
    expect(entries.get('all_private_chats:en')).toEqual(menu('en'))
    expect(button.type).toBe('commands')
    expect((await syncCommands(call)).changed).toBe(0)
    await syncCommands(call, true)
    expect(writes).toBe(13)
  })
  it('меняет меню пользователя одним запросом Telegram', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ ok: true, result: true }))
    vi.stubGlobal('fetch', send)
    try {
      const bot = new Bot(
        telegram({ TELEGRAM_BOT_TOKEN: 'test-only', DB: {} as D1Database }),
        'example_bot',
      )
      await bot.setLanguageMenu(11, 'ru')
      expect(send).toHaveBeenCalledTimes(1)
      const [uri, options] = send.mock.calls[0]
      expect(uri.endsWith('/setMyCommands')).toBe(true)
      expect(options.redirect).toBe('manual')
      expect(JSON.parse(options.body)).toEqual({
        scope: { type: 'chat', chat_id: 11 },
        commands: menu('ru'),
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

it.each(['ru', 'uk', 'en'] as const)('проверяет текст в профиле Telegram для %s', (lang) => {
  const { description, short_description } = profile[lang]
  expect(botName).toBe('TeamUp')
  expect(short_description.length).toBeGreaterThan(0)
  expect(short_description.length).toBeLessThanOrEqual(120)
  expect(description).toContain('/new')
  expect(description.length).toBeLessThanOrEqual(512)
})
