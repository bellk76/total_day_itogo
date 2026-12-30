// Тесты хранилища: снимки коэффициентов, метаданные, миграция схемы.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { makeTempDataDir, removeTempDataDir, prepareStore, importStore } from './helpers.mjs'
import { isDuplicateDay, keyFor } from '../lib/store.mjs'

test('isDuplicateDay: тот же набор матчей — дубль', () => {
  const records = [
    { league: 'НХЛ', date: '2026-12-30', matches: [{ home: 'Авангард', away: 'Нефтехимик' }] },
  ]
  const row = {
    league: 'НХЛ',
    date: '2026-12-29',
    matches: [{ home: 'Авангард', away: 'Нефтехимик' }],
  }
  assert.equal(isDuplicateDay(records, row), true)
})

test('isDuplicateDay: московская метка дня уже есть — дубль', () => {
  const records = [{ league: 'НХЛ', date: '2026-12-30', matches: [] }]
  const row = { league: 'НХЛ', date: '2026-12-29', mskDate: '2026-12-30', matches: [] }
  assert.equal(isDuplicateDay(records, row), true)
})

test('isDuplicateDay: другой день — не дубль', () => {
  const records = [{ league: 'НХЛ', date: '2026-12-30', matches: [{ home: 'A', away: 'B' }] }]
  const row = { league: 'НХЛ', date: '2026-12-29', mskDate: '2026-12-29', matches: [{ home: 'C', away: 'D' }] }
  assert.equal(isDuplicateDay(records, row), false)
})

test('keyFor: разные дни на одну московскую дату не затирают друг друга', () => {
  const store = { records: { 'НХЛ|2026-12-27': { id: 111, league: 'НХЛ', date: '2026-12-27' } } }
  const same = { id: 111, league: 'НХЛ', date: '2026-12-27' }
  const other = { id: 222, league: 'НХЛ', date: '2026-12-27' }
  assert.equal(keyFor(store, same), 'НХЛ|2026-12-27', 'тот же день — тот же ключ')
  assert.equal(keyFor(store, other), 'НХЛ|2026-12-27#222', 'другой день — отдельный ключ')
})

function row(date, over = 1.77, under = 1.93, line = '20.5') {
  return {
    league: 'КХЛ',
    leagueFull: 'Фонбет КХЛ. Регулярный сезон',
    date,
    start: `${date}T13:30:00.000Z`,
    matchesCount: '4 матча',
    matches: [],
    outcome: { home: 1.4, draw: 10, away: 3.75 },
    doubleChance: { homeOrDraw: 1.23, drawOrAway: 2.75 },
    totals: [
      { line: '20.5', over, under, main: true },
      { line: '23.5', over: 3.2, under: 1.3, main: false },
    ],
  }
}

test('upsert: новая запись получает метаданные и первый снимок', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { upsert, loadStore } = await importStore(dir)

  await upsert([row('2999-01-01')])
  const store = await loadStore()
  const rec = store.records['КХЛ|2999-01-01']

  assert.ok(rec, 'запись создана')
  assert.equal(rec.captured, true)
  assert.ok(rec.createdAt, 'есть createdAt')
  assert.equal(rec.snapshots.length, 1)
  assert.equal(rec.line.max.line, 23.5)
  assert.equal(rec.line.base.line, 20.5)
  // Проект про ТОТАЛ дня — исходы 1X2 и двойной шанс не храним.
  assert.equal(rec.outcome, undefined)
  assert.equal(rec.doubleChance, undefined)
  assert.equal(rec.snapshots[0].outcome, undefined)
})

test('upsert: снимок добавляется только при изменении коэффициентов', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { upsert, loadStore } = await importStore(dir)

  await upsert([row('2999-01-02')])
  await upsert([row('2999-01-02')]) // те же кэфы
  let rec = (await loadStore()).records['КХЛ|2999-01-02']
  assert.equal(rec.snapshots.length, 1, 'повтор с теми же кэфами не добавляет снимок')
  const createdAt = rec.createdAt

  await upsert([row('2999-01-02', 1.85, 1.85)]) // кэфы изменились
  rec = (await loadStore()).records['КХЛ|2999-01-02']
  assert.equal(rec.snapshots.length, 2, 'изменение кэфов добавляет снимок')
  assert.equal(rec.createdAt, createdAt, 'createdAt не переписывается')
})

test('upsert: прошедший день не перезаписывается (линия зафиксирована)', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { upsert, loadStore } = await importStore(dir)

  const past = row('2020-05-05')
  await upsert([past])
  assert.equal((await loadStore()).records['КХЛ|2020-05-05'], undefined, 'прошедший день не пишется')

  // Даже если передать прошедший день — он не должен попасть в хранилище.
  await upsert([past])
  const store = await loadStore()
  assert.equal(store.records['КХЛ|2020-05-05'], undefined)
})

test('upsert: доигранный день заморожен (линия и итоги не меняются)', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { upsert, loadStore, saveStore } = await importStore(dir)

  await upsert([row('2999-02-01')])
  // Помечаем день доигранным (как это делает сервер, когда доиграл последний матч).
  const store = await loadStore()
  store.records['КХЛ|2999-02-01'].result = {
    actualTotal: 10,
    maxLine: 23.5,
    underOdds: 1.3,
    won: true,
    complete: true,
    rule: 'reg+ot',
    resolvedAt: new Date().toISOString(),
  }
  await saveStore(store)

  await upsert([row('2999-02-01', 9.99, 9.99)]) // новые кэфы — игнорируем

  const after = (await loadStore()).records['КХЛ|2999-02-01']
  assert.equal(after.result.actualTotal, 10, 'итог не перезаписан')
  assert.equal(after.totals[0].over, 1.77, 'кэфы не перезаписаны')
  assert.equal(after.snapshots.length, 1, 'новый снимок не добавлен')
})

