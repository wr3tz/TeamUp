import type { Lang } from '../types'

export const botName = 'TeamUp'
export const profile = {
  uk: {
    short_description:
      'Збери друзів у Telegram. Запропонуй час, поділися посиланням і дізнайся, хто прийде.',
    description: `🍕 Піца у п’ятницю чи прогулянка в суботу?

Запропонуй кілька варіантів і надішли друзям посилання. Кожен позначить зручний час, а TeamUp вибере той, що підходить найбільшій кількості людей.

Якщо дату вже обрали, одразу збирай підтвердження. Можна додати місце, обмежити кількість місць і розділити витрати в гривнях.

Почни з /new. Окрема група не потрібна.`,
  },
  ru: {
    short_description: 'Собери друзей в Telegram. Предложи время, поделись ссылкой и узнай, кто придёт.',
    description: `🍕 Пицца в пятницу или прогулка в субботу?

Предложи несколько вариантов и отправь друзьям ссылку. Каждый отметит удобное время, а TeamUp выберет время с наибольшим числом голосов.

Если дата уже известна, сразу собирай подтверждения. Можно добавить место, ограничить число участников и разделить расходы в гривнах.

Начни с /new. Отдельная группа не нужна.`,
  },
  en: {
    short_description:
      'Make plans with friends in Telegram. Suggest times, share a link and see who’s coming.',
    description: `🍕 Pizza on Friday or a walk on Saturday?

Suggest a few times and share a link. Friends tap every option that works for them. TeamUp picks the time that works for the most people.

Already have a date? Go straight to RSVPs. Add a location, set a guest limit or split the cost in Ukrainian hryvnias.

Start with /new. No group chat needed.`,
  },
} satisfies Record<Lang, { short_description: string; description: string }>
