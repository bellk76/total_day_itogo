// Мини-сервер проекта «Тотал игрового дня» (Фонбет, НХЛ/КХЛ).
// Без зависимостей: раздаёт статику из public/ и JSON-API.
//   GET  /api/total-day — накопленные данные за сегодня/завтра + метаданные
//   GET  /api/history  — история по прошедшим дням
//   GET  /api/stats    — статистика стратегии и банкролл
//   GET  /api/progress — прогресс и расписание обновлений
//   POST /api/refresh   — принудительно перезапросить Фонбет (кнопка «Обновить»)
// При старте данные грузятся сразу, дальше — адаптивно: 5 минут во время матчей,
// 15 минут перед матчами дня, час в остальное время (см. scheduleNext).
import http from 'node:http'
import { readFile, writeFile, appendFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadDailyTotals, moscowDate, maxTotalBet, refreshMatchStatus } from './lib/fonbet.mjs'
import { loadStore, upsert, keyOf, saveStore, migrateStoreFile, activeRows, isDuplicateDay } from './lib/store.mjs'
import { resolveResults, applyMatchStates } from './lib/results.mjs'
import { resolvePastResult, resultsFromBackfill, dayResultFromMatches, canRetryResult } from './lib/dayresult.mjs'
import { computeStats, simulateBankroll, statsByMatchCount } from './lib/stats.mjs'
import { backfill } from './lib/backfill.mjs'

const PORT = Number(process.env.PORT ?? 8787)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const STALE_MS = 60 * 60 * 1000 // час — обычный интервал
const LIVE_MS = 5 * 60 * 1000 // 5 минут, когда идут матчи (нужен свежий live-счёт и вердикт)
// Офлайн-режим: без запросов к Фонбету и API (используется автотестами).
const OFFLINE = process.env.TOTAL_DAY_OFFLINE === '1'

const DATA_DIR =
  process.env.TOTAL_DAY_DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')
const LOG_FILE = path.join(DATA_DIR, 'server.log')

// Простой лог: в консоль и в data/server.log (никогда не роняет сервер).
const LOG_MAX_BYTES = 1024 * 1024 // ~1 МБ
const LOG_KEEP_LINES = 2000

async function trimLog() {
  const st = await stat(LOG_FILE).catch(() => null)
  if (!st || st.size < LOG_MAX_BYTES) return
  const raw = await readFile(LOG_FILE, 'utf8')
  const lines = raw.split('\n')
  await writeFile(LOG_FILE, lines.slice(-LOG_KEEP_LINES).join('\n'), 'utf8')
}

