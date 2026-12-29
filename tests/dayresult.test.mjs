// Тесты итога дня и вердикта стратегии «тотал меньше максимума».
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildResult, resultsFromBackfill } from '../lib/dayresult.mjs'

const CAPTURED = {
  league: 'НХЛ',
  date: '2026-12-28',
  totals: [
    { line: '42.5', over: 1.93, under: 1.77, main: true },
    { line: '45.5', over: 2.55, under: 1.45, main: false },
  ],
}

test('buildResult: итог меньше максимума — ставка выиграла', () => {
  const res = buildResult(CAPTURED, { actualTotal: 42, complete: true })
  assert.equal(res.maxLine, 45.5)
  assert.equal(res.underOdds, 1.45)
  assert.equal(res.won, true)
  assert.equal(res.complete, true)
})

test('buildResult: итог больше или равен максимуму — ставка проиграла', () => {
  assert.equal(buildResult(CAPTURED, { actualTotal: 46, complete: true }).won, false)
  assert.equal(buildResult(CAPTURED, { actualTotal: 45.5, complete: true }).won, false)
})

test('buildResult: без линии Фонбета вердикт не выставляется', () => {
  const res = buildResult({ league: 'КХЛ', date: '2026-12-27', totals: [] }, { actualTotal: 12, complete: true })
  assert.equal(res.maxLine, null)
  assert.equal(res.won, null)
  assert.equal(res.actualTotal, 12)
})

test('buildResult: неполные данные — вердикт не выставляется', () => {
  const res = buildResult(CAPTURED, { actualTotal: null, complete: false })
  assert.equal(res.won, null)
  assert.equal(res.complete, false)
})

test('resultsFromBackfill: берёт счета и исходы из matches', () => {
  const rec = {
    matches: [
      { home: 'СКА', away: 'Драконы', hs: 3, as: 2, outcome: 'REG' },
      { home: 'Ак Барс', away: 'Лада', hs: 1, as: 3, outcome: 'REG' },
    ],
    actualTotal: 9,
  }
  const r = resultsFromBackfill(rec)
  assert.equal(r.results.length, 2)
  assert.equal(r.results[0].home, 'СКА')
  assert.equal(r.results[0].outcome, 'REG')
  assert.equal(r.complete, true)
  assert.equal(r.actualTotal, 9)
})

test('resultsFromBackfill: незавершённые матчи помечают день неполным', () => {
  const r = resultsFromBackfill({ matches: [{ home: 'A', away: 'B', hs: null, as: null }] })
  assert.equal(r.complete, false)
})
