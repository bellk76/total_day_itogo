// Тесты подсчёта голов в основном времени.
import test from 'node:test'
import assert from 'node:assert/strict'
import { regulationTotal, periodTotal, nhlState, khlState } from '../lib/results.mjs'

test('regulationTotal: овертайм учитывается (по правилам рынка тотала)', () => {
  // 4:3 в ОТ — решающий гол ОТ входит в тотал.
  assert.equal(regulationTotal(4, 3, 'OT'), 7)
})

test('regulationTotal: серия буллитов — решающий гол вычитается', () => {
  assert.equal(regulationTotal(2, 1, 'SO'), 2)
})

test('regulationTotal: основное время — полный счёт', () => {
  assert.equal(regulationTotal(3, 2, 'REG'), 5)
})

test('regulationTotal: без счёта — null', () => {
  assert.equal(regulationTotal(null, null, 'REG'), null)
  assert.equal(regulationTotal(2, null, 'REG'), null)
})

test('periodTotal: сумма трёх периодов, овертайм и буллиты не в счёт', () => {
  assert.equal(periodTotal('1:1', '2:0', '1:2'), 7)
  assert.equal(periodTotal('0:0', '0:0', '0:0'), 0)
})

test('periodTotal: голы овертайма учитываются', () => {
  // Регуляр 1:1 (2 гола) + ОТ 1:0 = 3
  assert.equal(periodTotal('0:0', '1:0', '0:1', '1:0'), 3)
})

test('periodTotal: отсутствующие периоды считаются нулями', () => {
  assert.equal(periodTotal(undefined, undefined, undefined), 0)
  assert.equal(periodTotal('1:1', undefined, '0:1'), 3)
})

test('nhlState: OFF — завершён, LIVE — идёт, FUT — ещё нет', () => {
  assert.equal(nhlState('OFF'), 'finished')
  assert.equal(nhlState('LIVE'), 'live')
  assert.equal(nhlState('FUT'), 'upcoming')
  assert.equal(nhlState(undefined), 'upcoming')
})

test('khlState: finished/in_progress из game_state_key', () => {
  assert.equal(khlState('finished'), 'finished')
  assert.equal(khlState('game_finished'), 'finished')
  assert.equal(khlState('in_progress'), 'live')
  assert.equal(khlState('not_started'), 'upcoming')
  assert.equal(khlState(undefined), 'upcoming')
})
