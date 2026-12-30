// Тесты итога дня и вердикта стратегии «тотал меньше максимума».
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildResult, resultsFromBackfill, resultsFromMatches, dayResultFromMatches, canRetryResult } from '../lib/dayresult.mjs'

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

// --- Вердикт дня в реальном времени (по счетам матчей) ---
const DAY_WITH_LINE = {
  league: 'КХЛ',
  date: '2026-12-29',
  totals: [
    { line: '20.5', over: 1.77, under: 1.93, main: true },
    { line: '23.5', over: 3.2, under: 1.45, main: false },
  ],
}

test('dayResultFromMatches: день не доиграл — вердикта нет', () => {
  const record = {
    ...DAY_WITH_LINE,
    matches: [
      { status: 'finished', regTotal: 3 },
      { status: 'live', regTotal: 1 },
    ],
  }
  assert.equal(dayResultFromMatches(record), null)
})

test('dayResultFromMatches: все матчи сыграны — итог и вердикт сразу', () => {
  const record = {
    ...DAY_WITH_LINE,
    matches: [
      { status: 'finished', regTotal: 3, score: { home: 2, away: 1 } },
      { status: 'finished', regTotal: 4, score: { home: 2, away: 2 } },
      { status: 'finished', regTotal: 1, score: { home: 1, away: 0 } },
      { status: 'finished', regTotal: 1, score: { home: 0, away: 1 } },
    ],
  }
  const r = dayResultFromMatches(record)
  assert.equal(r.actualTotal, 9)
  assert.equal(r.maxLine, 23.5)
  assert.equal(r.underOdds, 1.45)
  assert.equal(r.won, true)
  assert.equal(r.complete, true)
})

test('dayResultFromMatches: итог выше линии — ставка проиграла', () => {
  const record = {
    ...DAY_WITH_LINE,
    matches: [
      { status: 'finished', regTotal: 20, score: { home: 10, away: 10 } },
      { status: 'finished', regTotal: 5, score: { home: 3, away: 2 } },
    ],
  }
  const r = dayResultFromMatches(record)
  assert.equal(r.actualTotal, 25)
  assert.equal(r.won, false)
})

test('dayResultFromMatches: без линии Фонбета вердикт не выставляется', () => {
  const record = {
    league: 'КХЛ',
    totals: [],
    matches: [{ status: 'finished', regTotal: 3, score: { home: 2, away: 1 } }],
  }
  const r = dayResultFromMatches(record)
  assert.equal(r.actualTotal, 3)
  assert.equal(r.maxLine, null)
  assert.equal(r.won, null)
})

test('dayResultFromMatches: статус finished без счёта — вердикта нет', () => {
  const record = {
    ...DAY_WITH_LINE,
    matches: [
      { status: 'finished', regTotal: 3, score: { home: 2, away: 1 } },
      { status: 'finished', regTotal: null, score: null },
    ],
  }
  assert.equal(dayResultFromMatches(record), null)
})

test('dayResultFromMatches: regTotal NaN/0 доигранный матч не ломает итог', () => {
  const record = {
    ...DAY_WITH_LINE,
    matches: [
      { status: 'finished', regTotal: NaN, score: { home: 0, away: 0 } },
      { status: 'finished', regTotal: 5, score: { home: 3, away: 2 } },
    ],
  }
  assert.equal(dayResultFromMatches(record), null)
})

test('resultsFromMatches: восстанавливает счета из matches (captured и backfill)', () => {
  const rec = {
    matches: [
      { home: 'А', away: 'Б', score: { home: 3, away: 2 }, outcome: 'REG', regTotal: 5, regScore: { home: 3, away: 2 } },
      { home: 'В', away: 'Г', hs: 1, as: 3, outcome: 'SO' },
    ],
  }
  const r = resultsFromMatches(rec)
  assert.equal(r.length, 2)
  assert.deepEqual(r[0], { home: 'А', away: 'Б', hs: 3, as: 2, outcome: 'REG', regScore: { home: 3, away: 2 }, regTotal: 5 })
  assert.equal(r[1].hs, 1)
  assert.equal(r[1].as, 3)
  // 1:3 в серии буллитов → итог по правилам рынка = 3 (решающий буллит не в счёт).
  assert.equal(r[1].regTotal, 3)
})

// --- Счётчик попыток для не доигранных дней ---
test('canRetryResult: пока попыток мало — пробуем всегда', () => {
  assert.equal(canRetryResult({}), true)
  assert.equal(canRetryResult({ resultAttempts: 0 }), true)
  assert.equal(canRetryResult({ resultAttempts: 4, resultLastTry: new Date().toISOString() }), true)
})

test('canRetryResult: после лимита попыток — ждём «остывания»', () => {
  const now = Date.parse('2026-12-29T12:00:00Z')
  const fresh = { resultAttempts: 5, resultLastTry: '2026-12-29T11:00:00Z' }
  assert.equal(canRetryResult(fresh, now), false, 'час назад — рано пробовать снова')

  const old = { resultAttempts: 5, resultLastTry: '2026-12-28T12:00:00Z' }
  assert.equal(canRetryResult(old, now), true, 'через 12 часов — можно попробовать снова')
})
