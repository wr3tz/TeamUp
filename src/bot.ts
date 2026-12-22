import { autoDeadline, limits, price, roster } from './domain'
import { inputDate } from './calendar'
import { b, language, welcome, languages, type Texts } from './i18n'
import { Outbox } from './jobs'
import { Store } from './store'
import { Bot, telegram, ApiError } from './telegram'
import type { Callback, Draft, Env, Keys, Meeting, Message, Person, Team, Update } from './types'

const key = () => crypto.randomUUID().slice(0, 12)

export class TeamUp {
  readonly store: Store
  readonly jobs: Outbox
  readonly ui
  constructor(
    readonly env: Env,
    readonly bot = new Bot(telegram(env), env.BOT_USERNAME ?? ''),
    readonly welcomePhoto?: Blob,
  ) {
    this.store = new Store(env.DB)
    this.ui = language(env.LOCALE)
    this.jobs = new Outbox(this.store, bot)
  }
  async handle(update: Update, t: number) {
    const msg = update.callback_query?.message ?? update.message
    const who = update.callback_query?.from ?? msg?.from
    if (!msg?.chat || !Number.isSafeInteger(msg.chat.id) || !Number.isSafeInteger(msg.message_id)) return
    const dm = msg.chat.type === 'private'
    if (!dm && (!['group', 'supergroup'].includes(msg.chat.type) || msg.chat.id >= 0)) return
    const left = update.message?.left_chat_member
    if (!dm && left && !left.is_bot && Number.isSafeInteger(left.id) && left.id > 0) {
      if (await this.store.accept(update.update_id, null, t))
        await this.store.leave(msg.chat.id, left.id, t)
      return
    }
    if (
      !who ||
      who.is_bot ||
      !Number.isSafeInteger(who.id) ||
      who.id <= 0 ||
      typeof who.first_name !== 'string'
    )
      return
    if (dm && msg.chat.id !== who.id) return
    const cb = update.callback_query
    let cmd = '',
      arg = ''
    if (cb) {
      if (!cb.id || typeof cb.data !== 'string' || !cb.data || cb.data.length > 64) return
    } else {
      if (typeof msg.text !== 'string' || !msg.text.trim()) return
      const [word, payload] = msg.text.trim().split(/\s+/, 2)
      const [command, at] = word.split('@')
      cmd = command
      arg = payload ?? ''
      if (cmd.startsWith('/') && at && at.toLowerCase() !== this.bot.username.toLowerCase()) return
      if (!dm && !['/team', '/help', '/start', '/new', '/events'].includes(cmd)) return
    }
    if (!(await this.store.accept(update.update_id, who.id, t))) return
    let ui = this.ui
    try {
      if (dm && (cb?.data?.startsWith('erase:') || cb?.data?.startsWith('keep:'))) {
        const [action, nonce] = cb.data.split(':')
        const profile = await this.store.profile(who.id)
        if (!profile) return this.bot.ack(cb.id, ui.expired)
        ui = language(profile.locale ?? this.env.LOCALE)
        await this.bot.ack(cb.id)
        if (action === 'keep') {
          const r = await this.store
            .sql('DELETE FROM erase_requests WHERE user_id=? AND nonce=?', who.id, nonce)
            .run()
          await this.bot.send(who.id, r.meta.changes ? ui.kept : ui.expired, ui.main, msg.message_id)
          return
        }
        const deleted = await this.store.erase(who.id, nonce, t)
        if (deleted)
          await this.bot
            .call('deleteMyCommands', { scope: { type: 'chat', chat_id: who.id } })
            .catch(() => undefined)
        await this.bot.send(who.id, deleted ? ui.erased : ui.expired, [], msg.message_id)
        return
      }
      await this.store.user(who, msg.chat.type === 'private')
      const profile = await this.store.profile(who.id)
      ui = language(profile.locale ?? this.env.LOCALE)
      const dialog = new Dialog(this, msg, who, t, ui, profile.preferred_zone)
      if (
        msg.chat.type === 'private' &&
        !profile.locale &&
        !update.callback_query?.data?.startsWith('lang:')
      ) {
        if (update.callback_query) await this.bot.ack(update.callback_query.id)
        const action = cmd === '/start' ? arg : cmd.startsWith('/') ? cmd.slice(1) : 'home'
        return await dialog.pickLanguage(action, cmd === '/start')
      }
      if (update.callback_query) await dialog.callback(update.callback_query)
      else await dialog.input(msg.text!.trim())
    } catch (err) {
      if (err instanceof ApiError && err.unchanged) return
      console.warn('update failed', err instanceof ApiError ? err.code : 'runtime')
      if (update.callback_query) await this.bot.ack(update.callback_query.id, ui.retry)
      else await this.bot.send(msg.chat.id, ui.retry).catch(() => undefined)
    }
  }
}
class Dialog {
  get bot() {
    return this.app.bot
  }

