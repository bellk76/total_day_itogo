// Тесты статистики стратегии и эмуляции банкролла.
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeStats, simulateBankroll } from '../lib/stats.mjs'

const RECORDS = {
  // дни с линией и завершённым результатом
  'НХЛ|2026-12-28': {
    league: 'НХЛ',
    date: '2026-12-28',
    result: { maxLine: 45.5, underOdds: 1.45, actualTotal: 42, won: true, complete: true },
  },
  'НХЛ|2026-12-26': {
    league: 'НХЛ',
    date: '2026-12-26',
    result: { maxLine: 68.5, underOdds: 1.5, actualTotal: 70, won: false, complete: true },
  },
  // backfill-день без линии — в стратегии не участвует
  'КХЛ|2026-12-27': {
    league: 'КХЛ',
    date: '2026-12-27',
    backfilled: true,
    result: { maxLine: null, underOdds: null, actualTotal: 12, won: null, complete: true },
  },
  // будущий день без результата
  'НХЛ|2999-01-05': { league: 'НХЛ', date: '2999-01-05', result: null },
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
