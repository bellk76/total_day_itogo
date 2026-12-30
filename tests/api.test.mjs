// Интеграционные тесты HTTP-API: сервер поднимается офлайн, на временном хранилище.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDataDir, removeTempDataDir, prepareStore } from './helpers.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Запускает сервер в офлайн-режиме и возвращает { base, stop }. */
async function startServer(dataDir) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', TOTAL_DAY_DATA_DIR: dataDir, TOTAL_DAY_OFFLINE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const base = await new Promise((resolve, reject) => {
    let buf = ''
    const timer = setTimeout(() => reject(new Error('сервер не запустился: ' + buf)), 15000)
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString()
      const m = buf.match(/http:\/\/localhost:(\d+)\//)
      if (m) {
        clearTimeout(timer)
        resolve(`http://localhost:${m[1]}`)
      }
    })
    child.on('error', reject)
  })
  return {
    base,
    stop: () =>
      new Promise((resolve) => {
        child.on('exit', resolve)
        child.kill()
      }),
  }
}

const FUTURE = {
  league: 'НХЛ',
  leagueFull: 'НХЛ. Регулярный сезон',
  date: '2999-01-05',
  start: '2999-01-05T19:00:00.000Z',
  matchesCount: '2 матча',
  matches: [],
  outcome: { home: 1.8, draw: 15, away: 2.2 },
  doubleChance: { homeOrDraw: 1.6, drawOrAway: 1.9 },
  totals: [
    { line: '42.5', over: 1.93, under: 1.77, main: true },
    { line: '45.5', over: 2.55, under: 1.45, main: false },
  ],
  createdAt: '2998-12-01T10:00:00.000Z',
  updatedAt: '2998-12-01T10:00:00.000Z',
  captured: true,
  line: { max: { line: 45.5, over: 2.55, under: 1.45 }, base: { line: 42.5, over: 1.93, under: 1.77 } },
  snapshots: [
    {
      at: '2998-12-01T10:00:00.000Z',
      totals: [
        { line: '42.5', over: 1.93, under: 1.77, main: true },
        { line: '45.5', over: 2.55, under: 1.45, main: false },
      ],
      outcome: { home: 1.8, draw: 15, away: 2.2 },
      doubleChance: { homeOrDraw: 1.6, drawOrAway: 1.9 },
    },
  ],
}

const PAST = {
  league: 'КХЛ',
  leagueFull: 'Фонбет КХЛ. Регулярный сезон',
  date: '2020-01-05',
  matchesCount: '2 матча',
  matches: [
    { home: 'СКА', away: 'Драконы', hs: 3, as: 2, outcome: 'REG' },
    { home: 'Ак Барс', away: 'Лада', hs: 1, as: 3, outcome: 'REG' },
  ],
  actualTotal: 9,
  backfilled: true,
  createdAt: '2026-12-28T19:42:51.147Z',
  updatedAt: '2026-12-28T19:42:51.147Z',
  captured: false,
  line: { max: null, base: null },
  results: [
    { home: 'СКА', away: 'Драконы', hs: 3, as: 2, outcome: 'REG' },
    { home: 'Ак Барс', away: 'Лада', hs: 1, as: 3, outcome: 'REG' },
  ],
  result: {
    actualTotal: 9,
    maxLine: null,
    underOdds: null,
    won: null,
    complete: true,
    resolvedAt: '2026-12-28T19:42:51.147Z',
  },
}

test('API: /api/total-day, /api/history, /api/progress и главная страница', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  await prepareStore(dir, { version: 2, updatedAt: '2026-12-29T15:00:00.000Z', records: { 'НХЛ|2999-01-05': FUTURE, 'КХЛ|2020-01-05': PAST } })

  const server = await startServer(dir)
  t.after(() => server.stop())

  const totalRes = await fetch(`${server.base}/api/total-day`)
  assert.equal(totalRes.status, 200)
  const total = await totalRes.json()
  assert.equal(total.rows.length, 1, 'показан только будущий день')
  assert.equal(total.rows[0].date, '2999-01-05')
  assert.equal(total.rows[0].line.max.line, 45.5)

  const historyRes = await fetch(`${server.base}/api/history`)
  assert.equal(historyRes.status, 200)
  const history = await historyRes.json()
  assert.equal(history.history.length, 1, 'в истории только прошедший день')
  assert.equal(history.history[0].date, '2020-01-05')
  assert.equal(history.history[0].actualTotal, 9)
  assert.equal(history.history[0].results.length, 2)

  const progressRes = await fetch(`${server.base}/api/progress`)
  assert.equal(progressRes.status, 200)
  const progress = await progressRes.json()
  assert.equal(progress.refreshing, false)

  const refreshRes = await fetch(`${server.base}/api/refresh`, { method: 'POST' })
  assert.equal(refreshRes.status, 202, 'обновление запускается в фоне (202 Accepted)')
  const refreshBody = await refreshRes.json()
  assert.equal(typeof refreshBody.started, 'boolean')

  const pageRes = await fetch(`${server.base}/`)
  assert.equal(pageRes.status, 200)
  const html = await pageRes.text()
  assert.ok(html.includes('Тотал игрового дня'), 'страница отдаётся')

  const notFound = await fetch(`${server.base}/api/nope`)
  assert.equal(notFound.status, 404)
})

/** Запрос «сырым» путём — fetch нормализует ../, а сервер получает как есть. */
function rawGet(base, rawPath) {
  const url = new URL(base)
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: url.hostname, port: url.port, path: rawPath, method: 'GET' },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on('error', reject)
    req.end()
  })
}

test('API: защита от выхода за пределы public/', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  await prepareStore(dir, { version: 2, updatedAt: null, records: {} })

  const server = await startServer(dir)
  t.after(() => server.stop())

  assert.equal(await rawGet(server.base, '/app.js'), 200, 'файлы из public отдаются')
  // Настоящий вектор: %2f не нормализуется URL-парсером, но раскрывается при decode.
  assert.equal(await rawGet(server.base, '/..%2fserver.mjs'), 403, 'исходники сервера недоступны')
  assert.equal(await rawGet(server.base, '/..%5cserver.mjs'), 403, 'обратный слэш тоже отсекается')
  assert.equal(await rawGet(server.base, '/..%2fdata/total-day.json'), 403, 'хранилище недоступно')
  const sibling = await rawGet(server.base, '/../publicity/secret.txt')
  assert.notEqual(sibling, 200, 'соседняя папка недоступна')
})