test('upsert: если ничего не изменилось, файл не переписывается', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { upsert, loadStore } = await importStore(dir)

  await upsert([row('2999-03-01')])
  const first = await loadStore()
  const updatedAt = first.updatedAt

  await new Promise((r) => setTimeout(r, 20))
  await upsert([row('2999-03-01')]) // те же данные
  const second = await loadStore()
  assert.equal(second.updatedAt, updatedAt, 'updatedAt не изменился — запись не было')
})

test('activeRows: прошедшие дни отсекаются, будущие остаются', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { activeRows } = await importStore(dir)
  const rows = [row('2026-12-28'), row('2026-12-29'), row('2026-12-30')]
  assert.deepEqual(
    activeRows(rows, '2026-12-29').map((r) => r.date),
    ['2026-12-29', '2026-12-30'],
  )
})

test('миграция v1 -> v2: добавляет метаданные, line и result, не теряя кэфы', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))

  const legacy = {
    updatedAt: '2026-12-28T20:00:00.000Z',
    records: {
      'НХЛ|2026-12-28': {
        league: 'НХЛ',
        leagueFull: 'НХЛ. Регулярный сезон',
        date: '2026-12-28',
        start: '2026-12-28T19:00:00.000Z',
        matchesCount: '7 матчей',
        matches: [{ home: 'Миннесота', away: 'Вегас' }],
        outcome: { home: 1.8, draw: 15, away: 2.2 },
        doubleChance: { homeOrDraw: 1.6, drawOrAway: 1.9 },
        totals: [
          { line: '42.5', over: 1.93, under: 1.77, main: true },
          { line: '45.5', over: 2.55, under: 1.45, main: false },
        ],
        updatedAt: '2026-12-28T19:48:20.547Z',
      },
      'КХЛ|2026-12-27': {
        league: 'КХЛ',
        leagueFull: 'Фонбет КХЛ. Регулярный сезон',
        date: '2026-12-27',
        matchesCount: '3 матча',
        matches: [
          { home: 'СКА', away: 'Драконы', hs: 3, as: 2, outcome: 'REG' },
          { home: 'Ак Барс', away: 'Лада', hs: 1, as: 3, outcome: 'REG' },
          { home: 'Динамо М', away: 'Торпедо', hs: 2, as: 2, outcome: 'OT' },
        ],
        actualTotal: 12,
        backfilled: true,
        updatedAt: '2026-12-28T19:42:51.147Z',
      },
    },
  }
  await prepareStore(dir, legacy)

  const { loadStore, migrateStoreFile, SCHEMA_VERSION } = await importStore(dir)
  const store = await loadStore()

  assert.equal(store.version, SCHEMA_VERSION)

  const captured = store.records['НХЛ|2026-12-28']
  assert.equal(captured.captured, true, 'день с линией — captured')
  assert.equal(captured.createdAt, '2026-12-28T19:48:20.547Z')
  assert.equal(captured.line.max.line, 45.5)
  assert.equal(captured.line.base.line, 42.5)
  assert.equal(captured.snapshots.length, 1, 'восстановленный снимок создан')
  assert.equal(captured.snapshots[0].reconstructed, true)

  const back = store.records['КХЛ|2026-12-27']
  assert.equal(back.captured, false, 'backfill-день — не captured')
  // Итог по правилам рынка: 3:2 + 1:3 + 2:2 (ОТ) = 5 + 4 + 4 = 13
  assert.equal(back.result.actualTotal, 13)
  assert.equal(back.result.rule, 'reg+ot')
  assert.equal(back.result.maxLine, null, 'линии не было — вердикт не выставляется')
  assert.equal(back.result.won, null)
  assert.equal(back.result.complete, true)
  assert.equal(back.results, undefined, 'results не дублируют matches')

  // Миграция файла: бэкап старого формата + запись в новой схеме.
  const migration = await migrateStoreFile()
  assert.equal(migration.migrated, true)
  const backup = await readFile(path.join(dir, path.basename(migration.backup)), 'utf8')
  assert.equal(JSON.parse(backup).version, undefined, 'бэкап — старый формат')
  const saved = JSON.parse(await readFile(path.join(dir, 'total-day.json'), 'utf8'))
  assert.equal(saved.version, SCHEMA_VERSION)
  assert.equal(saved.records['НХЛ|2026-12-28'].totals.length, 2, 'кэфы не потеряны')
})

test('loadStore: повреждённый файл откладывается в сторону, а не затирается', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  await prepareStore(dir, { version: 2, updatedAt: null, records: {} })
  await writeFile(path.join(dir, 'total-day.json'), '{ это не json', 'utf8')

  const { loadStore } = await importStore(dir)
  const store = await loadStore()
  assert.deepEqual(store.records, {}, 'приложение не падает и продолжает с пустым хранилищем')

  const files = await readdir(dir)
  assert.ok(
    files.some((f) => f.startsWith('total-day.broken.')),
    'исходный файл отложен, а не перезаписан следующей записью',
  )
})

test('saveStore: запись атомарна (временный файл не остаётся)', async (t) => {
  const dir = await makeTempDataDir()
  t.after(() => removeTempDataDir(dir))
  const { saveStore, loadStore } = await importStore(dir)
  await saveStore({ updatedAt: '2026-12-29T00:00:00.000Z', records: { 'КХЛ|2026-12-29': { league: 'КХЛ', date: '2026-12-29' } } })
  const files = await readdir(dir)
  assert.equal(files.filter((f) => f.endsWith('.tmp')).length, 0, 'временных файлов не осталось')
  assert.ok(files.includes('total-day.json'))
  const store = await loadStore()
  assert.ok(store.records['КХЛ|2026-12-29'])
})
