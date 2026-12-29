// Тесты разбора линии и расчёта стратегии.
import test from 'node:test'
import assert from 'node:assert/strict'
import { maxTotalBet, baseTotalBet, moscowDate, refreshMatchStatus } from '../lib/fonbet.mjs'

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

// --- Статусы матчей ---
function makeRecord() {
  return {
    matches: [
      // давно начался и исчез из выдачи Фонбета
      { id: 1, home: 'А', away: 'Б', start: '2020-01-01T10:00:00.000Z', status: 'live', score: { home: 2, away: 0 } },
      // идёт прямо сейчас
      { id: 2, home: 'В', away: 'Г', start: '2999-01-01T10:00:00.000Z', status: 'upcoming' },
      // ещё не начался
      { id: 3, home: 'Д', away: 'Е', start: '2999-01-01T14:00:00.000Z', status: 'upcoming' },
    ],
  }
}

const JSON_WITH_LIVE = {
  events: [{ id: 2, level: 1, place: 'live', team1: 'В', team2: 'Г' }],
  eventMiscs: [{ id: 2, score1: 3, score2: 1 }],
  liveEventInfos: [{ eventId: 2, timer: '12:34' }],
}

test('refreshMatchStatus: идёт матч — live со счётом и таймером', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, JSON_WITH_LIVE)
  const m = rec.matches[1]
  assert.equal(m.status, 'live')
  assert.deepEqual(m.score, { home: 3, away: 1 })
  assert.equal(m.timer, '12:34')
})

test('refreshMatchStatus: матч пропал из выдачи, но давно начался — завершён', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, JSON_WITH_LIVE)
  assert.equal(rec.matches[0].status, 'finished', 'статус не должен навсегда оставаться live')
  assert.equal(rec.matches[0].timer, null)
})

test('refreshMatchStatus: матч ещё не начался — upcoming', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, JSON_WITH_LIVE)
  assert.equal(rec.matches[2].status, 'upcoming')
})

test('refreshMatchStatus: live-инфо с finished=true — матч завершён', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, {
    events: [{ id: 2, level: 1, place: 'live', team1: 'В', team2: 'Г' }],
    eventMiscs: [{ id: 2, score1: 5, score2: 2 }],
    liveEventInfos: [{ eventId: 2, timer: '0:00', finished: true }],
  })
  assert.equal(rec.matches[1].status, 'finished')
  assert.deepEqual(rec.matches[1].score, { home: 5, away: 2 })
})

test('refreshMatchStatus: счёт есть, live-инфо нет — матч завершён', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, {
    events: [],
    eventMiscs: [{ id: 3, score1: 4, score2: 1 }],
    liveEventInfos: [],
  })
  assert.equal(rec.matches[2].status, 'finished')
  assert.deepEqual(rec.matches[2].score, { home: 4, away: 1 })
})
