// Хранилище накопленных кэфов «тотал игрового дня» (по датам).
// Схема данных версионируется: SCHEMA_VERSION. Каждая запись хранит
//   - ИСТОРИЮ снимков кэфов (снимок добавляется, только если кэфы изменились);
//   - метаданные: createdAt, updatedAt, captured (линия снята нами, а не добрана из API);
//   - line: вычисленные max- и base-линии (стратегия и «тотал по умолчанию»);
//   - result: итог дня, линия ставки и вердикт стратегии (заполняется один раз и хранится).
// Прошедшие дни не перезаписываются новыми коэффициентами.
import { readFile, writeFile, mkdir, copyFile, rename, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { maxTotalBet, baseTotalBet, moscowDate } from './fonbet.mjs'
import { RESULT_RULE, buildResult, resultsFromBackfill } from './dayresult.mjs'

const DATA_DIR =
  process.env.TOTAL_DAY_DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
const DATA_FILE = path.join(DATA_DIR, 'total-day.json')

export const SCHEMA_VERSION = 3

export function keyOf(row) {
  return `${row.league}|${row.date}`
}

/**
 * Оставляет только «живые» дни (сегодня и будущие).
 * Прошедшие дни нельзя перезаписывать новыми коэффициентами — их линия зафиксирована.
 */
export function activeRows(rows, today) {
  return (rows ?? []).filter((r) => r.date >= today)
}

function totalsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  // Порядок линий не важен — сравниваем как множества пар «линия/кэфы».
  const key = (t) => `${t.line}|${t.over}|${t.under}`
  const setB = new Set(b.map(key))
  return a.every((t) => setB.has(key(t)))
}

/** Приводит запись к актуальной схеме: добавляет недостающие поля, ничего не затирая. */
function migrateRecord(rec) {
  // Проект только про ТОТАЛ дня — исходы 1X2 и двойной шанс не храним.
  delete rec.outcome
  delete rec.doubleChance
  if (!rec.createdAt) rec.createdAt = rec.updatedAt ?? rec.start ?? null
  if (rec.captured === undefined) {
    rec.captured = !rec.backfilled && Array.isArray(rec.totals) && rec.totals.length > 0
  }
  // Вычисленные линии: максимальная (стратегия) и базовая (равновесная).
  rec.line = { max: maxTotalBet(rec), base: baseTotalBet(rec) }
  // Записи, у которых снимков нет (например, восстановленные вручную), —
  // получают один снимок из текущих значений, чтобы история была одинаковой.
  if (!rec.snapshots?.length && rec.totals?.length) {
    rec.snapshots = [
      {
        at: rec.updatedAt ?? rec.start ?? null,
        totals: rec.totals,
        outcome: rec.outcome ?? null,
        doubleChance: rec.doubleChance ?? null,
        reconstructed: true,
      },
    ]
  }
  // Результат дня: у backfill-записей счета уже сохранены в matches.
  if (rec.backfilled) {
    // Отдельный массив results был бы дублем matches — храним только result.
    delete rec.results
  }
  // Итоги, посчитанные по старому правилу (без овертайма), помечаем к пересчёту:
  // при следующем обновлении они будут посчитаны заново по правилам рынка.
  if (rec.result && rec.result.rule !== RESULT_RULE) {
    delete rec.result
    delete rec.actualTotal
    rec.resultAttempts = 0
    rec.resultLastTry = null
  }
  if (!rec.result && rec.backfilled) {
    // Считаем результат по сохранённым счетам сразу, по текущему правилу.
    rec.result = buildResult(rec, resultsFromBackfill(rec))
  }
  return rec
}

function migrateStore(parsed) {
  const records = parsed?.records ?? {}
  for (const rec of Object.values(records)) migrateRecord(rec)
  return { version: SCHEMA_VERSION, updatedAt: parsed?.updatedAt ?? null, records }
}

export async function loadStore() {
  let raw
  try {
    raw = await readFile(DATA_FILE, 'utf8')
  } catch {
    return { version: SCHEMA_VERSION, updatedAt: null, records: {} }
  }
  try {
    return migrateStore(JSON.parse(raw))
  } catch (err) {
    // Файл повреждён (обрыв записи). Откладываем его в сторону, чтобы следующая
    // запись не затеряла исходные данные, и продолжаем с пустым хранилищем.
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      await rename(DATA_FILE, path.join(DATA_DIR, `total-day.broken.${stamp}.json`))
      console.error(`Хранилище повреждено, файл отложен как total-day.broken.${stamp}.json: ${err.message}`)
    } catch {
      /* не критично */
    }
    return { version: SCHEMA_VERSION, updatedAt: null, records: {} }
  }
}

