export interface Env {
  DB: D1Database
  TELEGRAM_BOT_TOKEN?: string
  TELEGRAM_WEBHOOK_SECRET?: string
  BOT_USERNAME?: string
  TIME_ZONE?: string
  LOCALE?: string
}
export type Person = { id: number; first_name: string; is_bot?: boolean }
export type Chat = { id: number; type: string; title?: string }
export type Message = {
  message_id: number
  chat: Chat
  from?: Person
  text?: string
  left_chat_member?: Person
}
export type Callback = { id: string; from: Person; data?: string; message?: Message }
export type Update = { update_id: number; message?: Message; callback_query?: Callback }
export type Button = { text: string; callback_data?: string; url?: string }
export type Keys = Button[][]
export type Team = { chat_id: number; title: string; owner_id: number; time_zone: string }
export type Answer = 'yes' | 'no' | 'maybe' | 'pending'
export type Member = { user_id: number; display_name: string; dm_enabled: number }
export type Lang = 'ru' | 'uk' | 'en'
export type Choice = { slot: number; votes: number; mine: number }
export type Vote = Member & { locale?: Lang; voted?: number; answer: Answer; queue_no: number | null }
export type Details = {
  title: string
  conditions: string
  place: string
  starts_at: number
  answer_by: number
  min_people: number
  capacity: number | null
  total_kop: number | null
}
export type Meeting = Details & {
  event_id: number
  chat_id: number
  creator_id: number
  status: 'draft' | 'open' | 'closed' | 'done' | 'cancelled'
  message_id: number | null
  time_zone: string
  lang: Lang
  invite_code: string | null
  poll_open: number
  revision: number
  schedule_version: number
}
export type Step =
  | 'title'
  | 'when'
  | 'zone'
  | 'day'
  | 'month'
  | 'year'
  | 'hour'
  | 'minute'
  | 'slots'
  | 'date'
  | 'place'
  | 'conditions'
  | 'limit'
  | 'cost'
  | 'deadline'
  | 'preview'
  | 'guests'
  | 'move'
export type Draft = Partial<Details> & {
  chat_id: number
  step: Step
  key: string
  excluded: number[]
  zone?: string
  mode?: 'fixed' | 'poll'
  slots?: number[]
  calendar?: { day?: number; month?: number; year?: number; hour?: number; shortcut?: boolean }
  purpose?: 'start' | 'end'
  nonce?: string
  moveId?: number
  previousVersion?: number
}
export type Job = {
  job_id: number
  event_id: number
  kind:
    'publish' | 'refresh' | 'summary' | 'ask' | 'before_start' | 'promoted' | 'rescheduled' | 'cancelled'
  target_chat_id: number
  attempts: number
  schedule_version: number
  dedupe_key: string
}
