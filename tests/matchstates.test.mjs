// Регрессионные тесты сопоставления матчей КХЛ с официальным API и обновления статусов.
// Покрывают инцидент с «Динамо Минск — Лада» (у Фонбета и API КХЛ разные имена клубов).
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchKhlEvent, normalizeKhlName, applyMatchStates } from '../lib/results.mjs'

function khlEvent({ a = 'Динамо Мн', b = 'Лада', score = '3:2', state = 'finished', scores = {} }) {
  return { event: { team_a: { name: a }, team_b: { name: b }, score, game_state_key: state, scores } }
}

function khlRecord(start, matches) {
  return { league: 'КХЛ', date: start.slice(0, 10), start, matches }
}

function mockKhlResponse(payload) {
  globalThis.fetch = async () => ({ ok: true, json: async () => payload })
}

test('normalizeKhlName: применяет алиасы имён', () => {
  assert.equal(normalizeKhlName('Динамо Минск'), 'динамомн')
  assert.equal(normalizeKhlName('Динамо Мн'), 'динамомн')
  assert.equal(normalizeKhlName('Динамо Москва'), 'динамом')
  assert.equal(normalizeKhlName('Динамо М'), 'динамом')
  assert.equal(normalizeKhlName('Торпедо НН'), 'торпедо')
  assert.equal(normalizeKhlName('Локомотив Ярославль'), 'локомотив')
})

test('matchKhlEvent: «Динамо Минск» (Фонбет) сопоставляется с «Динамо Мн» (API КХЛ)', () => {
  const events = [khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '3:2' }).event]
  const m = { home: 'Динамо Минск', away: 'Лада' }
  assert.ok(matchKhlEvent(events, m), 'событие должно найтись через алиас')
})

test('matchKhlEvent: «Динамо М» не приписывается чужой счёт «Динамо Мн»', () => {
  // Раньше префиксное совпадение «Динамо М» ~ «Динамо Мн» давало ложное сопоставление.
  const events = [khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '3:2' }).event]
  assert.equal(matchKhlEvent(events, { home: 'Динамо М', away: 'Лада' }), null)
})

test('matchKhlEvent: неоднозначность (два события) — null, а не «первый попавшийся»', () => {
  const events = [
    khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '3:2' }).event,
    khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '5:4' }).event,
  ]
  assert.equal(matchKhlEvent(events, { home: 'Динамо Минск', away: 'Лада' }), null)
})

test('applyMatchStates: алиас наполняет счёт, итог и исход матча', async () => {
  mockKhlResponse([
    khlEvent({
      a: 'Динамо Мн',
      b: 'Лада',
      score: '3:2',
      scores: { first_period: '2:1', second_period: '0:0', third_period: '1:1' },
    }),
  ])
  const record = khlRecord('2026-12-30T16:30:00.000Z', [
    { home: 'Динамо Минск', away: 'Лада', status: 'upcoming', score: null },
  ])
  await applyMatchStates(record)
  const m = record.matches[0]
  assert.equal(m.status, 'finished')
  assert.deepEqual(m.score, { home: 3, away: 2 })
  assert.equal(m.regTotal, 5)
  assert.equal(m.outcome, 'REG')
})

test('applyMatchStates: статус finished без счёта не затирает и не выдумывает счёт', async () => {
  mockKhlResponse([khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '', state: 'finished' })])
  const record = khlRecord('2026-12-29T16:30:00.000Z', [
    { home: 'Динамо Минск', away: 'Лада', status: 'live', score: { home: 1, away: 0 } },
  ])
  await applyMatchStates(record)
  const m = record.matches[0]
  assert.equal(m.status, 'live', 'без финального счёта матч не должен помечаться завершённым')
  assert.deepEqual(m.score, { home: 1, away: 0 }, 'прежний live-счёт не перезаписан')
})

test('applyMatchStates: upcoming очищает устаревшие счёт/итог', async () => {
  mockKhlResponse([khlEvent({ a: 'Динамо Мн', b: 'Лада', score: '', state: 'not_started' })])
  const record = khlRecord('2026-12-28T16:30:00.000Z', [
    {
      home: 'Динамо Минск',
      away: 'Лада',
      status: 'live',
      score: { home: 1, away: 0 },
      regTotal: 1,
      outcome: 'REG',
    },
  ])
  await applyMatchStates(record)
  const m = record.matches[0]
  assert.equal(m.status, 'upcoming')
  assert.equal(m.score, null)
  assert.equal(m.regTotal, null)
  assert.equal(m.outcome, null)
})