export async function saveStore(store) {
  await mkdir(DATA_DIR, { recursive: true })
  const data = {
    version: SCHEMA_VERSION,
    updatedAt: store.updatedAt ?? new Date().toISOString(),
    records: store.records ?? {},
  }
  // Пишем во временный файл и переименовываем — запись атомарна,
  // файл истории не может остаться «наполовину записанным».
  const tmp = DATA_FILE + '.tmp'
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await rename(tmp, DATA_FILE)
}

/**
 * Однократная миграция файла на актуальную схему.
 * Перед перезаписью сохраняет резервную копию старого формата.
 */
export async function migrateStoreFile() {
  let parsed
  try {
    parsed = JSON.parse(await readFile(DATA_FILE, 'utf8'))
  } catch {
    return { migrated: false, backup: null }
  }
  if (parsed?.version === SCHEMA_VERSION) return { migrated: false, backup: null }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = path.join(DATA_DIR, `total-day.v${parsed?.version ?? 1}.${stamp}.bak.json`)
  await mkdir(DATA_DIR, { recursive: true })
  await copyFile(DATA_FILE, backup)
  const migrated = migrateStore(parsed)
  await saveStore(migrated)
  return { migrated: true, backup }
}

/**
 * Этот день уже есть в хранилище?
 * Проверяем по дате, по московской метке дня (у НХЛ API даты по ET, у нас по Москве)
 * и по набору матчей — иначе один игровой день попадёт в историю дважды.
 */
export function isDuplicateDay(records, row) {
  const matchKey = (m) => `${m.home}|${m.away}`
  const known = new Set()
  for (const rec of records) {
    for (const m of rec.matches ?? []) known.add(matchKey(m))
  }
  const rowMatches = (row.matches ?? []).map(matchKey)
  if (rowMatches.length && rowMatches.every((m) => known.has(m))) return true
  if (row.mskDate && records.some((rec) => rec.league === row.league && rec.date === row.mskDate)) {
    return true
  }
  return false
}

/**
 * Ключ записи. Если московская дата уже занята ДРУГИМ игровым дном
 * (у НХЛ дни по ET, у нас по Москве — иногда они совпадают), добавляем id события,
 * чтобы один день не затирал другой.
 */
export function keyFor(store, row) {
  const base = keyOf(row)
  const existing = store.records[base]
  if (!existing) return base
  if (existing.id == null || row.id == null || existing.id === row.id) return base
  return `${base}#${row.id}`
}

/**
 * Вливает свежие записи: добавляет снимок кэфов в историю, не затирая прежние.
 * Прошедшие дни не трогаем вовсе — их линия уже зафиксирована.
 */
export async function upsert(rows, { today = moscowDate() } = {}) {
  const store = await loadStore()
  const now = new Date().toISOString()
  const before = JSON.stringify(store.records)
  for (const row of rows) {
    if (!row?.date || row.date < today) continue // страховка: прошедший день не перезаписываем
    const key = keyFor(store, row)
    const existing = store.records[key]
    // День, в котором все матчи доиграли, — заморожен: линия и итоги больше не меняются.
    if (existing?.result?.complete) continue
    const snapshot = {
      at: now,
      totals: row.totals,
    }
    if (existing) {
      const before = JSON.stringify(existing)
      // История кэфов: добавляем снимок только если кэфы реально изменились.
      const snaps = existing.snapshots ?? []
      const last = snaps[snaps.length - 1]
      if (!last || !totalsEqual(last.totals, row.totals)) snaps.push(snapshot)
      existing.snapshots = snaps
      // Актуальные данные (для live-статуса матчей и показа «сегодня»).
      existing.totals = row.totals
      existing.matches = row.matches
      // Исходы 1X2 и двойной шанс проекту не нужны — вычищаем legacy-поля.
      delete existing.outcome
      delete existing.doubleChance
      existing.matchesCount = row.matchesCount
      existing.start = row.start
      existing.captured = true
      existing.createdAt = existing.createdAt ?? now
      existing.line = { max: maxTotalBet(existing), base: baseTotalBet(existing) }
      // Если ничего не поменялось — не трогаем updatedAt (иначе файл переписывается зря).
      if (JSON.stringify(existing) === before) continue
      existing.updatedAt = now
    } else {
      // Исходы 1X2 и двойной шанс не храним — проект только про тотал дня.
      const { outcome: _o, doubleChance: _d, ...clean } = row
      const record = {
        ...clean,
        createdAt: now,
        updatedAt: now,
        captured: true,
        snapshots: [snapshot],
      }
      record.line = { max: maxTotalBet(record), base: baseTotalBet(record) }
      store.records[key] = record
    }
  }
  // Пишем файл, только если данные действительно изменились:
  // иначе каждые 5 минут во время матчей переписывался бы один и тот же JSON.
  if (JSON.stringify(store.records) === before) return store
  store.updatedAt = now
  await saveStore(store)
  return store
}
