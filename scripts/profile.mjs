import { readFileSync } from 'node:fs'
import { api, config } from './config.mjs'
import { botName, profile } from '../src/i18n/profile.ts'

async function main() {
  const { TELEGRAM_BOT_TOKEN: token, BOT_USERNAME } = config()
  const call = (name, params = {}) => api(token, name, params)
  const me = await call('getMe')
  if (!me.is_bot || me.username !== BOT_USERNAME) throw new Error('Проверь имя бота в настройках.')
  const apply = process.argv.includes('--apply')
  const upload = process.argv.includes('--avatar')
  const avatar = () => call('getUserProfilePhotos', { user_id: me.id, limit: 1 })
  const previous = await avatar()
  let changed = 0,
    checked = 0
  const sync = async (field, key, value, language_code) => {
    const params = { language_code }
    const read = async () => (await call('getMy' + field, params))[key]
    if ((await read()) !== value) {
      if (!apply) throw new Error('Профиль отличается · ' + field + ' · ' + (language_code || 'default'))
      await call('setMy' + field, { ...params, [key]: value })
      changed++
      if ((await read()) !== value) throw new Error('Изменение профиля не подтверждено · ' + field)
    }
    checked++
  }
  await sync('Name', 'name', botName, '')
  for (const code of ['', 'uk', 'ru', 'en']) {
    const copy = profile[code || 'ru']
    await sync('Description', 'description', copy.description, code)
    await sync('ShortDescription', 'short_description', copy.short_description, code)
  }
  if (apply && upload) {
    const form = new FormData()
    form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }))
    form.append(
      'avatar',
      new Blob([readFileSync('assets/avatar.jpg')], { type: 'image/jpeg' }),
      'avatar.jpg',
    )
    await call('setMyProfilePhoto', form)
  }
  const current = await avatar()
  const pic = current.photos[0]?.at(-1)
  if (!pic || (apply && upload && pic.file_unique_id === previous.photos[0]?.at(-1)?.file_unique_id))
    throw new Error('Проверь аватарку в Telegram.')
  console.log({ bot: me.username, checked, changed, photoSize: [pic.width, pic.height] })
}
main().catch((err) => {
  console.error(err.message)
  process.exitCode = 1
})
