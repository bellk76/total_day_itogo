// Мини-сервер проекта «Тотал игрового дня» (Фонбет, НХЛ/КХЛ).
// Без зависимостей: раздаёт статику из public/ и JSON-API.
//   GET  /api/total-day — накопленные данные за сегодня/завтра + метаданные
//   POST /api/refresh   — принудительно перезапросить Фонбет (кнопка «Обновить»)
// При старте данные грузятся сразу, дальше — раз в час (STALE_MS).
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadDailyTotals, moscowDate, maxTotalBet, refreshMatchStatus } from './lib/fonbet.mjs'
import { loadStore, upsert, keyOf, saveStore } from './lib/store.mjs'
import { resolveResults } from './lib/results.mjs'
import { backfill } from './lib/backfill.mjs'

const PORT = Number(process.env.PORT ?? 8787)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const STALE_MS = 60 * 60 * 1000 // час

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

let refreshing = false
let lastError = null
let lastFetchAt = 0

// Прогресс обновления: показывается в интерфейсе, пока идёт запрос к Фонбету и API.
let progress = {
  active: false,
  percent: 0,
  step: '',
  error: null,
  startedAt: null,
  finishedAt: null,
}

function setProgress(percent, step) {
  progress = { ...progress, active: true, percent, step, error: null }
}

async function refresh() {
  if (refreshing) return
  refreshing = true
  progress = {
    active: true,
    percent: 2,
    step: 'Запрашиваем линию Фонбета…',
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  }
  try {
    const { json, rows } = await loadDailyTotals()
    setProgress(35, 'Линия получена. Сохраняем снимки кэфов…')
    const today = moscowDate()
    const tomorrow = moscowDate(new Date(Date.now() + 86_400_000))
    // Прошедшие дни не трогаем: их кэфы уже зафиксированы и не должны обновляться.
    await upsert(rows.filter((r) => r.date >= today))
    setProgress(55, 'Обновляем статусы матчей…')
    // Обновляем статусы матчей у записей «сегодня/завтра» по текущей выдаче —
    // иначе после старта игр (когда Фонбет убирает «тотал дня») карточка застывает.
    const want = new Set([today, tomorrow])
    const store = await loadStore()
    let changed = false
    for (const rec of Object.values(store.records)) {
      if (want.has(rec.date)) {
        refreshMatchStatus(rec, json)
        changed = true
      }
    }
    if (changed) await saveStore(store)
    setProgress(72, 'Догружаем результаты прошедших дней…')
    // Автозаполнение прошедших дней (только те даты, которых ещё нет в хранилище).
    await mergeBackfill(await backfill(7))
    setProgress(95, 'Сохраняем данные…')
    lastFetchAt = Date.now()
    lastError = null
    progress = {
      ...progress,
      active: false,
      percent: 100,
      step: 'Готово',
      finishedAt: new Date().toISOString(),
    }
  } catch (err) {
    lastError = err.message
    progress = {
      ...progress,
      active: false,
      step: 'Ошибка обновления: ' + err.message,
      error: err.message,
      finishedAt: new Date().toISOString(),
    }
  } finally {
    refreshing = false
  }
}

// Добавляет прошедшие дни из API, не трогая уже сохранённые записи (с линиями).
async function mergeBackfill(rows) {
  if (!rows.length) return
  const store = await loadStore()
  let added = 0
  for (const row of rows) {
    const key = keyOf(row)
    if (store.records[key]) continue
    store.records[key] = { ...row, updatedAt: new Date().toISOString() }
    added += 1
  }
  if (added > 0) await saveStore(store)
  return added
}

function todayTomorrow(store) {
  const today = moscowDate()
  // Показываем сегодня, завтра и любые будущие дни, если Фонбет выложил линию заранее.
  return Object.values(store.records)
    .filter((r) => r.date >= today)
    .sort((a, b) => a.start.localeCompare(b.start))
}

async function apiTotalDay() {
  const store = await loadStore()
  return {
    updatedAt: store.updatedAt,
    rows: todayTomorrow(store),
    total: Object.keys(store.records).length,
    refreshing,
    progress,
    error: lastError,
  }
}

function apiProgress() {
  return {
    refreshing,
    progress,
    lastFetchAt: lastFetchAt || null,
    error: lastError,
  }
}

// История стратегии «тотал меньше максимума» по прошедшим дням.
async function apiHistory() {
  const store = await loadStore()
  const today = moscowDate()
  const out = []
  for (const [key, record] of Object.entries(store.records)) {
    if (record.date >= today) continue // только прошедшие дни
    const bet = maxTotalBet(record) // null, если это backfill-день без линии Фонбета
    let actualTotal = null
    let won = null
    let complete = false
    let error = null
    let results = []

    if (record.backfilled) {
      // Счета уже лежат в matches (получены при автозаполнении).
      results = record.matches.map((m) => ({
        home: m.home,
        away: m.away,
        hs: m.hs,
        as: m.as,
        outcome: m.outcome ?? null,
      }))
      complete = results.every((r) => r.hs != null && r.as != null)
      actualTotal = record.actualTotal ?? null // уже сумма голов основного времени
    } else {
      try {
        const r = await resolveResults(record)
        actualTotal = r.actualTotal
        complete = r.complete
        results = r.results ?? []
        if (bet && complete && actualTotal != null) won = actualTotal < bet.line
      } catch (e) {
        error = e.message
      }
    }

    out.push({
      league: record.league,
      date: record.date,
      matches: record.matches?.length ?? 0,
      maxLine: bet?.line ?? null,
      underOdds: bet?.under ?? null,
      snapshots:
        record.snapshots ??
        (record.totals?.length
          ? [{ at: record.updatedAt ?? record.start, totals: record.totals, outcome: record.outcome, doubleChance: record.doubleChance }]
          : null),
      totals: record.totals ?? null,
      actualTotal,
      won,
      complete,
      results,
      backfilled: record.backfilled ?? false,
      error,
    })
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return { history: out }
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(obj))
}

async function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  let filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath)
  // Защита от выхода за пределы public/
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  try {
    const data = await readFile(filePath)
    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404 Not Found')
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/api/total-day' && req.method === 'GET') {
    return json(res, 200, await apiTotalDay())
  }
  if (url.pathname === '/api/progress' && req.method === 'GET') {
    return json(res, 200, apiProgress())
  }
  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    await refresh()
    return json(res, 200, await apiTotalDay())
  }
  if (url.pathname === '/api/history') {
    return json(res, 200, await apiHistory())
  }
  if (url.pathname.startsWith('/api/')) {
    return json(res, 404, { error: 'Not Found' })
  }
  return serveStatic(req, res)
})

// Обновление при старте + периодическое (раз в час).
await refresh()
setInterval(refresh, STALE_MS)

server.listen(PORT, () => {
  console.log(`Тотал игрового дня: http://localhost:${PORT}/`)
})
