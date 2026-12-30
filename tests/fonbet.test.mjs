// Тесты разбора линии и расчёта стратегии.
import test from 'node:test'
import assert from 'node:assert/strict'
import { maxTotalBet, baseTotalBet, moscowDate, refreshMatchStatus, parseDailyTotals } from '../lib/fonbet.mjs'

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

test('baseTotalBet: при равном выравнивании — нижняя линия (как на сайте Фонбета)', () => {
  // Симметричная лестница: 29.5 (1.72/2.00) и 30.5 (2.00/1.72) — разница одинаковая.
  const bet = baseTotalBet({
    totals: [
      { line: '29.5', over: 1.72, under: 2.0 },
      { line: '30.5', over: 2.0, under: 1.72 },
    ],
  })
  assert.equal(bet.line, 29.5)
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

test('refreshMatchStatus: матч пропал из выдачи без счёта — не выдумываем «завершён»', () => {
  const rec = makeRecord()
  refreshMatchStatus(rec, JSON_WITH_LIVE)
  assert.equal(rec.matches[0].status, 'live', 'без финального счёта статус не должен выдумываться')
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

// --- Разбор «тотала дня» из сырого JSON Фонбета ---
function fakeFonbetJson() {
  const factor = (f, v, pt) => ({ f, v, ...(pt ? { pt } : {}) })
  const start = Math.floor(Date.parse('2026-12-30T16:30:00Z') / 1000)
  return {
    sports: [{ id: 11781, name: 'НХЛ. Регулярный сезон' }],
    events: [
      { id: 10, sportId: 11781, level: 1, team1: 'Хозяева', team2: 'Гости', name: '2 матча', startTime: start, tourEventIds: [11, 12] },
      { id: 11, sportId: 11781, level: 1, team1: 'Авангард', team2: 'Нефтехимик', startTime: start },
      { id: 12, sportId: 11781, level: 1, team1: 'Барыс', team2: 'Динамо', startTime: start },
    ],
    eventMiscs: [],
    liveEventInfos: [],
    customFactors: [
      {
        e: 10,
        factors: [
          factor(921, 1.3),
          factor(922, 13),
          factor(923, 4.4),
          factor(924, 1.17),
          factor(925, 3.2),
          // симметричная лестница: 29.5 (1.72/2.00) и 30.5 (2.00/1.72)
          factor(1696, 1.72, '29.5'),
          factor(1697, 2.0, '29.5'),
          factor(1727, 2.0, '30.5'),
          factor(1728, 1.72, '30.5'),
          factor(1739, 3.3, '33.5'),
          factor(1791, 1.28, '33.5'),
        ],
      },
    ],
  }
}

test('parseDailyTotals: линии отсортированы по возрастанию', () => {
  const rows = parseDailyTotals(fakeFonbetJson(), ['НХЛ'])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].totals.map((t) => t.line), ['29.5', '30.5', '33.5'])
})

test('parseDailyTotals: при равном выравнивании базовая линия — нижняя (как на сайте)', () => {
  const rows = parseDailyTotals(fakeFonbetJson(), ['НХЛ'])
  const main = rows[0].totals.find((t) => t.main)
  assert.equal(main.line, '29.5')
  assert.equal(baseTotalBet(rows[0]).line, 29.5)
})

test('parseDailyTotals: максимальная линия = стратегия', () => {
  const rows = parseDailyTotals(fakeFonbetJson(), ['НХЛ'])
  assert.equal(maxTotalBet(rows[0]).line, 33.5)
})

test('parseDailyTotals: исходы 1X2 и двойной шанс не разбираются (проект про тотал)', () => {
  const rows = parseDailyTotals(fakeFonbetJson(), ['НХЛ'])
  assert.equal(rows[0].outcome, undefined)
  assert.equal(rows[0].doubleChance, undefined)
})