async function log(msg) {
  console.log(msg)
  try {
    await mkdir(DATA_DIR, { recursive: true })
    await appendFile(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`)
    await trimLog()
  } catch {
    /* не критично */
  }
}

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
let nextRefreshAt = null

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
  if (OFFLINE) {
    progress = { ...progress, active: false, percent: 100, step: 'Офлайн-режим: обновление пропущено', finishedAt: new Date().toISOString() }
    refreshing = false
    return
  }
  try {
    const { json, rows } = await loadDailyTotals()
    setProgress(35, 'Линия получена. Сохраняем снимки кэфов…')
    const today = moscowDate()
    const tomorrow = moscowDate(new Date(Date.now() + 86_400_000))
    // Прошедшие дни не трогаем: их кэфы уже зафиксированы и не должны обновляться.
    await upsert(activeRows(rows, today))
    setProgress(55, 'Обновляем статусы матчей…')
    // Обновляем статусы матчей у записей «сегодня/завтра» по текущей выдаче —
    // иначе после старта игр (когда Фонбет убирает «тотал дня») карточка застывает.
    const want = new Set([today, tomorrow])
    const store = await loadStore()
    let changed = false
    for (const rec of Object.values(store.records)) {
      if (want.has(rec.date)) {
        refreshMatchStatus(rec, json)
        // Официальные API знают финальные счёты и статус матча (Фонбет их убирает из выдачи).
        try {
          await applyMatchStates(rec)
        } catch (err) {
          await log(`Не удалось обновить статусы матчей (${rec.league} ${rec.date}): ${err.message}`)
        }
        // Вердикт дня считаем сразу, как доиграл последний матч, — не дожидаясь смены даты.
        if (!rec.result?.complete) {
          const dayResult = dayResultFromMatches(rec)
          if (dayResult) {
            rec.result = dayResult
            rec.actualTotal = dayResult.actualTotal
            // Счета матчей — чтобы день сразу появился в истории с результатами.
            rec.results = (rec.matches ?? []).map((m) => ({
              home: m.home,
              away: m.away,
              hs: m.score?.home ?? null,
              as: m.score?.away ?? null,
              outcome: m.outcome ?? null,
              regTotal: m.regTotal ?? null,
              regScore: m.regScore ?? null,
            }))
          }
        }
        changed = true
      }
    }
    if (changed) await saveStore(store)
    setProgress(72, 'Догружаем результаты прошедших дней…')
    // Автозаполнение прошедших дней (только те даты, которых ещё нет в хранилище).
    await mergeBackfill(await backfill(7))
    setProgress(88, 'Считаем итоги и вердикты стратегии…')
    // Итоги/вердикты прошедших дней считаем один раз и сохраняем в записи.
    await updatePastResults()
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
    const total = Object.keys((await loadStore()).records).length
    await log(`Обновление выполнено: дней в хранилище ${total}`)
  } catch (err) {
    lastError = err.message
    await log(`Ошибка обновления: ${err.message}`)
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
// Пропускаем день, если он уже есть: по дате, по московской метке дня
// (у НХЛ API даты по ET, у нас по Москве) или по набору матчей.
async function mergeBackfill(rows) {
  if (!rows.length) return
  const store = await loadStore()
  let added = 0
  for (const row of rows) {
    const key = keyOf(row)
    if (store.records[key]) continue
    if (isDuplicateDay(Object.values(store.records), row)) continue
    const now = new Date().toISOString()
    const { mskDate, ...rest } = row
    store.records[key] = { ...rest, createdAt: now, updatedAt: now, captured: false }
    added += 1
  }
  if (added > 0) await saveStore(store)
  return added
}

// Считает (и сохраняет) итоги и вердикты стратегии по прошедшим дням.
// День считается один раз: результат кэшируется в записи хранилища.
// Если день не доигрался (перенос матча), попытки ограничены счётчиком,
// чтобы не дёргать API на каждом обновлении.
async function updatePastResults() {
  const store = await loadStore()
  const today = moscowDate()
  let changed = false
  for (const rec of Object.values(store.records)) {
    if (rec.date >= today) continue // только прошедшие дни
    if (rec.result?.complete) continue // уже посчитано
    if (!rec.backfilled && !rec.totals?.length) continue // нет линии и нет результатов
    if (!canRetryResult(rec)) continue // лимит попыток исчерпан — ждём «остывания»
    const res = await resolvePastResult(rec)
    rec.resultLastTry = new Date().toISOString()
    changed = true
    if (!res.error) {
      // Считаем попытку только если API ответил, но день не доигран.
      // Сетевой сбой попытки не «сжигает» — повторим на следующем цикле.
      rec.resultAttempts = (rec.resultAttempts ?? 0) + 1
      if (res.complete) rec.resultAttempts = 0 // посчитано — счётчик сбрасываем
    }
  }
  if (changed) await saveStore(store)
  return changed
}

function todayTomorrow(store) {
  const today = moscowDate()
  // Показываем сегодня, завтра и любые будущие дни, если Фонбет выложил линию заранее.
  // День, в котором доиграли все матчи, — это уже история: убираем его из карточек.
  return activeRows(Object.values(store.records), today)
    .filter((r) => !r.result?.complete)
    .sort((a, b) => String(a.start ?? '').localeCompare(String(b.start ?? '')))
}

async function apiTotalDay() {
  const store = await loadStore()
  return {
    updatedAt: store.updatedAt,
    fetchedAt: lastFetchAt ? new Date(lastFetchAt).toISOString() : null,
    staleMinutes: lastFetchAt ? Math.floor((Date.now() - lastFetchAt) / 60000) : null,
    rows: todayTomorrow(store),
    total: Object.keys(store.records).length,
    refreshing,
    progress,
    error: lastError,
  }
}

async function apiStats() {
  const store = await loadStore()
  const stats = computeStats(store.records)
  return {
    stats,
    byMatchCount: statsByMatchCount(stats.days),
    bankroll: simulateBankroll(store.records),
  }
}

function apiProgress() {
  return {
    refreshing,
    progress,
    lastFetchAt: lastFetchAt || null,
    nextRefreshAt: nextRefreshAt ? new Date(nextRefreshAt).toISOString() : null,
    error: lastError,
  }
}

// История стратегии «тотал меньше максимума» по прошедшим дням.
async function apiHistory() {
  const store = await loadStore()
  const today = moscowDate()
  const out = []
  for (const [key, record] of Object.entries(store.records)) {
    // Прошедшие дни — всегда; сегодняшний день попадает в историю сразу,
    // как только доиграл последний матч (результат уже посчитан).
    const finishedToday = record.date === today && record.result?.complete
    if (record.date > today && !finishedToday) continue
    const bet = maxTotalBet(record) // null, если это backfill-день без линии Фонбета
    let actualTotal = record.result?.actualTotal ?? null
    let won = record.result?.won ?? null
    let complete = record.result?.complete ?? false
    let results = record.results ?? (record.backfilled ? resultsFromBackfill(record).results : [])
    let error = null

    if (!complete && !OFFLINE && canRetryResult(record)) {
      // Сохранённого результата нет (или он неполный) — считаем на лету.
      // Если попытки исчерпаны (перенесённый матч), не ходим в API заново.
      try {
        const r = record.backfilled ? resultsFromBackfill(record) : await resolveResults(record)
        actualTotal = r.actualTotal ?? actualTotal
        complete = !!r.complete
        results = r.results ?? results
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
      baseLine: record.line?.base?.line ?? null,
      captured: record.captured ?? false,
      createdAt: record.createdAt ?? null,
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
      attempts: record.resultAttempts ?? 0,
      lastTry: record.resultLastTry ?? null,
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
  const filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath)
  // Защита от выхода за пределы public/ (path.relative, а не startsWith:
  // иначе проходит соседняя папка, начинающаяся с «public»).
  const rel = path.relative(ROOT, filePath)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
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
  if (url.pathname === '/api/stats' && req.method === 'GET') {
    return json(res, 200, await apiStats())
  }
  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    // 202 Accepted: обновление уходит в фон, клиент следит за прогрессом через /api/progress.
    // Так кнопка не «висит» 20-30 секунд, а прогресс-полоса появляется мгновенно.
    const alreadyRunning = refreshing
    if (!alreadyRunning) {
      refresh().catch((err) => log(`Ошибка фонового обновления: ${err.message}`))
    }
    return json(res, 202, { started: !alreadyRunning, running: true, progress })
  }
  if (url.pathname === '/api/history') {
    return json(res, 200, await apiHistory())
  }
  if (url.pathname.startsWith('/api/')) {
    return json(res, 404, { error: 'Not Found' })
  }
  return serveStatic(req, res)
})

/**
 * Планировщик обновлений: когда идут матчи — раз в 5 минут
 * (нужен свежий live-счёт и вердикт дня), в остальное время — раз в час.
 */
async function scheduleNext() {
  let delay = STALE_MS
  try {
    const store = await loadStore()
    // Live-матч может идти и после полуночи — тогда он в записи «вчерашнего» дня.
    const hasLive = Object.values(store.records).some((r) =>
      (r.matches ?? []).some((m) => m.status === 'live'),
    )
    delay = hasLive ? LIVE_MS : STALE_MS
  } catch {
    delay = STALE_MS
  }
  nextRefreshAt = Date.now() + delay
  setTimeout(async () => {
    await refresh()
    await scheduleNext()
  }, delay)
}

// Сервер работает долго: необработанная ошибка не должна его ронять.
// Пишем в лог и продолжаем работать.
process.on('unhandledRejection', (err) => {
  console.error('Необработанное отклонение промиса:', err)
  log(`Необработанное отклонение промиса: ${err?.message ?? err}`)
})
process.on('uncaughtException', (err) => {
  console.error('Необработанное исключение:', err)
  log(`Необработанное исключение: ${err?.message ?? err}`)
})

// Обновление при старте + периодическое (раз в час).
const migration = await migrateStoreFile()
if (migration.migrated) {
  console.log(`Схема хранилища обновлена до v2, резервная копия: ${path.basename(migration.backup)}`)
}
if (!OFFLINE) {
  await refresh()
  await scheduleNext()
} else {
  await log('Запуск в офлайн-режиме (TOTAL_DAY_OFFLINE=1)')
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // Порт уже занят — значит, сервер уже работает (например, запущен автозапуском).
    log(`Порт ${PORT} уже занят — сервер, похоже, уже запущен. Завершаюсь без ошибки.`)
    process.exit(0)
  }
  log(`Ошибка сервера: ${err.message}`)
  process.exit(1)
})

server.listen(PORT, () => {
  const address = server.address()
  log(`Тотал игрового дня: http://localhost:${address.port}/`)
})
