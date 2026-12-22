import type { Lang } from '../types'

const captions = {
  new: [
    'Создать встречу или голосование',
    'Створити зустріч або голосування',
    'Create a meeting or a poll',
  ],
  events: [
    'Мои встречи, ответы и итоги',
    'Мої зустрічі, відповіді й підсумки',
    'My meetings, RSVPs and results',
  ],
  start: ['Главное меню и черновик', 'Головне меню й чернетка', 'Main menu and draft'],
  language: ['Сменить язык', 'Змінити мову', 'Change language'],
  notify: [
    'Включить напоминания и итоги',
    'Увімкнути нагадування й підсумки',
    'Enable reminders and results',
  ],
  mute: ['Отключить личные уведомления', 'Вимкнути особисті сповіщення', 'Mute direct notifications'],
  cancel: ['Удалить текущий черновик', 'Видалити поточну чернетку', 'Discard the current draft'],
  help: ['Все команды и подсказки', 'Усі команди й підказки', 'All commands and tips'],
  privacy: [
    'Мои данные и удаление профиля',
    'Мої дані й видалення профілю',
    'My data and account deletion',
  ],
  team: [
    'Подключить группу или показать кнопку вступления',
    'Підключити групу або показати кнопку вступу',
    'Connect a group or show the join button',
  ],
} satisfies Record<string, [string, string, string]>

type Command = keyof typeof captions
const personal: Command[] = [
  'new',
  'events',
  'start',
  'language',
  'notify',
  'mute',
  'cancel',
  'help',
  'privacy',
]
const group: Command[] = ['team', 'help']
const order = { ru: 0, uk: 1, en: 2 }
export function menu(lang: Lang, inGroup = false) {
  return (inGroup ? group : personal).map((command) => ({
    command,
    description: captions[command][order[lang]],
  }))
}
export function helpText(lang: Lang) {
  const i = order[lang]
  const [dm, chat, tip, guide] = [
    [
      'В личке',
      'В группе',
      'Для встречи без группы нажми /new → «По ссылке». Если дата под вопросом, выбери «Голосование за время».',
      'Первым подключает группу администратор. Друзья нажимают «Я в компании». Для отмены опубликованной встречи открой /events.',
    ],
    [
      'Приватний чат',
      'У групі',
      'Для зустрічі без групи натисни /new → «За посиланням». Якщо дата невідома, вибери «Голосування за час».',
      'Першим підключає групу адміністратор. Друзі натискають «Я в компанії». Для скасування опублікованої зустрічі відкрий /events.',
    ],
    [
      'Private chat',
      'In a group',
      'To meet without a group, use /new → “By link”. For multiple dates, choose “Vote on a time”.',
      'An admin connects the group first. Friends tap “Join the group”. To cancel a published meeting, open /events.',
    ],
  ][i]
  const list = menu(lang)
    .map((c) => '/' + c.command + ' · ' + c.description)
    .join('\n')
  return [
    '<b>TeamUp · ' + dm + '</b>',
    list,
    '',
    '<b>' + chat + '</b>',
    '/team · ' + captions.team[i],
    '',
    tip,
    '',
    guide,
  ].join('\n')
}
