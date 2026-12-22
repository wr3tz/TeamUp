import type { Vote } from './types'

const formats = new Map<string, Intl.DateTimeFormat>()
function parts(t: number, zone: string) {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formats.set(zone, format)
  }
  return Object.fromEntries(format.formatToParts(t * 1000).map((p) => [p.type, p.value]))
}
export function localTime(t: number, zone: string) {
  const p = parts(t, zone)
  return p.day + '.' + p.month + '.' + p.year + ' ' + p.hour + ':' + p.minute
}
// Reject local times that map to zero or two instants across a clock change.
export function parseTime(s: string, zone: string): number | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return null
  const [, d, mo, y, h, mi] = m.map(Number)
  if (y < 2020 || y > 2100) return null
  const base = Date.UTC(y, mo - 1, d, h, mi) / 1000
  const pad = (n: number) => String(n).padStart(2, '0')
  const expected = pad(d) + '.' + pad(mo) + '.' + y + ' ' + pad(h) + ':' + pad(mi)
  const candidates = new Set<number>()
  for (const diff of [-86400, 86400]) {
    const p = parts(base + diff, zone)
    const off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000 - base - diff
    if (localTime(base - off, zone) === expected) candidates.add(base - off)
  }
  return candidates.size === 1 ? [...candidates][0] : null
}
export function price(s: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(s.replace(/[\s₴]/g, ''))
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null
}
export function limits(s: string) {
  const a = /^(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?$/.exec(s)
  if (!a || +a[1] < 1 || (a[2] && +a[2] < +a[1])) return null
  return { min_people: +a[1], capacity: a[2] ? +a[2] : null }
}
export function shares(kop: number, n: number) {
  return Array.from({ length: n }, (_, i) => Math.floor(kop / n) + (i < kop % n ? 1 : 0))
}
export function roster(votes: Vote[], cap: number | null) {
  const yes = votes.filter((p) => p.answer === 'yes').sort((a, b) => a.queue_no! - b.queue_no!)
  const n = cap ?? yes.length
  return {
    going: yes.slice(0, n),
    waiting: yes.slice(n),
    maybe: votes.filter((p) => p.answer === 'maybe'),
    pending: votes.filter((p) => p.answer === 'pending'),
    no: votes.filter((p) => p.answer === 'no'),
    full: cap !== null && yes.length >= cap,
  }
}

export const quickZones = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'UTC']
export function zoneName(raw: string): string | null {
  const s = raw.trim().toLowerCase()
  if (['киев', 'київ', 'kyiv', 'kiev', 'europe/kiev', 'europe/kyiv'].includes(s)) return 'Europe/Kyiv'
  if (['варшава', 'warsaw', 'warszawa'].includes(s)) return 'Europe/Warsaw'
  if (['берлин', 'берлін', 'berlin'].includes(s)) return 'Europe/Berlin'
  if (['лондон', 'london'].includes(s)) return 'Europe/London'
  if (s === 'utc' || s === 'gmt') return 'UTC'
  if (!/^[a-z]+\/[a-z0-9_+\-/]{1,50}$/.test(s)) return null
  try {
    return new Intl.DateTimeFormat('en', { timeZone: raw.trim() }).resolvedOptions().timeZone
  } catch {
    return null
  }
}
export function pastedTime(s: string, zone: string) {
  const m = /^(\d{1,2}\.\d{1,2}\.\d{4}\s+\d{1,2}:\d{2})(?:\s+(.+))?$/.exec(s)
  if (!m) return null
  const tz = m[2] ? zoneName(m[2]) : zone
  if (!tz) return null
  const at = parseTime(m[1], tz)
  return at ? { at, zone: tz } : null
}
export function localDay(t: number, zone: string, plus = 0) {
  const p = parts(t, zone)
  const date = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + plus))
  return { day: date.getUTCDate(), month: date.getUTCMonth() + 1, year: date.getUTCFullYear() }
}
export function best(choices: { slot: number; votes: number }[], t: number) {
  return choices
    .filter((c) => c.votes > 0 && c.slot > t)
    .sort((a, b) => b.votes - a.votes || a.slot - b.slot)[0]
}
export function autoDeadline(start: number, t: number, poll = false) {
  const mid = Math.floor((start + t) / 2)
  return poll ? Math.min(t + 86400, mid) : Math.max(start - 86400, mid)
}
