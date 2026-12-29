// Тесты подсчёта голов в основном времени.
import test from 'node:test'
import assert from 'node:assert/strict'
import { regulationTotal, periodTotal } from '../lib/results.mjs'

test('regulationTotal: основное время — полный счёт', () => {
  assert.equal(regulationTotal(3, 2, 'REG'), 5)
})

test('regulationTotal: ОТ — вычитается решающий гол', () => {
  assert.equal(regulationTotal(4, 3, 'OT'), 6)
})

test('regulationTotal: буллиты — вычитается решающий гол', () => {
  assert.equal(regulationTotal(2, 1, 'SO'), 2)
})

test('regulationTotal: без счёта — null', () => {
  assert.equal(regulationTotal(null, null, 'REG'), null)
  assert.equal(regulationTotal(2, null, 'REG'), null)
})

test('periodTotal: сумма трёх периодов, овертайм и буллиты не в счёт', () => {
  assert.equal(periodTotal('1:1', '2:0', '1:2'), 7)
  assert.equal(periodTotal('0:0', '0:0', '0:0'), 0)
})

test('periodTotal: отсутствующие периоды считаются нулями', () => {
  assert.equal(periodTotal(undefined, undefined, undefined), 0)
  assert.equal(periodTotal('1:1', undefined, '0:1'), 3)
})
