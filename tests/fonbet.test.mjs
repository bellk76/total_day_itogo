// Тесты разбора линии и расчёта стратегии.
import test from 'node:test'
import assert from 'node:assert/strict'
import { maxTotalBet, baseTotalBet, moscowDate } from '../lib/fonbet.mjs'

const TOTALS = [
  { line: '17.5', over: 1.25, under: 3.55, main: false },
  { line: '20.5', over: 1.77, under: 1.93, main: true },
  { line: '23.5', over: 3.2, under: 1.3, main: false },
]

test('maxTotalBet: берёт самую высокую линию и кэф «меньше»', () => {
  const bet = maxTotalBet({ totals: TOTALS })
  assert.equal(bet.line, 23.5)
  assert.equal(bet.under, 1.3)
  assert.equal(bet.over, 3.2)
})

test('maxTotalBet: без линий возвращает null', () => {
  assert.equal(maxTotalBet({ totals: [] }), null)
  assert.equal(maxTotalBet({}), null)
})

test('baseTotalBet: берёт линию, помеченную как main', () => {
  const bet = baseTotalBet({ totals: TOTALS })
  assert.equal(bet.line, 20.5)
  assert.equal(bet.over, 1.77)
  assert.equal(bet.under, 1.93)
})

test('baseTotalBet: без метки main берёт самую «ровную» линию', () => {
  const bet = baseTotalBet({
    totals: [
      { line: '40.5', over: 1.55, under: 2.3 },
      { line: '42.5', over: 1.93, under: 1.77 },
      { line: '44.5', over: 2.4, under: 1.5 },
    ],
  })
  assert.equal(bet.line, 42.5)
})

test('moscowDate: дата в московском поясе (UTC+3)', () => {
  assert.equal(moscowDate(new Date('2026-12-29T21:30:00Z')), '2026-12-30')
  assert.equal(moscowDate(new Date('2026-12-29T20:59:00Z')), '2026-12-29')
})
