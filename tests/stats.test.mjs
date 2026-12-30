// Тесты статистики стратегии и эмуляции банкролла.
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeStats, simulateBankroll, statsByMatchCount } from '../lib/stats.mjs'

const RECORDS = {
  // дни с линией и завершённым результатом
  'НХЛ|2026-12-28': {
    league: 'НХЛ',
    date: '2026-12-28',
    matches: [
      { home: 'Миннесота', away: 'Вегас', outcome: 'OT' },
      { home: 'Баффало', away: 'Детройт', outcome: 'REG' },
    ],
    totals: [
      { line: '42.5', over: 1.93, under: 1.77, main: true },
      { line: '45.5', over: 2.55, under: 1.45, main: false },
    ],
    result: { maxLine: 45.5, underOdds: 1.45, actualTotal: 42, won: true, complete: true },
  },
  'НХЛ|2026-12-26': {
    league: 'НХЛ',
    date: '2026-12-26',
    matches: [
      { home: 'Флорида', away: 'Тампа-Бэй', outcome: 'REG' },
      { home: 'Бостон', away: 'Айлендерс', outcome: 'SO' },
    ],
    totals: [
      { line: '64.5', over: 1.67, under: 2.07, main: true },
      { line: '68.5', over: 2.5, under: 1.47, main: false },
    ],
    result: { maxLine: 68.5, underOdds: 1.47, actualTotal: 70, won: false, complete: true },
  },
  // backfill-день без линии — в стратегии не участвует
  'КХЛ|2026-12-27': {
    league: 'КХЛ',
    date: '2026-12-27',
    backfilled: true,
    totals: [],
    result: { maxLine: null, underOdds: null, actualTotal: 12, won: null, complete: true },
  },
  // будущий день без результата
  'НХЛ|2999-01-05': { league: 'НХЛ', date: '2999-01-05', totals: [], result: null },
}

test('computeStats: считает только дни с линией', () => {
  const s = computeStats(RECORDS)
  assert.equal(s.total, 2)
  assert.equal(s.settled, 2)
  assert.equal(s.wins, 1)
  assert.equal(s.losses, 1)
  assert.equal(s.winRate, 0.5)
})

test('computeStats: средний запас = (maxLine - actualTotal) в среднем', () => {
  const s = computeStats(RECORDS)
  // (45.5-42) + (68.5-70) = 3.5 + (-1.5) = 2 => /2 = 1
  assert.equal(s.avgMargin, 1)
  assert.equal(s.avgActualTotal, 56)
})

test('computeStats: без данных — пустая сводка', () => {
  const s = computeStats({})
  assert.equal(s.total, 0)
  assert.equal(s.winRate, null)
  assert.equal(s.avgMargin, null)
})

test('simulateBankroll: флэт, выигрыш засчитывается по кэфу «меньше»', () => {
  const b = simulateBankroll(RECORDS, { stake: 100, startBank: 10000 })
  assert.equal(b.bets, 2)
  assert.equal(b.final, 9945) // -100 (проигрыш) + 45 (выигрыш)
  assert.equal(b.profit, -55)
  assert.equal(b.roi, -27.5) // -55 / 200 * 100
  assert.equal(b.maxDrawdown, 1.0) // после первого шага -100 от 10000
  assert.equal(b.row.length, 2)
  assert.equal(b.row[0].won, false) // дни идут по возрастанию даты
  assert.equal(b.row[1].won, true)
})

test('simulateBankroll: без ставок — ROI 0 и просадка 0', () => {
  const b = simulateBankroll({}, { stake: 100, startBank: 5000 })
  assert.equal(b.bets, 0)
  assert.equal(b.final, 5000)
  assert.equal(b.roi, 0)
  assert.equal(b.maxDrawdown, 0)
})

test('computeStats: сравнение стратегий — максимальная и базовая линия', () => {
  const s = computeStats(RECORDS)
  // 28.12: итог 42 < max 45.5 → выиграла; базовая 42.5 → 42 < 42.5 → тоже выиграла.
  // 26.12: итог 70 > max 68.5 → проиграла; базовая 64.5 → проиграла.
  assert.equal(s.wins, 1)
  assert.equal(s.losses, 1)
  assert.equal(s.base.wins, 1)
  assert.equal(s.base.losses, 1)
  const d1 = s.days.find((d) => d.date === '2026-12-28')
  assert.equal(d1.baseLine, 42.5)
  assert.equal(d1.baseUnderOdds, 1.77)
  assert.equal(d1.baseWon, true)
})

test('simulateBankroll: стратегия «base» считается по базовой линии', () => {
  const max = simulateBankroll(RECORDS, { stake: 100, startBank: 10000 })
  const base = simulateBankroll(RECORDS, { stake: 100, startBank: 10000, strategy: 'base' })
  assert.equal(max.strategy, 'max')
  assert.equal(base.strategy, 'base')
  assert.equal(max.bets, 2)
  assert.equal(base.bets, 2)
  // Выигрыш по базовой линии (1.77) больше, чем по максимальной (1.45).
  assert.equal(max.profit, -55)
  assert.equal(base.profit, -23) // -100 + 100*(1.77-1)
})

test('computeStats: признаки дня для разбора результата', () => {
  const s = computeStats(RECORDS)
  const won = s.days.find((d) => d.date === '2026-12-28')
  assert.equal(won.matchCount, 2, 'число матчей в дне')
  assert.equal(won.margin, 3.5, 'запас: линия минус итог')
  assert.equal(won.perMatch, 21, 'голов на матч')
  assert.equal(won.normPerMatch, 21.25, 'норма дня: базовая линия ÷ матчи')
  assert.equal(won.otCount, 1, 'матчей в овертайме')
  assert.equal(won.soCount, 0, 'матчей в буллитах')

  const lost = s.days.find((d) => d.date === '2026-12-26')
  assert.equal(lost.margin, -1.5, 'проигрыш: итог выше линии')
  assert.equal(lost.perMatch, 35, 'голов на матч')
  assert.equal(lost.soCount, 1, 'матч, решённый буллитами')
})

test('statsByMatchCount: стратегия тем хуже, чем больше матчей в дне', () => {
  const days = [
    { matchCount: 4, won: true, margin: 10, perMatch: 3 },
    { matchCount: 8, won: true, margin: 2, perMatch: 6 },
    { matchCount: 12, won: false, margin: -12, perMatch: 7.4 },
    { matchCount: 13, won: false, margin: -9, perMatch: 7.1 },
  ]
  const buckets = statsByMatchCount(days)
  assert.equal(buckets.length, 3)
  assert.deepEqual(buckets.map((b) => b.label), ['1-5', '6-10', '11+'])
  assert.equal(buckets[0].winRate, 1)
  assert.equal(buckets[1].winRate, 1)
  assert.equal(buckets[2].winRate, 0, 'в дни с 11+ матчами стратегия проигрывает')
  assert.equal(buckets[2].avgMargin, -10.5)
  assert.equal(buckets[0].days, 1)
  assert.equal(buckets[2].days, 2)
})
