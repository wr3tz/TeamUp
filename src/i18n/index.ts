import { helpText } from './commands'
import { suggestedTimes } from '../calendar'
import { best, localDay, localTime, quickZones, roster, shares } from '../domain'
import type {
  Button,
  Keys,
  Meeting,
  Draft,
  Team,
  Member,
  Vote,
  Lang,
  Details,
  Choice,
  Job,
} from '../types'
import { strings } from './messages'
export const b = (text: string, callback_data: string): Button => ({ text, callback_data })
const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const clip = (s: string, n = 36) =>
  Array.from(s).length > n
    ? Array.from(s)
        .slice(0, n - 1)
        .join('') + '…'
    : s
const lines = (a: string[]) => a.filter(Boolean).join('\n')
const names = (a: Member[]) =>
  a.length
    ? a
        .slice(0, 5)
        .map((p) => safe(clip(p.display_name, 18)))
        .join(', ') + (a.length > 5 ? ' +' + (a.length - 5) : '')
    : '—'
export const welcome = '<b>Welcome to TeamUp!</b>\n\nWhich language would you like to use?'
export const languages = (arg = ''): Keys =>
  [
    ['Українська', 'uk'],
    ['Русский', 'ru'],
    ['English', 'en'],
  ].map(([name, lang]) => [b(name, 'lang:' + lang + ':' + arg)])
