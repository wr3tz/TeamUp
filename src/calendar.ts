import type { Draft } from './types'
import { parseTime, pastedTime, localDay, autoDeadline, zoneName } from './domain'

function calendarStart(d: Draft, mode: 'fixed' | 'poll') {
  d.mode = mode
  d.purpose = 'start'
  d.step = 'zone'
  d.calendar = {}
  d.slots = []
}
function finish(d: Draft, t: number) {
  d.starts_at = Math.min(...d.slots!)
  d.answer_by = autoDeadline(d.starts_at, t, true)
  d.step = 'preview'
}
function accept(d: Draft, t: number, date: number | null) {
  if (!date || date <= t + (d.purpose === 'end' ? 0 : 60)) return 'invalidDate'
  if (d.purpose === 'end') {
    if (date >= d.starts_at!) return 'invalidEnd'
    d.answer_by = date
    d.purpose = 'start'
    d.step = 'preview'
  } else if (d.mode === 'poll') {
    if (!d.slots) d.slots = []
    if (d.slots.includes(date)) return 'duplicate'
    if (d.slots.length >= 8) return 'invalid'
    d.slots.push(date)
    d.step = 'slots'
  } else {
    d.starts_at = date
    d.answer_by = autoDeadline(date, t)
    d.step = 'preview'
  }
  d.calendar = {}
}
function onDay(d: Draft, hour: number, minute: number) {
  const { day, month, year } = d.calendar!
  return parseTime(
    [day, month, year].join('.') + ' ' + hour + ':' + String(minute).padStart(2, '0'),
    d.zone!,
  )
}
export function suggestedTimes(d: Draft, t: number) {
  const hours = d.step === 'hour'
  const values = hours ? [10, 12, 15, 17, 18, 19, 20, 21, 22] : [0, 15, 30, 45]
  return values.filter((value) => {
    const slot = hours ? onDay(d, value, 0) : onDay(d, d.calendar!.hour!, value)
    if (!slot) return false
    if (d.purpose === 'end') return slot > t && slot < d.starts_at!
    return slot > t + 60 && !d.slots?.includes(slot)
  })
}
export type CalendarError = 'invalidDate' | 'invalid' | 'duplicate' | 'invalidEnd' | 'noTime'
export function inputDate(
  d: Draft,
  value: string,
  t: number,
  button = false,
): CalendarError | undefined {
  const part = d.calendar ?? (d.calendar = {})
  const zone = d.zone!
  const today = localDay(t, zone)
  if (button && value === 'back') {
    const prev = {
      when: 'title',
      zone: d.moveId ? 'preview' : 'when',
      day: d.purpose === 'end' ? 'preview' : d.slots?.length ? 'slots' : 'zone',
      month: 'day',
      year: 'month',
      hour: part.shortcut ? 'day' : 'year',
      minute: 'hour',
    } as const
    if (d.step === 'zone' && d.moveId && !d.starts_at) return 'invalid'
    d.step = prev[d.step as keyof typeof prev] ?? 'preview'
    if (d.step === 'preview') d.purpose = 'start'
    if (d.step === 'year') delete part.year
    if (d.step === 'month') delete part.month
    if (d.step === 'hour') delete part.hour
    if (d.step === 'day') d.calendar = {}
    return
  }
  if (button && value === 'auto' && d.purpose === 'end') {
    d.answer_by = autoDeadline(d.starts_at!, t, !!d.slots?.length)
    d.step = 'preview'
    d.purpose = 'start'
    return
  }
  if (
    d.step === 'when' ||
    d.step === 'date' ||
    d.step === 'move' ||
    d.step === 'zone' ||
    d.step === 'day'
  ) {
    const pasted = pastedTime(value, zone)
    if (pasted) {
      if ((d.purpose === 'end' || d.slots?.length) && pasted.zone !== zone) return 'invalid'
      d.zone = pasted.zone
      return accept(d, t, pasted.at)
    }
  }
  if (d.step === 'when') {
    if (value === 'fixed' || value === 'poll') {
      calendarStart(d, value)
      return
    }
    if (/^\d{1,2}$/.test(value)) {
      calendarStart(d, 'fixed')
      d.step = 'day'
      return inputDate(d, value, t)
    }
    return 'invalid'
  }
  if (d.step === 'zone') {
    const picked = zoneName(value)
    if (!picked) return 'invalid'
    d.zone = picked
    d.calendar = {}
    d.step = 'day'
    return
  }
  if (d.step === 'slots') {
    if (value === 'next') {
      if (!d.slots || d.slots.length < 2 || d.slots.some((date) => date <= t + 60)) return 'noTime'
      finish(d, t)
      return
    }
    if (value === 'remove') {
      d.slots?.pop()
      if (!d.slots?.length) d.step = 'day'
      return
    }
    if (value === 'another' && (d.slots?.length ?? 0) < 8) {
      d.step = 'day'
      d.calendar = {}
      return
    }
    return 'invalid'
  }
  const n = /^\d{1,4}$/.test(value) ? Number(value) : -1
  if (d.step === 'date' || d.step === 'move') d.step = 'day'
  if (d.step === 'day') {
    if (button && ['today', 'tomorrow', 'same'].includes(value)) {
      d.calendar = localDay(
        value === 'same' && d.slots?.length ? d.slots.at(-1)! : t,
        zone,
        value === 'tomorrow' ? 1 : 0,
      )
      d.calendar.shortcut = true
      d.step = 'hour'
      return
    }
    if (n < 1 || n > 31) return 'invalid'
    d.calendar = { day: n }
    d.step = 'month'
    return
  }
  if (d.step === 'month') {
    if (n < 1 || n > 12 || part.day! > new Date(Date.UTC(2024, n, 0)).getUTCDate()) return 'invalid'
    part.month = n
    d.step = 'year'
    return
  }
  if (d.step === 'year') {
    if (n < today.year || n > 2100 || part.day! > new Date(Date.UTC(n, part.month!, 0)).getUTCDate())
      return 'invalidDate'
    if (Date.UTC(n, part.month! - 1, part.day!) < Date.UTC(today.year, today.month - 1, today.day))
      return 'invalidDate'
    part.year = n
    d.step = 'hour'
    return
  }
  const timed = (hour: number, minute: number) => accept(d, t, onDay(d, hour, minute))
  if (d.step === 'hour') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(value)
    if (m) return timed(+m[1], +m[2])
    if (n < 0 || n > 23) return 'invalid'
    part.hour = n
    d.step = 'minute'
    return
  }
  if (d.step === 'minute') {
    if (n < 0 || n > 59) return 'invalid'
    return timed(part.hour!, n)
  }
  return 'invalid'
}
