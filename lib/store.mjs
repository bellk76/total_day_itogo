// Хранилище накопленных кэфов «тотал игрового дня» (по датам).
// Каждая запись хранит ИСТОРИЮ снимков кэфов: при каждом обновлении, если кэфы
// изменились, добавляется новый снимок с временем. Прошедшие дни не перезаписываются.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
const DATA_FILE = path.join(DATA_DIR, 'total-day.json')

export function keyOf(row) {
  return `${row.league}|${row.date}`
}

export async function loadStore() {
  try {
    const raw = await readFile(DATA_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return { updatedAt: parsed.updatedAt ?? null, records: parsed.records ?? {} }
  } catch {
    return { updatedAt: null, records: {} }
  }
}

export async function saveStore(store) {
  await mkdir(DATA_DIR, { recursive: true })
  await writeFile(DATA_FILE, JSON.stringify(store, null, 2) + '\n')
}

function totalsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].line !== b[i].line || a[i].over !== b[i].over || a[i].under !== b[i].under) return false
  }
  return true
}

/** Вливает свежие записи: добавляет снимок кэфов в историю, не затирая прежние. */
export async function upsert(rows) {
  const store = await loadStore()
  const now = new Date().toISOString()
  for (const row of rows) {
    const key = keyOf(row)
    const existing = store.records[key]
    const snapshot = {
      at: now,
      totals: row.totals,
      outcome: row.outcome,
      doubleChance: row.doubleChance,
    }
    if (existing) {
      // История кэфов: добавляем снимок только если кэфы реально изменились.
      const snaps = existing.snapshots ?? []
      const last = snaps[snaps.length - 1]
      if (!last || !totalsEqual(last.totals, row.totals)) snaps.push(snapshot)
      existing.snapshots = snaps
      // Актуальные данные (для live-статуса матчей и показа «сегодня»).
      existing.totals = row.totals
      existing.outcome = row.outcome
      existing.doubleChance = row.doubleChance
      existing.matches = row.matches
      existing.matchesCount = row.matchesCount
      existing.start = row.start
      existing.updatedAt = now
    } else {
      store.records[key] = { ...row, snapshots: [snapshot], updatedAt: now }
    }
  }
  store.updatedAt = now
  await saveStore(store)
  return store
}
