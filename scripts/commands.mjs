import { menu } from '../src/i18n/commands.ts'
import { api, config } from './config.mjs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export async function syncCommands(call, checkOnly = false) {
  let changed = 0
  let checked = 0
  for (const type of ['default', 'all_private_chats', 'all_group_chats']) {
    for (const language_code of ['', 'ru', 'uk', 'en']) {
      const scope = { type }
      const params = { scope, language_code }
      const commands = menu(language_code || 'ru', type === 'all_group_chats')
      const matches = async () => {
        const actual = await call('getMyCommands', params)
        return (
          actual.length === commands.length &&
          commands.every(
            ({ command, description }, i) =>
              actual[i].command === command && actual[i].description === description,
          )
        )
      }
      if (!(await matches())) {
        if (!checkOnly) {
          await call('setMyCommands', { ...params, commands })
          changed++
        }
        if (checkOnly || !(await matches()))
          throw new Error('Проверь меню Telegram · ' + type + ' · ' + (language_code || 'default'))
      }
      checked++
    }
  }
  const active = async () => (await call('getChatMenuButton')).type === 'commands'
  if (!(await active())) {
    if (!checkOnly) await call('setChatMenuButton', { menu_button: { type: 'commands' } })
    if (checkOnly || !(await active())) throw new Error('Telegram не подтвердил кнопку меню.')
  }
  return { checked, changed, privateCommands: menu('ru').length, groupCommands: menu('ru', true).length }
}
async function main() {
  const vars = config()
  const call = (name, data) => api(vars.TELEGRAM_BOT_TOKEN, name, data)
  const me = await call('getMe')
  if (!me.is_bot || me.username !== vars.BOT_USERNAME) throw new Error('Проверь имя бота в настройках.')
  const result = await syncCommands(call, process.argv.includes('--check'))
  console.log('@' + me.username + ' · Telegram', result)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
