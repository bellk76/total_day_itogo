// CLI: вывести «тотал игрового дня» в консоль (без сервера).
//   node fetch-total-day.mjs            (сегодня + завтра, все лиги)
//   node fetch-total-day.mjs --json     (только JSON)
//   node fetch-total-day.mjs 2026-12-29 (конкретная дата)
//   node fetch-total-day.mjs --nhl / --khl
import { writeFileSync } from 'node:fs'
import { fetchFonbetLine, parseDailyTotals, moscowDate } from './lib/fonbet.mjs'

const args = process.argv.slice(2)
const jsonFlag = args.includes('--json')
const dateArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a))
const leagueFilter =
  args.includes('--nhl') && !args.includes('--khl')
    ? ['НХЛ']
    : args.includes('--khl') && !args.includes('--nhl')
      ? ['КХЛ']
      : null

function fmt(date) {
  return date.toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function render(rows) {
  for (const r of rows) {
    const start = new Date(r.start)
    console.log(`\n=== ${r.league} · тотал игрового дня · ${r.matchesCount} ===`)
    console.log(`Дата: ${r.date} (${fmt(start)} МСК)`)
    console.log(`Исход:    Хозяева ${r.outcome.home} / Ничья ${r.outcome.draw} / Гости ${r.outcome.away}`)
    console.log(`Дв.шанс:  1X ${r.doubleChance.homeOrDraw} / X2 ${r.doubleChance.drawOrAway}`)
    console.log('Тотал голов (Больше / Меньше):')
    for (const t of r.totals) {
      const mark = t.main ? ' *' : ''
      console.log(`  ${String(t.line).padStart(4)}  Б ${t.over}  /  М ${t.under}${mark}`)
    }
    if (r.matches?.length) {
      console.log('Матчи дня:')
      for (const m of r.matches) {
        const t = m.total ? ` · тотал ${m.total.line} (Б ${m.total.over} / М ${m.total.under})` : ''
        console.log(`  ${fmt(new Date(m.start))}  ${m.home} — ${m.away}${t}`)
      }
    }
  }
  if (rows.length === 0) console.log('Нет событий «тотал игрового дня» на выбранные даты.')
}

const json = await fetchFonbetLine()
let rows = parseDailyTotals(json, leagueFilter)

if (dateArg) {
  rows = rows.filter((r) => r.date === dateArg)
} else {
  const want = new Set([moscowDate(), moscowDate(new Date(Date.now() + 86_400_000))])
  rows = rows.filter((r) => want.has(r.date))
}

if (jsonFlag) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  render(rows)
}

writeFileSync(new URL('./total-day.json', import.meta.url), JSON.stringify(rows, null, 2) + '\n')