export function link(e: Meeting, username: string) {
  return (
    'https://t.me/' + username + '?start=' + (e.invite_code ? 'm_' + e.invite_code : 'p_' + e.event_id)
  )
}
function build(lang: Lang) {
  const l = strings(lang)
  const money = (k: number) =>
    (k / 100).toLocaleString({ uk: 'uk-UA', ru: 'ru-UA', en: 'en-GB' }[lang], {
      minimumFractionDigits: k % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    }) + ' ₴'
  const main: Keys = [
    [b(l.new, 'new')],
    [b(l.events, 'events'), b(l.prefsLabel, 'prefs')],
    [b(l.guide, 'help'), b(l.lang, 'language')],
  ]
  const back = [b('‹ ' + l.events, 'events')]
  const abort = (d: Draft) => [b(l.abort, 'abort:' + d.key)]
  const notify = (bot: string) => ({ text: l.enable, url: 'https://t.me/' + bot + '?start=notify' })
  const controls = (d: Draft, value: string) => 'cal:' + d.key + ':' + d.nonce + ':' + value
  const cal = (d: Draft, label: string, value: string) => b(label, controls(d, value))
  const dates = (d: Draft) =>
    d.slots?.map((slot, i) => i + 1 + '. ' + localTime(slot, d.zone!)).join('\n') ?? ''
  const details = (e: Details, zone: string, n: number, poll = false) => {
    const a = e.total_kop !== null && n ? shares(e.total_kop, n) : []
    const share = a.length
      ? ' · ' + money(a.at(-1)!) + (a[0] === a.at(-1) ? '' : ' – ' + money(a[0])) + ' ' + l.each
      : ''
    return lines([
      '<b>' + safe(e.title) + '</b>',
      poll ? l.poll + ' · ' + safe(zone) : '📅 ' + localTime(e.starts_at, zone) + ' · ' + safe(zone),
      e.place ? '📍 ' + safe(e.place) : '',
      e.total_kop !== null ? '💳 ' + money(e.total_kop) + ' ' + l.total + share : '',
      (poll ? l.pollEnd : l.endLabel) + ' · ' + localTime(e.answer_by, zone),
      e.conditions ? '\n' + safe(e.conditions) : '',
    ])
  }
  const stats = (e: Meeting, v: Vote[], owner: boolean) => {
    const r = roster(v, e.capacity),
      need = e.min_people - r.going.length
    const show = owner || !e.invite_code
    return lines([
      '<b>' +
        {
          open: l.open,
          closed: l.closed,
          done: l.finished,
          cancelled: l.cancelledEvent,
          draft: l.preview,
        }[e.status] +
        '</b> · ' +
        r.going.length +
        (e.capacity ? ' / ' + e.capacity : ''),
      e.status === 'open' ? (r.full ? l.full : need > 0 ? l.missing + ' ' + need : l.enough) : '',
      '✓ ' + l.going + ' · ' + (show ? names(r.going) : r.going.length),
      r.waiting.length ? '↗ ' + l.waiting + ' · ' + (show ? names(r.waiting) : r.waiting.length) : '',
      l.maybe + ' · ' + r.maybe.length + '     ' + l.pending + ' · ' + r.pending.length,
      owner && r.maybe.length ? l.maybe + ' · ' + names(r.maybe) : '',
      owner && r.pending.length ? l.pending + ' · ' + names(r.pending) : '',
      owner && r.no.length ? l.no + ' · ' + names(r.no) : '',
      owner && v.some((p) => !p.dm_enabled)
        ? l.muted + ' · ' + names(v.filter((p) => !p.dm_enabled))
        : '',
    ])
  }
  const voteKeys = (e: Meeting): Keys =>
    e.status === 'open' && !e.poll_open
      ? [
          [
            b(l.yesBtn, 'v:' + e.event_id + ':' + e.schedule_version + ':yes'),
            b(l.maybeBtn, 'v:' + e.event_id + ':' + e.schedule_version + ':maybe'),
            b(l.noBtn, 'v:' + e.event_id + ':' + e.schedule_version + ':no'),
          ],
        ]
      : []
  const receipt = (p: Vote, r: ReturnType<typeof roster>, e: Meeting) => {
    const index = r.waiting.findIndex((x) => x.user_id === p.user_id)
    const cost =
      e.total_kop !== null
        ? shares(e.total_kop, r.going.length)[r.going.findIndex((x) => x.user_id === p.user_id)]
        : undefined
    return index >= 0
      ? l.myWaiting + ' · № ' + (index + 1)
      : { yes: l.myYes, no: l.myNo, maybe: l.myMaybe, pending: l.myPending }[p.answer] +
          (cost !== undefined ? ' · ' + money(cost) : '')
  }
  const shareButton = (e: Meeting, bot: string) => ({
    text: '↗ ' + l.share,
    url:
      'https://t.me/share/url?url=' +
      encodeURIComponent(link(e, bot)) +
      '&text=' +
      encodeURIComponent(e.title),
  })
  return {
    ...l,
    help: helpText(lang),
    lang,
    back,
    main,
    receipt,
    shareButton,
    privacyKeys: [[b(l.eraseLabel, 'forget')], [b(l.menu, 'home')]],
    eraseKeys: (nonce: string) => [[b(l.keepData, 'keep:' + nonce)], [b(l.eraseYes, 'erase:' + nonce)]],
    renewKeys: (e: Meeting) => [
      [b(l.replaceLink, 'renew:' + e.event_id + ':' + e.invite_code)],
      [b(l.backText, 'view:' + e.event_id)],
    ],
    group: (title: string, n: number) =>
      '<b>' + safe(title) + '</b> · TeamUp\n\n' + l.friends + ' · ' + n,
    groupKeys: (bot: string): Keys => [
      [b(l.join, 'join')],
      [notify(bot)],
      [{ text: l.openApp, url: 'https://t.me/' + bot + '?start=home' }],
    ],
    prefs: (on: boolean) => '<b>' + l.prefsLabel + '</b> · ' + (on ? l.on : l.off) + '\n\n' + l.prefNote,
    prefsKeys: (on: boolean): Keys => [
      [b(on ? l.disable : l.enable, on ? 'off' : 'on')],
      [b(l.menu, 'home')],
    ],
    teamButton: (team: Team) => b('👥 ' + clip(team.title), 'team:' + team.chat_id),
    meetingButton: (e: Meeting) =>
      b(
        (e.poll_open ? '🗳 ' : localTime(e.starts_at, e.time_zone).slice(0, 5) + ' · ') + clip(e.title),
        'view:' + e.event_id,
      ),
    ask: (d: Draft) => {
      const c = d.calendar ?? {}
      const selected =
        [c.day, c.month, c.year].filter(Boolean).join('.') +
        (c.hour === undefined ? '' : ' · ' + String(c.hour).padStart(2, '0') + ':__')
      const q = d.step === 'date' || d.step === 'move' ? l.day : d.step === 'preview' ? '' : l[d.step]
      return lines([
        d.title ? '<b>' + safe(d.title) + '</b>' : '',
        d.purpose === 'end' ? (d.mode === 'poll' ? l.pollEnd : l.endLabel) : '',
        d.zone && !['when', 'zone', 'title'].includes(d.step)
          ? safe(d.zone) + (selected ? '  ·  ' + selected : '')
          : '',
        d.step === 'slots' ? dates(d) : '',
        '\n' + q,
      ])
    },
    stepKeys: (d: Draft, t: number): Keys => {
      const keys: Keys = []
      const k = (s: string, v: string) => cal(d, s, v)
      const numeric = (a: number[], render = (n: number) => String(n)) =>
        a.map((n) => k(render(n), String(n)))
      if (d.step === 'when') keys.push([k(l.fixed, 'fixed')], [k(l.poll, 'poll')])
      if (d.step === 'zone') {
        const labels = l.cities.split(',')
        const zones = [...new Set([d.zone!, ...quickZones])].map((z) =>
          k((z === d.zone ? '✓ ' : '') + (labels[quickZones.indexOf(z)] ?? z), z),
        )
        while (zones.length) keys.push(zones.splice(0, 2))
      }
      if (d.step === 'day') {
        keys.push([k(l.today, 'today'), k(l.tomorrow, 'tomorrow')])
        if (d.slots?.length && d.purpose !== 'end') keys.push([k(l.sameDay, 'same')])
      }
      if (d.step === 'month') {
        const months = numeric(
          Array.from({ length: 12 }, (_, i) => i + 1),
          (n) => n + ' ' + l.months.split(',')[n - 1],
        )
        while (months.length) keys.push(months.splice(0, 3))
      }
      if (d.step === 'year') {
        const y = localDay(t, d.zone!).year
        keys.push(numeric([y, y + 1, y + 2]))
      }
      if (d.step === 'hour') {
        const times = suggestedTimes(d, t).map((n) => k(n + ':00', n + ':00'))
        while (times.length) keys.push(times.splice(0, 3))
      }
      if (d.step === 'minute') {
        const times = suggestedTimes(d, t)
        if (times.length) keys.push(numeric(times, (n) => ':' + String(n).padStart(2, '0')))
      }
      if (d.step === 'slots') {
        if ((d.slots?.length ?? 0) < 8) keys.push([k(l.another, 'another')])
        if ((d.slots?.length ?? 0) >= 2) keys.push([k(l.next, 'next')])
        keys.push([k(l.remove, 'remove')])
      }
      if (['place', 'conditions', 'limit', 'cost'].includes(d.step))
        keys.push([b(l.skip, 'skip:' + d.key + ':' + d.step)])
      if (d.purpose === 'end') keys.push([k(l.auto, 'auto')])
      if (!['title', 'slots'].includes(d.step) && !(d.step === 'zone' && d.moveId && !d.starts_at))
        keys.push([k('‹ ' + l.backText, 'back')])
      keys.push(abort(d))
      return keys
    },
    preview: (d: Draft, team: Team, count: number) =>
      lines([
        '<b>' + l.preview + '</b> · ' + (d.chat_id > 0 ? l.link : safe(team.title)) + '\n',
        details(d as Details, d.zone ?? team.time_zone, 0, !!d.slots?.length),
        dates(d),
        d.slots?.length ? l.rule : '',
        l.minimum + ' ' + d.min_people + (d.capacity ? ' · ' + l.max + ' ' + d.capacity : ''),
        d.chat_id > 0 ? l.linkNote : l.invitees + ' · ' + count,
        d.moveId ? l.confirmMove : l.tip,
      ]),
    previewKeys: (d: Draft): Keys => {
      const edit = (title: string, field: string) => b(title, 'edit:' + d.key + ':' + field)
      const rows: Keys = [
        [b(d.moveId ? l.yes : d.chat_id > 0 ? l.getLink : l.publish, 'publish:' + d.key)],
      ]
      if (!d.moveId) {
        rows.push(
          [edit(l.atLabel, 'place'), edit(l.conditionsLabel, 'conditions')],
          [edit(l.limitLabel, 'limit'), edit(l.costLabel, 'cost')],
          [edit(l.dateLabel, 'when'), edit(d.slots?.length ? l.pollEnd : l.endLabel, 'deadline')],
        )
        if (d.chat_id < 0) rows.push([b(l.choose, 'guests:' + d.key + ':0')])
      } else rows.push([edit(l.dateLabel, 'when')])
      rows.push(abort(d))
      return rows
    },
    guestKeys: (d: Draft, members: Member[], page: number): Keys => {
      const rows = members
        .slice(page * 8, page * 8 + 8)
        .map((p) => [
          b(
            (d.excluded.includes(p.user_id) ? '○ ' : '✓ ') + clip(p.display_name),
            'pick:' + d.key + ':' + page + ':' + p.user_id,
          ),
        ])
      const nav = []
      if (page > 0) nav.push(b('‹', 'guests:' + d.key + ':' + (page - 1)))
      if (members.length > (page + 1) * 8) nav.push(b('›', 'guests:' + d.key + ':' + (page + 1)))
      if (nav.length) rows.push(nav)
      return [...rows, [b(l.done, 'preview:' + d.key)]]
    },

    confirm: (move: boolean) => (move ? l.confirmMove : l.confirmCancel),
    card: (
      e: Meeting,
      v: Vote[],
      owner = false,
      choices: Choice[] = [],
      user?: number,
      bot?: string,
    ) => {
      const isPoll = !!e.poll_open
      const list = roster(v, e.capacity)
      const top = best(choices, 0)
      const me = v.find((p) => p.user_id === user)
      let body = details(e, e.time_zone, list.going.length, isPoll)
      if (isPoll) {
        body +=
          '\n\n' +
          (e.status === 'cancelled'
            ? l.cancelledEvent
            : e.status !== 'open'
              ? l.noWinnerEnd
              : lines([
                  ...choices.map(
                    (c, i) => i + 1 + '. ' + localTime(c.slot, e.time_zone) + '  ·  ' + c.votes,
                  ),
                  l.voted + ' · ' + v.filter((p) => p.voted).length,
                  top ? '\n<b>' + l.leader + ' · ' + localTime(top.slot, e.time_zone) + '</b>' : '',
                  l.rule,
                  me ? l.pollTip : '',
                ]))
      } else {
        body += '\n\n' + stats(e, v, owner)
        if (me && e.status === 'open') body += '\n\n<b>' + receipt(me, list, e) + '</b>'
      }
      if (owner && bot && e.invite_code && e.status === 'open')
        body += '\n\n' + l.linkNote + '\n' + link(e, bot)
      return body
    },
    cardKeys: (e: Meeting, bot: string): Keys =>
      e.status !== 'open'
        ? []
        : e.poll_open
          ? [[{ text: l.vote, url: link(e, bot) }], [notify(bot)]]
          : [...voteKeys(e), [notify(bot)]],
    privateKeys: (
      e: Meeting,
      owner: boolean,
      guest: boolean,
      choices: Choice[],
      bot: string,
      voted = false,
      muted = false,
    ): Keys => {
      const rows = guest ? voteKeys(e) : []
      const suffix = ':' + e.event_id + ':' + e.schedule_version
      if (guest && e.poll_open && e.status === 'open') {
        for (const c of choices)
          rows.push([
            b(
              (c.mine ? '✓ ' : '○ ') + localTime(c.slot, e.time_zone) + ' · ' + c.votes,
              (c.mine ? 'drop:' : 'take:') + e.event_id + ':' + c.slot,
            ),
          ])
        rows.push([
          b((voted && !choices.some((c) => c.mine) ? '✓ ' : '') + l.none, 'drop:' + e.event_id + ':0'),
        ])
      }
      if (owner && e.invite_code && e.status === 'open') {
        rows.push([shareButton(e, bot)], [b(l.replaceLink, 'rotate' + suffix)])
      }
      if (owner && ['open', 'closed'].includes(e.status)) {
        if (e.message_id === null) rows.push([b(l.retryPublish, 'retry' + suffix)])
        if (e.poll_open) {
          if (e.status === 'open') rows.push([b(l.chooseNow, 'decide' + suffix)])
        } else {
          rows.push([b(l.move, 'move' + suffix), b(l.copy, 'copy' + suffix)])
          if (e.status === 'open') rows.push([b(l.close, 'close' + suffix)])
        }
        rows.push([b(l.cancel, 'cancel' + suffix)])
      }
      if (muted && e.status === 'open') rows.push([b(e.poll_open ? l.summaryButton : l.enable, 'on')])
      return [...rows, [b('↻ ' + l.refresh, 'refresh:' + e.event_id), ...back]]
    },
    notice: (kind: Job['kind'], e: Meeting, v: Vote[], fallback?: Member, winner = false) => {
      const msg = {
        ask: e.poll_open ? l.pollReminder : l.ask,
        summary: l.summary,
        before_start: l.before_start,
        promoted: l.promoted,
        cancelled: l.cancelledEvent,
        rescheduled: winner ? l.winner : l.rescheduled,
        publish: '',
        refresh: '',
      }
      return lines([
        '<b>' + (fallback ? l.replacement : msg[kind]) + '</b>\n',
        fallback ? safe(fallback.display_name) : '',
        safe(e.title),
        (e.poll_open ? l.pollEnd + ' · ' : '') +
          localTime(e.poll_open ? e.answer_by : e.starts_at, e.time_zone) +
          ' · ' +
          safe(e.time_zone),
        e.place ? '📍 ' + safe(e.place) : '',
        kind === 'summary' ? '\n' + stats(e, v, true) : '',
      ])
    },
    openKeys: (e: Meeting): Keys => [[b(l.view, 'view:' + e.event_id)]],
  }
}
export type Texts = ReturnType<typeof build>
const languagesMap = { ru: build('ru'), uk: build('uk'), en: build('en') }
export const language = (s?: string | null) =>
  s === 'uk' || s === 'en' ? languagesMap[s] : languagesMap.ru
