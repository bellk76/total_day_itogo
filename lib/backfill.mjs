// Автозаполнение истории прошедшими днями из официальных API (NHL и КХЛ).
// Фонбет хранит линии тотала дня только «вперёд», поэтому для прошедших дней
// восстанавливаем сами матчи, счета, исходы и фактический итог — но без линии Фонбета.
import { moscowDate } from './fonbet.mjs'
import { NHL_TEAM, regulationTotal, periodTotal } from './results.mjs'

const NHL_BASE = 'https://api-web.nhle.com/v1'
const KHL_BASE = 'https://khl.api.webcaster.pro/api/khl_mobile'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// Аббревиатура NHL -> русское имя (обратное к NHL_TEAM).
const RU = Object.fromEntries(Object.entries(NHL_TEAM).map(([ru, ab]) => [ab, ru]))

async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

function plural(n, forms) {
  const n10 = n % 10
  const n100 = n % 100
  if (n10 === 1 && n100 !== 11) return forms[0]
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1]
  return forms[2]
}

async function backfillNhl(days) {
  const from = moscowDate(new Date(Date.now() - days * 86_400_000))
  const data = await getJson(`${NHL_BASE}/schedule/${from}`)
  const byDay = new Map()
  for (const week of data?.gameWeek ?? []) {
    for (const g of week.games ?? []) {
      if (g.gameState !== 'OFF') continue
      const hs = g.homeTeam?.score
      const as = g.awayTeam?.score
      if (hs == null || as == null) continue
      if (!byDay.has(week.date)) byDay.set(week.date, [])
      const outcome = g.gameOutcome?.lastPeriodType ?? null
      byDay.get(week.date).push({
        home: RU[g.homeTeam?.abbrev] ?? g.homeTeam?.abbrev,
        away: RU[g.awayTeam?.abbrev] ?? g.awayTeam?.abbrev,
        start: g.startTimeUTC ?? null,
        hs,
        as,
        outcome,
        // Голы в основное время (без решающего гола ОТ/буллитов).
        regTotal: regulationTotal(hs, as, outcome),
      })
    }
  }
  const today = moscowDate()
  return [...byDay.entries()]
    .filter(([day]) => day < today)
    .map(([date, matches]) => {
      // Дату храним как у API (ET), но дополнительно считаем московскую метку дня:
      // по ней сервер поймёт, что такой день уже есть в зафиксированных записях.
      const starts = matches.map((m) => m.start).filter(Boolean).sort()
      const mskDate = starts.length ? moscowDate(new Date(starts[0])) : date
      return {
        league: 'НХЛ',
        leagueFull: 'НХЛ. Регулярный сезон',
        date,
        mskDate,
        matchesCount: `${matches.length} ${plural(matches.length, ['матч', 'матча', 'матчей'])}`,
        matches,
        actualTotal: matches.reduce((s, m) => s + m.regTotal, 0),
        backfilled: true,
      }
    })
}

async function backfillKhl(days) {
  const from = Math.floor((Date.now() - days * 86_400_000) / 1000)
  const to = Math.floor(Date.now() / 1000)
  const url =
    `${KHL_BASE}/events_v2.json?q[start_at_gt_time_from_unixtime]=${from}` +
    `&q[start_at_lt_time_from_unixtime]=${to}&locale=ru`
  const arr = await getJson(url)
  const byDay = new Map()
  for (const x of Array.isArray(arr) ? arr : []) {
    const ev = x?.event
    if (!ev) continue
    if (!/finish|final|ended|complete/.test(ev.game_state_key ?? '')) continue
    const [hs, as] = String(ev.score ?? '').split(':').map(Number)
    if (!Number.isFinite(hs) || !Number.isFinite(as)) continue
    const day = moscowDate(new Date(ev.start_at))
    if (!byDay.has(day)) byDay.set(day, [])
    const s = ev.scores ?? {}
    // Голы в основное время: сумма трёх периодов.
    const hasPeriods = [s.first_period, s.second_period, s.third_period].some((x) => typeof x === 'string')
    const outcome = s.bullitt ? 'SO' : s.overtime ? 'OT' : 'REG'
    const regTotal = hasPeriods
      ? periodTotal(s.first_period, s.second_period, s.third_period, s.overtime)
      : regulationTotal(hs, as, outcome)
    byDay.get(day).push({
      home: ev.team_a?.name,
      away: ev.team_b?.name,
      hs,
      as,
      outcome,
      regTotal,
    })
  }
  const today = moscowDate()
  return [...byDay.entries()]
    .filter(([day]) => day < today)
    .map(([date, matches]) => ({
      league: 'КХЛ',
      leagueFull: 'Фонбет КХЛ. Регулярный сезон',
      date,
      matchesCount: `${matches.length} ${plural(matches.length, ['матч', 'матча', 'матчей'])}`,
      matches,
      actualTotal: matches.reduce((s, m) => s + m.regTotal, 0),
      backfilled: true,
    }))
}

/** Возвращает записи прошедших дней (без линии Фонбета) для обеих лиг. */
export async function backfill(days = 7) {
  const rows = []
  try {
    rows.push(...(await backfillNhl(days)))
  } catch {
    /* нет данных NHL — пропускаем */
  }
  try {
    rows.push(...(await backfillKhl(days)))
  } catch {
    /* нет данных КХЛ — пропускаем */
  }
  return rows
}
