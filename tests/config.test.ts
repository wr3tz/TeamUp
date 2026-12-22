import { describe, expect, it, vi } from 'vitest'
import { api, tokenFromInput } from '../scripts/config.mjs'

const sample = '123:' + 'aB_-'.repeat(7)
describe('Ввод при настройке', () => {
  it('принимает токен и строку с именем переменной', () => {
    for (const value of [
      sample,
      'bot' + sample,
      'TELEGRAM_BOT_TOKEN="' + sample + '"',
      "TELEGRAM_BOT_TOKEN = '" + sample + "'",
    ]) {
      expect(tokenFromInput(value)).toBe(sample)
    }
  })
  it('обрабатывает невидимые символы вставки', () => {
    expect(tokenFromInput(' \u200b' + sample + '\u200e\r\n')).toBe(sample)
  })
  it('отклоняет пустой ввод, несколько строк и неполный токен', () => {
    for (const value of ['', ' ', '123:abc', sample + '\n' + sample, undefined]) {
      expect(tokenFromInput(value)).toBeNull()
    }
  })
})

describe('Ошибки Telegram', () => {
  it('скрывает адрес запроса с токеном при сетевой ошибке', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      throw new Error('Connection failed for ' + url)
    })
    try {
      await expect(api(sample, 'getMe')).rejects.toThrow(/^Telegram не отвечает\./)
      await expect(api(sample, 'getMe')).rejects.not.toThrow(sample)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
