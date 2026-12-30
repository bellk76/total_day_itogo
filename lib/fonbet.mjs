// Загрузка и разбор «тотала игрового дня» Фонбета (НХЛ, КХЛ).
// Источник — неофициальный JSON Фонбета (тот же, что грузит веб-приложение fon.bet).
// Официального API нет; эндпоинт может смениться — задаётся переменной окружения.
const BASE = process.env.FONBET_BASE ?? 'https://line-lb51.bk6bba-resources.com'

// Сегменты хоккея в каталоге Фонбета: id -> короткое имя.
export const LEAGUES = [
  { id: 11781, name: 'НХЛ' }, // «НХЛ. Регулярный сезон»
  { id: 13283, name: 'КХЛ' }, // «Фонбет КХЛ. Регулярный сезон»
]

// factor-id пар «Больше / Меньше» для рынка «Тотал голов» (одинаковы для всех лиг хоккея).
// Линию берём из поля pt (у каждой лиги своя: НХЛ ~40, КХЛ ~20).
export const TOTAL_PAIRS = [
  [1696, 1697],
  [1727, 1728],
  [1730, 1731],
  [930, 931], // основной тотал (около равновесного кэфа)
  [1733, 1734],
  [1736, 1737],
  [1739, 1791],
]

// Тотал обычного матча (не «тотала дня») — полный набор линий, включая доп. тоталы.
export const MATCH_TOTAL_PAIRS = [
  [1696, 1697],
  [1727, 1728],
  [1730, 1731],
  [1733, 1734],
  [930, 931],
  [1736, 1737],
  [1739, 1791],
  [1793, 1794],
  [1796, 1797],
  [1799, 1800],
  [1802, 1803],
]

/** Базовый тотал матча — линия с наиболее близкими кэфами Больше/Меньше. */
function matchBaseTotal(mf) {
  let best = null
  let bestDiff = Infinity
  for (const [over, under] of MATCH_TOTAL_PAIRS) {
    const of = mf.get(over)
    const uf = mf.get(under)
    if (!of || !uf) continue
    const diff = Math.abs(of.v - uf.v)
    if (diff < bestDiff) {
      bestDiff = diff
      best = { line: of.pt, over: of.v, under: uf.v }
    }
  }
  return best
}