  get s() {
    return this.app.store
  }
  get user() {
    return this.person.id
  }
  get chat() {
    return this.msg.chat.id
  }
  get dm() {
    return this.msg.chat.type === 'private'
  }
  constructor(
    readonly app: TeamUp,
    readonly msg: Message,
    readonly person: Person,
    readonly t: number,
    public ui: Texts,
    readonly preferred: string | null,
  ) {}
  pickLanguage(arg = '', illustrate = false) {
    const next = /^(m_[0-9a-f]{32}|p_\d{1,16}|notify|mute|events|new|help|privacy|team)$/.test(arg)
      ? arg
      : 'home'
    return this.bot.welcome(
      this.chat,
      welcome,
      languages(next),
      illustrate ? this.app.welcomePhoto : undefined,
    )
  }
  async resume(arg: string) {
    if (/^m_[0-9a-f]{32}$/.test(arg)) {
      const e = await this.s.enter(arg.slice(2), this.user, this.t)
      return e ? this.view(e) : this.send(this.ui.denied, this.ui.main)
    }
    if (/^p_\d{1,16}$/.test(arg)) return this.manage('view', Number(arg.slice(2)), 0)
    if (arg === 'notify' || arg === 'mute') return this.prefs(arg === 'notify')
    if (arg === 'new') return this.newMeeting()
    if (arg === 'events') return this.list()
    if (arg === 'help' || arg === 'team') return this.send(this.ui.help, this.ui.main)
    if (arg === 'privacy') return this.send(this.ui.privacy, this.ui.privacyKeys)
    return this.home()
  }
  async home(illustrate = false) {
    const draft = await this.s.draft(this.user, this.t)
    const keys = draft
      ? [[b(this.ui.continueDraft, 'resume:' + draft.key)], ...this.ui.main]
      : this.ui.main
    return this.bot.welcome(
      this.chat,
      this.ui.home,
      keys,
      illustrate ? this.app.welcomePhoto : undefined,
    )
  }
  send(text: string, keys: Keys = [], edit = false) {
    return this.bot.send(this.chat, text, keys, edit ? this.msg.message_id : null)
  }
  async input(text: string) {
    const [word, arg] = text.split(/\s+/)
    const [cmd, at] = word.split('@')
    if (cmd.startsWith('/') && at && at.toLowerCase() !== this.bot.username.toLowerCase()) return
    if (!this.dm) {
      if (cmd === '/team') return this.connect()
      if (cmd === '/help')
        return this.send(this.ui.help, [
          [{ text: this.ui.openApp, url: 'https://t.me/' + this.bot.username + '?start=home' }],
        ])
      if (['/start', '/new', '/events'].includes(cmd)) return this.send(this.ui.dmOnly)
      return
    }
    switch (cmd) {
      case '/start':
        return !arg || arg === 'home' ? this.home(true) : this.resume(arg)
      case '/help':
      case '/privacy':
        return this.resume(cmd.slice(1))
      case '/language':
        return this.pickLanguage()
      case '/new':
        return this.newMeeting()
      case '/team':
        return this.send(this.ui.help, this.ui.main)
      case '/events':
        return this.list()
      case '/mute':
        return this.prefs(false)
      case '/notify':
        return this.prefs(true)
      case '/cancel':
        await this.s.save(this.user, null, this.t)
        return this.send(this.ui.cancelled, this.ui.main)
    }
    if (/^\/[a-z_][a-z0-9_]*$/i.test(cmd)) return this.send(this.ui.unknownCommand)
    const d = await this.s.draft(this.user, this.t)
    if (!d) return this.send(this.ui.home, this.ui.main)
    return this.advance(d, text, false)
  }
  async connect() {
    let team = await this.s.team(this.chat)
    if (!team || team.owner_id === 0) {
      if (!(await this.bot.admin(this.chat, this.user))) return this.send(this.ui.admin)
      await this.s
        .sql(
          'INSERT OR IGNORE INTO teams VALUES(?,?,?,?)',
          this.chat,
          this.msg.chat.title ?? 'TeamUp',
          this.user,
          this.app.env.TIME_ZONE ?? 'Europe/Kyiv',
        )
        .run()
      await this.s
        .sql('UPDATE teams SET owner_id=? WHERE chat_id=? AND owner_id=0', this.user, this.chat)
        .run()
      team = (await this.s.team(this.chat))!
      await this.s.join(this.chat, this.user, this.t)
    }
    return this.send(
      this.ui.group(team.title, (await this.s.members(this.chat)).length),
      this.ui.groupKeys(this.bot.username),
    )
  }
  async prefs(on?: boolean) {
    if (on !== undefined)
      await this.s.sql('UPDATE users SET dm_enabled=? WHERE user_id=?', Number(on), this.user).run()
    const active = !!(await this.s
      .sql('SELECT dm_enabled FROM users WHERE user_id=?', this.user)
      .first<number>('dm_enabled'))
    return this.send(this.ui.prefs(active), this.ui.prefsKeys(active))
  }
  async list() {
    const es = await this.s.list(this.user, this.t)
    return this.send(es.length ? this.ui.upcoming : this.ui.noEvents, [
      ...es.map((e) => [this.ui.meetingButton(e)]),
      ...this.ui.main.slice(0, 1),
    ])
  }
  async newMeeting() {
    const teams = await this.s.teams(this.user)

    return this.send(this.ui.select, [
      [b(this.ui.link, 'personal')],
      ...teams.map((a) => [this.ui.teamButton(a)]),
      [b(this.ui.menu, 'home')],
    ])
  }
  async startDraft(team: Team, copy?: Meeting, move = false) {
    const d: Draft = {
      key: key(),
      step: move || copy ? 'zone' : 'title',
      chat_id: team.chat_id,
      excluded: [],
      zone: copy?.time_zone ?? this.preferred ?? team.time_zone,
      mode: 'fixed',
      purpose: 'start',
      conditions: copy?.conditions ?? '',
      place: copy?.place ?? '',
      min_people: copy?.min_people ?? 1,
      capacity: copy?.capacity ?? null,
      total_kop: copy?.total_kop ?? null,
    }
    if (copy) d.title = copy.title
    if (copy && move) Object.assign(d, { moveId: copy.event_id, previousVersion: copy.schedule_version })
    return this.prompt(d)
  }
  async prompt(d: Draft, edit = false, error = '') {
    d.nonce = key().slice(0, 8)
    await this.s.save(this.user, d, this.t)
    if (d.step === 'preview' || d.step === 'guests') {
      const team = await this.s.team(d.chat_id)
      if (!team || team.owner_id !== this.user) return this.send(this.ui.denied)
      return this.preview(d, team, edit)
    }
    return this.send((error ? error + '\n\n' : '') + this.ui.ask(d), this.ui.stepKeys(d, this.t), edit)
  }
  async advance(d: Draft, text: string, skip: boolean, button = false) {
    const team = await this.s.team(d.chat_id)
    if (!team || team.owner_id !== this.user) return this.send(this.ui.denied)
    d.zone ??= team.time_zone
    const invalid = (reason = this.ui.invalid) => this.prompt(d, button, reason)
    if (!skip && !text) return invalid()
    if (d.step === 'preview' || d.step === 'guests') return this.preview(d, team)
    if (d.step === 'title') {
      if (skip || text.length > 100 || text.includes('\n')) return invalid()
      d.title = text
      d.step = 'when'
    } else if (['place', 'conditions', 'cost', 'limit'].includes(d.step)) {
      if (!(button && text === 'back')) {
        if (d.step === 'place') {
          if (text.length > 200) return invalid()
          d.place = text
        }
        if (d.step === 'conditions') {
          if (text.length > 900) return invalid()
          d.conditions = text
        }
        if (d.step === 'limit') {
          const v = skip ? { min_people: 1, capacity: null } : limits(text)
          if (!v) return invalid()
          Object.assign(d, v)
        }
        if (d.step === 'cost') {
          const n = skip ? null : price(text)
          if (n === null && !skip) return invalid()
          d.total_kop = n
        }
      }
      d.step = 'preview'
    } else {
      if (d.step === 'deadline') {
        d.purpose = 'end'
        d.step = 'day'
        if (skip) text = 'auto'
      }
      const stage = d.step
      const error = inputDate(d, text, this.t, button)
      if (error) return invalid(this.ui[error])
      if (stage === 'zone' && d.step === 'day' && d.zone !== this.preferred)
        await this.s.sql('UPDATE users SET preferred_zone=? WHERE user_id=?', d.zone, this.user).run()
    }
    if (d.step === 'preview') {
      d.place ??= ''
      d.conditions ??= ''
      d.total_kop ??= null
      d.min_people ??= 1
      d.capacity ??= null
      if (d.starts_at) d.answer_by ??= autoDeadline(d.starts_at, this.t)
    }
    return this.prompt(d, button)
  }
  async preview(d: Draft, team: Team, edit = false) {
    const n = d.moveId
      ? (await this.s.votes(d.moveId)).length
      : (await this.s.members(d.chat_id)).filter((m) => !d.excluded.includes(m.user_id)).length
    return this.send(this.ui.preview(d, team, n), this.ui.previewKeys(d), edit)
  }
  async callback(cb: Callback) {
    const [action, ref, ver, ...parts] = (cb.data ?? '').split(':')
    const arg = parts.join(':')
    const ack = (text?: string) => this.bot.ack(cb.id, text)
    const eventActions = [
      'v',
      'take',
      'drop',
      'view',
      'refresh',
      'decide',
      'rotate',
      'renew',
      'close',
      'cancel',
      'confirm',
      'retry',
      'copy',
      'move',
    ]
    if (eventActions.includes(action) && (!/^\d{1,16}$/.test(ref) || !Number.isSafeInteger(+ref)))
      return ack(this.ui.expired)
    if (action === 'join' && !this.dm) {
      const team = await this.s.team(this.chat)
      if (!team) return ack(this.ui.expired)
      await this.s.join(this.chat, this.user, this.t)
      await ack(this.ui.joined)
      const members = await this.s.members(this.chat)
      return this.send(
        this.ui.group(team.title, members.length),
        this.ui.groupKeys(this.bot.username),
        true,
      ).catch(() => undefined)
    }
    if ((action === 'take' || action === 'drop') && this.dm) {
      const slot = Number(ver)
      if (
        !/^\d+$/.test(ver) ||
        !Number.isSafeInteger(slot) ||
        slot < 0 ||
        (slot === 0 && action === 'take')
      )
        return ack(this.ui.expired)
      const applied = await this.s.select(+ref, this.user, slot, action === 'take', this.t)
      const e = await this.s.accessibleEvent(+ref, this.user)
      await ack(applied ? undefined : this.ui.unavailable)
      if (!e) return
      if (!applied) return this.view(e, true)
      const primary = e.chat_id === this.user && this.msg.message_id === e.message_id
      if (!primary) await this.view(e, true)
      return this.app.jobs.drain(this.t, e.event_id)
    }
    if (action === 'v') {
      const e = await this.s.accessibleEvent(+ref, this.user)
      if (
        !e ||
        e.poll_open ||
        e.status !== 'open' ||
        e.schedule_version !== +ver ||
        e.starts_at <= this.t
      )
        return ack(this.ui.unavailable)
      if (!this.dm && (this.chat !== e.chat_id || this.msg.message_id !== e.message_id))
        return ack(this.ui.denied)
      if (arg !== 'yes' && arg !== 'no' && arg !== 'maybe') return ack(this.ui.expired)
      const changed = await this.s.vote(e.event_id, this.user, arg, +ver, this.t)
      const votes = await this.s.votes(e.event_id)
      const me = votes.find((p) => p.user_id === this.user)
      if (!me) return ack(this.ui.denied)
      await ack(this.ui.receipt(me, roster(votes, e.capacity), e))
      if (changed) await this.app.jobs.drain(this.t, e.event_id)
      if (this.dm && changed && !(e.chat_id === this.user && this.msg.message_id === e.message_id))
        return this.view(e, true)
      return
    }
    if (!this.dm) return ack(this.ui.dmOnly)
    await ack()
    switch (action) {
      case 'forget': {
        const nonce = await this.s.requestErase(this.user, this.t)
        return this.send(this.ui.eraseWarning, this.ui.eraseKeys(nonce))
      }
      case 'renew': {
        if (!/^[0-9a-f]{32}$/.test(ver) || !(await this.s.renewInvite(+ref, this.user, ver, this.t)))
          return this.send(this.ui.expired)
        await this.app.jobs.drain(this.t, +ref)
        const e = await this.s.accessibleEvent(+ref, this.user)
        if (!e) return this.send(this.ui.expired)
        return this.send(
          this.ui.renewed,
          [[this.ui.shareButton(e, this.bot.username)], ...this.ui.openKeys(e)],
          true,
        )
      }
      case 'language':
        return this.pickLanguage()
      case 'lang': {
        if (!['ru', 'uk', 'en'].includes(ref)) return
        await this.s.sql('UPDATE users SET locale=? WHERE user_id=?', ref, this.user).run()
        this.ui = language(ref)
        await this.bot.setLanguageMenu(this.user, this.ui.lang)
        return this.resume(ver)
      }
      case 'personal':
        return this.startDraft(await this.s.personal(this.user, this.app.env.TIME_ZONE ?? 'Europe/Kyiv'))
      case 'home':
        return this.home()
      case 'resume': {
        const d = await this.s.draft(this.user, this.t)
        if (!d || d.key !== ref) return this.send(this.ui.expired, this.ui.main)
        const team = await this.s.team(d.chat_id)
        if (team?.owner_id !== this.user) return this.send(this.ui.denied)
        d.zone ??= team.time_zone
        if (d.step === 'guests') d.step = 'preview'
        if (d.step === 'move') d.step = 'zone'
        if (d.step === 'date') d.step = 'when'
        if (d.step === 'deadline') {
          d.step = 'day'
          d.purpose = 'end'
        }
        return this.prompt(d)
      }
      case 'help':
        return this.send(this.ui.help, this.ui.main)
      case 'new':
        return this.newMeeting()
      case 'prefs':
        return this.prefs()
      case 'on':
      case 'off':
        return this.prefs(action === 'on')
      case 'events':
        return this.list()
      case 'abort':
        if (ref && (await this.s.draft(this.user, this.t))?.key !== ref)
          return this.send(this.ui.expired)
        await this.s.save(this.user, null, this.t)
        return this.send(this.ui.cancelled, this.ui.main)
      case 'team': {
        if (!/^-\d{1,16}$/.test(ref) || !Number.isSafeInteger(+ref)) return this.send(this.ui.denied)
        const team = (await this.s.teams(this.user)).find((t) => t.chat_id === +ref)
        if (!team) return this.send(this.ui.denied)
        if (!(await this.bot.admin(team.chat_id, this.user))) return this.send(this.ui.groupAccess)
        return this.startDraft(team)
      }
      case 'edit':
      case 'cal':
      case 'pick':
      case 'guests':
      case 'preview':
      case 'publish':
      case 'skip':
        return this.draftAction(action, ref, ver, arg)
      default:
        if (eventActions.includes(action)) return this.manage(action, +ref, +ver)
    }
  }
  async draftAction(action: string, ref: string, value: string, arg: string) {
    const d = await this.s.draft(this.user, this.t)
    if (!d || d.key !== ref) return this.send(this.ui.expired)
    const team = await this.s.team(d.chat_id)
    if (team?.owner_id !== this.user) return this.send(this.ui.denied)
    if (action === 'cal' && d.nonce === value && arg && d.step !== 'preview' && d.step !== 'guests')
      return this.advance(d, arg, false, true)
    if (action === 'edit' && d.step === 'preview') {
      d.zone ??= team.time_zone
      if (value === 'when') {
        d.slots = []
        d.calendar = {}
        d.purpose = 'start'
        d.mode = 'fixed'
        d.step = d.moveId ? 'zone' : 'when'
      } else if (value === 'deadline') {
        d.purpose = 'end'
        d.step = 'day'
        d.calendar = {}
      } else if (value === 'place' || value === 'conditions' || value === 'cost' || value === 'limit')
        d.step = value
      else return this.send(this.ui.expired)
      return this.prompt(d, true)
    }
    if (
      action === 'skip' &&
      value === d.step &&
      ['place', 'conditions', 'limit', 'cost', 'deadline'].includes(d.step)
    )
      return this.advance(d, '', true, true)
    if (!['preview', 'guests'].includes(d.step)) return this.send(this.ui.expired)
    if (d.chat_id > 0 && (action === 'pick' || action === 'guests')) return this.send(this.ui.denied)
    if (!d.moveId && (action === 'pick' || action === 'guests')) {
      const members = await this.s.members(team.chat_id)
      if (action === 'pick' && members.some((p) => p.user_id === +arg)) {
        d.excluded = d.excluded.includes(+arg)
          ? d.excluded.filter((id) => id !== +arg)
          : [...d.excluded, +arg]
      }
      d.step = 'guests'
      await this.s.save(this.user, d, this.t)
      return this.send(this.ui.guests, this.ui.guestKeys(d, members, +value), true)
    }
    if (action === 'preview') {
      d.step = 'preview'
      await this.s.save(this.user, d, this.t)
      return this.preview(d, team, true)
    }
    if (action !== 'publish' || d.step !== 'preview' || !d.answer_by || d.answer_by <= this.t)
      return this.send(this.ui.expired)
    if (d.chat_id < 0 && !(await this.bot.admin(d.chat_id, this.user)))
      return this.send(this.ui.groupAccess)
    if (d.moveId) {
      const e = await this.s.accessibleEvent(d.moveId, this.user)
      if (!e || e.creator_id !== this.user || e.schedule_version !== d.previousVersion)
        return this.send(this.ui.expired)
      if (!(await this.s.change(e, 'move', this.t, 'move:' + d.key, d.starts_at, d.answer_by, d.zone)))
        return this.send(this.ui.expired)
      await this.s.save(this.user, null, this.t)
      await this.app.jobs.drain(this.t, e.event_id)
      return this.send(this.ui.changed, this.ui.openKeys(e))
    }
    if (!(await this.s.members(team.chat_id)).some((p) => !d.excluded.includes(p.user_id)))
      return this.send(this.ui.empty)
    const id = await this.s.publish(d, this.user, this.t, this.ui.lang)
    if (!id) return this.send(this.ui.expired)
    await this.app.jobs.drain(this.t, id)
    const e = (await this.s.event(id))!
    const enabled = await this.s
      .sql('SELECT dm_enabled FROM users WHERE user_id=?', this.user)
      .first<number>('dm_enabled')
    const keys = this.ui.openKeys(e)
    if (e.invite_code) keys.unshift([this.ui.shareButton(e, this.bot.username)])
    if (!enabled) keys.push([b(this.ui.summaryButton, 'on')])
    const note = enabled ? '' : '\n\n' + this.ui.offerSummary
    return this.send(
      (e.message_id ? (e.invite_code ? this.ui.created : this.ui.published) : this.ui.problem) + note,
      keys,
      true,
    )
  }
  async view(e: Meeting, edit = false) {
    const votes = await this.s.votes(e.event_id)
    const guest = votes.some((x) => x.user_id === this.user),
      owner = e.creator_id === this.user
    if (!guest && !owner) return this.send(this.ui.denied)
    const choices = e.poll_open ? await this.s.choices(e.event_id, this.user) : []
    const me = votes.find((p) => p.user_id === this.user)
    return this.send(
      this.ui.card(e, votes, owner, choices, this.user, this.bot.username),
      this.ui.privateKeys(
        e,
        owner,
        guest,
        choices,
        this.bot.username,
        !!me?.voted,
        me?.dm_enabled === 0,
      ),
      edit,
    )
  }
  async manage(action: string, id: number, version: number) {
    const e = await this.s.accessibleEvent(id, this.user)
    if (!e) return this.send(this.ui.denied)
    if (action === 'view' || action === 'refresh') return this.view(e, action === 'refresh')
    if (e.creator_id !== this.user) return this.send(this.ui.denied)
    if (e.chat_id < 0 && !(await this.bot.admin(e.chat_id, this.user)))
      return this.send(this.ui.groupAccess)
    if (
      e.schedule_version !== version ||
      !['open', 'closed'].includes(e.status) ||
      e.starts_at <= this.t
    )
      return this.send(this.ui.expired)
    if (action === 'rotate') {
      if (!e.invite_code || e.status !== 'open' || (e.poll_open && e.answer_by <= this.t))
        return this.send(this.ui.expired)
      return this.send(this.ui.rotateWarning, this.ui.renewKeys(e))
    }
    if (action === 'decide') {
      if (!e.poll_open || !(await this.s.decide(e, this.t, true)))
        return this.send(this.ui.noWinner, this.ui.openKeys(e))
      await this.app.jobs.drain(this.t, id)
      return this.view((await this.s.event(id))!)
    }
    if (e.poll_open && ['copy', 'move', 'close'].includes(action)) return this.send(this.ui.expired)
    if (action === 'copy' || action === 'move')
      return this.startDraft((await this.s.team(e.chat_id))!, e, action === 'move')
    if (action === 'cancel')
      return this.send(this.ui.confirm(false), [
        [b(this.ui.yes, 'confirm:' + id + ':' + version), b(this.ui.backText, 'view:' + id)],
      ])
    if (action === 'retry' && !e.message_id) {
      await this.s
        .sql(
          "UPDATE jobs SET state='pending',due_at=? WHERE event_id=? AND kind='publish' AND state IN ('failed','unknown')",
          this.t,
          id,
        )
        .run()
    } else if (action === 'confirm' || action === 'close') {
      if (!(await this.s.change(e, action === 'confirm' ? 'cancel' : 'close', this.t, key())))
        return this.send(this.ui.expired)
    } else return this.send(this.ui.expired)
    await this.app.jobs.drain(this.t, id)
    return this.view((await this.s.event(id))!)
  }
}