export async function fetchFonbetLine() {
  const url = `${BASE}/events/listBase?scopeMarket=1600&lang=ru`
  // Таймаут обязателен: без него «висящий» ответ Фонбета навсегда остановит обновления
  // (refresh() не завершится, и все следующие вызовы будут отсекаться флагом refreshing).
  const res = await fetch(url, {
    headers: { 'Accept-Encoding': 'gzip' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} на ${url}`)
  return res.json()
}

/** Текущая дата в часовом поясе Москвы (формат YYYY-MM-DD). */
export function moscowDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

/** Разбирает спецсобытия «тотал игрового дня» из сырого JSON Фонбета. */
export function parseDailyTotals(json, leagueFilter = null) {
  // Индекс кэфов по id события: eventId -> Map(factorId -> { v, pt })
  const factors = new Map()
  for (const cf of json.customFactors) {
    factors.set(cf.e, new Map(cf.factors.map((f) => [f.f, f])))
  }
  const sportNames = new Map(json.sports.map((s) => [s.id, s.name]))
  const eventsById = new Map(json.events.map((e) => [e.id, e]))
  const miscById = new Map((json.eventMiscs ?? []).map((m) => [m.id, m]))
  const liveById = new Map((json.liveEventInfos ?? []).map((l) => [l.eventId, l]))
  const leagues = LEAGUES.filter((l) => !leagueFilter || leagueFilter.includes(l.name))

  const out = []
  for (const league of leagues) {
    const daily = json.events.filter(
      (e) => e.sportId === league.id && e.level === 1 && e.team1 === 'Хозяева' && e.team2 === 'Гости',
    )
    for (const ev of daily) {
      const f = factors.get(ev.id)
      if (!f) continue
      // Линии по возрастанию — так же, как их показывает сайт Фонбета.
      const totals = TOTAL_PAIRS.map(([over, under]) => {
        const of = f.get(over)
        const uf = f.get(under)
        if (!of || !uf) return null
        return { line: of.pt, over: of.v, under: uf.v }
      })
        .filter(Boolean)
        .sort((a, b) => Number(a.line) - Number(b.line))

      // «Основной» тотал — тот, где кэфы Больше/Меньше ближе всего друг к другу.
      // При равенстве выбираем нижнюю линию (так же, как сайт Фонбета).
      let main = 0
      let mainDiff = Number.POSITIVE_INFINITY
      totals.forEach((t, i) => {
        const diff = Math.abs(t.over - t.under)
        if (diff < mainDiff) {
          mainDiff = diff
          main = i
        }
      })
      totals.forEach((t, i) => (t.main = i === main))

      const start = new Date(ev.startTime * 1000)

      // Матчи, из которых складывается тотал дня (связка через tourEventIds).
      const matches = (ev.tourEventIds ?? []).map((id) => {
        const m = eventsById.get(Number(id))
        if (!m) return null
        const mf = factors.get(m.id)
        const total = mf ? matchBaseTotal(mf) : null
        const misc = miscById.get(m.id)
        const live = liveById.get(m.id)
        const isLive = m.place === 'live' || Boolean(misc) || Boolean(live)
        return {
          id: m.id,
          home: m.team1,
          away: m.team2,
          start: new Date(m.startTime * 1000).toISOString(),
          total,
          status: isLive ? 'live' : 'upcoming',
          score: misc ? { home: misc.score1, away: misc.score2 } : null,
          timer: live?.timer ?? null,
        }
      }).filter(Boolean)

      out.push({
        id: ev.id,
        league: league.name,
        leagueFull: sportNames.get(league.id) ?? league.name,
        date: moscowDate(start),
        start: start.toISOString(),
        matchesCount: ev.name,
        matches,
        // Исходы 1/X/2 и двойной шанс дня нам не нужны: проект про ТОТАЛ дня
        // и стратегию «тотал меньше максимума».
        totals,
      })
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/**
 * Ставка «тотал меньше максимума»: берём самую высокую линию тотала и кэф «меньше».
 * Возвращает { line, over, under } или null.
 */
export function maxTotalBet(record) {
  let best = null
  for (const t of record?.totals ?? []) {
    const line = Number(t.line)
    if (Number.isFinite(line) && (!best || line > best.line)) {
      best = { line, over: t.over, under: t.under }
    }
  }
  return best
}

/**
 * Базовый (равновесный) тотал: линия, где кэфы «Больше»/«Меньше» ближе всего друг к другу
 * (в выдаче Фонбета такая линия помечена как main).
 * Возвращает { line, over, under } или null.
 */
export function baseTotalBet(record) {
  const totals = record?.totals ?? []
  const marked = totals.find((t) => t.main)
  const pool = marked ? [marked] : totals
  let best = null
  let bestDiff = Infinity
  for (const t of pool) {
    const over = Number(t.over)
    const under = Number(t.under)
    if (!Number.isFinite(over) || !Number.isFinite(under)) continue
    const diff = Math.abs(over - under)
    if (diff < bestDiff) {
      bestDiff = diff
      best = { line: Number(t.line), over: t.over, under: t.under }
    }
  }
  return best
}

/**
 * Обновляет статусы/счета матчей записи по текущей выдаче Фонбета.
 * Нужно, потому что после старта игр Фонбет убирает «тотал дня» из линии,
 * но сами матчи (live) остаются — так карточка «сегодня» показывает live-счёт.
 */
export function refreshMatchStatus(record, json) {
  const misc = new Map((json.eventMiscs ?? []).map((m) => [m.id, m]))
  const live = new Map((json.liveEventInfos ?? []).map((l) => [l.eventId, l]))
  // Ищем матч по id (сначала — по событиям из events) и по паре имён как запасной вариант.
  const byId = new Map((json.events ?? []).map((e) => [e.id, e]))
  const byName = new Map()
  for (const e of json.events ?? []) {
    if (e.level === 1) byName.set(`${e.team1}|${e.team2}`, e)
  }

  for (const m of record.matches ?? []) {
    const e = byId.get(m.id) ?? byName.get(`${m.home}|${m.away}`)
    const mi = misc.get(m.id)
    const li = live.get(m.id)

    if (li) {
      // Есть live-инфо: статус по полю finished, счёт — из eventMiscs (если есть).
      // Без счёта не помечаем «завершён» — иначе статус «finished» появится без итога.
      m.timer = li.timer ?? null
      if (mi) {
        m.status = li.finished ? 'finished' : 'live'
        m.score = { home: mi.score1, away: mi.score2 }
      } else {
        m.status = 'live'
      }
      continue
    }
    if (mi) {
      // Счёт есть, live-инфо уже нет — матч завершён.
      m.status = 'finished'
      m.timer = null
      m.score = { home: mi.score1, away: mi.score2 }
      continue
    }
    if (!e) {
      // Матча нет в текущей выдаче Фонбета, а официальный счёт ещё неизвестен.
      // Не выдумываем «завершён»: финальный счёт поставит applyMatchStates (офиц. API).
      m.timer = null
      continue
    }
    m.status = e.place === 'live' ? 'live' : 'upcoming'
    m.timer = null
  }
  return record
}

/** Загружает и разбирает все «тоталы игрового дня», что сейчас есть в линии Фонбета
 * (обычно сегодня+завтра, но может быть и дальше). Плюс сырой json для live-статусов.
 * Сохраняем ВСЕ дни — чтобы линия не потерялась, если её выложили заранее. */
export async function loadDailyTotals({ leagueFilter } = {}) {
  const json = await fetchFonbetLine()
  const rows = parseDailyTotals(json, leagueFilter)
  return { fetchedAt: new Date().toISOString(), json, rows }
}
