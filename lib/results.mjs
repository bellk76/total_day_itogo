// Результаты матчей для проверки «сыграла ли ставка на тотал дня».
// НХЛ — официальный NHL API (api-web.nhle.com). КХЛ — мобильный API КХЛ (webcaster).
const NHL_BASE = 'https://api-web.nhle.com/v1'
const KHL_BASE = 'https://khl.api.webcaster.pro/api/khl_mobile'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// Русское имя команды у Фонбета -> аббревиатура NHL (для сопоставления с NHL API).
export const NHL_TEAM = {
  Анахайм: 'ANA', Бостон: 'BOS', Баффало: 'BUF', Каролина: 'CAR',
  Коламбус: 'CBJ', Калгари: 'CGY', Чикаго: 'CHI', Колорадо: 'COL',
  Даллас: 'DAL', Детройт: 'DET', Эдмонтон: 'EDM', Флорида: 'FLA',
  'Лос-Анджелес': 'LAK', Миннесота: 'MIN', Монреаль: 'MTL', 'Нью-Джерси': 'NJD',
  Нэшвилл: 'NSH', Айлендерс: 'NYI', Рейнджерс: 'NYR', Оттава: 'OTT',
  Филадельфия: 'PHI', Питтсбург: 'PIT', 'Сан-Хосе': 'SJS', Сиэтл: 'SEA',
  'Сент-Луис': 'STL', 'Тампа-Бэй': 'TBL', Торонто: 'TOR', Юта: 'UTA',
  Ванкувер: 'VAN', Вегас: 'VGK', Виннипег: 'WPG', Вашингтон: 'WSH',
}

// Короткий кэш ответов: за один цикл обновления один и тот же URL
// (например, недельное расписание НХЛ) запрашивается несколько раз.
const CACHE_TTL_MS = 60 * 1000
const cache = new Map()

async function getJson(url) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  cache.set(url, { at: Date.now(), data })
  return data
}

/**
 * Голы основного времени + овертайма: при серии буллитов из финального счёта
 * вычитается один гол (решающий буллит не входит в тотал по правилам рынка).
 * outcome: 'REG' | 'OT' | 'SO' | null
 */
export function regulationTotal(hs, as, outcome) {
  if (hs == null || as == null) return null
  const total = hs + as
  return outcome === 'SO' ? total - 1 : total
}

/**
 * Счёт по одному периоду (или по трём сразу) в виде { home, away }.
 */
export function periodScore(...periods) {
  let home = 0
  let away = 0
  for (const p of periods) {
    const [a, b] = String(p ?? '').split(':').map(Number)
    home += Number.isFinite(a) ? a : 0
    away += Number.isFinite(b) ? b : 0
  }
  return { home, away }
}

/**
 * Голы по правилам рынка: три периода + овертайм (буллиты не учитываются).
 */
export function periodTotal(first, second, third, overtime) {
  const parse = (str) => {
    const [a, b] = String(str ?? '').split(':').map(Number)
    return [(Number.isFinite(a) ? a : 0) + (Number.isFinite(b) ? b : 0)]
  }
  const [p1] = parse(first)
  const [p2] = parse(second)
  const [p3] = parse(third)
  const [ot] = parse(overtime)
  return p1 + p2 + p3 + ot
}

/**
 * Обновляет статусы и счета матчей «сегодня/завтра» по официальным API.
 * Нужно, потому что Фонбет убирает завершившиеся матчи из выдачи —
 * без этого их статус навсегда оставался бы «live» с застывшим счётом.
 */
export async function applyMatchStates(record) {
  const r = await resolveResults(record)
  const byPair = new Map(r.results.map((x) => [`${x.home}|${x.away}`, x]))
  for (const m of record.matches ?? []) {
    const s = byPair.get(`${m.home}|${m.away}`)
    if (!s) continue
    if (s.state) m.state = s.state
    if (s.state === 'finished') {
      // Завершаем только при наличии финального счёта: без счёта не выдумываем «завершён»
      // (иначе UI и вердикт дня считаются по неполным данным).
      if (s.hs != null && s.as != null) {
        m.score = { home: s.hs, away: s.as }
        m.status = 'finished'
        m.timer = null
      }
    } else if (s.state === 'live') {
      const h = s.curHs ?? s.hs
      const a = s.curAs ?? s.as
      if (h != null && a != null) m.score = { home: h, away: a }
      m.status = 'live'
    } else if (s.state === 'upcoming') {
      // Матч ещё не начался: сбрасываем производные поля, чтобы не остались
      // устаревшие счёт/итог от прошлого цикла обновления.
      m.status = 'upcoming'
      m.timer = null
      m.score = null
      m.outcome = null
      m.regScore = null
      m.otScore = null
      m.regTotal = null
    }
    if (s.outcome) m.outcome = s.outcome
    if (s.regScore) m.regScore = s.regScore
    if (s.otScore) m.otScore = s.otScore
    if (s.regTotal != null) m.regTotal = s.regTotal
  }
  return r
}

/**
 * Состояние матча по gameState НХЛ:
 * OFF — завершён, LIVE — идёт, остальное — ещё не начался.
 */
export function nhlState(gameState) {
  if (gameState === 'OFF') return 'finished'
  if (gameState === 'LIVE') return 'live'
  return 'upcoming'
}

/**
 * Состояние матча по game_state_key КХЛ:
 * finish/final/ended/complete — завершён, in_progress/live — идёт.
 */
export function khlState(stateKey) {
  const key = String(stateKey ?? '')
  if (/finish|final|ended|complete/i.test(key)) return 'finished'
  if (/in_progress|live/i.test(key)) return 'live'
  return 'upcoming'
}

// Алиасы имён КХЛ (ключи и значения — уже в нижнем регистре, без пробелов/тире).
// У Фонбета и у API КХЛ названия одних и тех же клубов различаются.
const KHL_ALIAS = {
  шанхайдрэгонс: 'драконы',
  дрэгонс: 'драконы',
  динамоминск: 'динамомн',
  динамомосква: 'динамом',
  локомотивярославль: 'локомотив',
  торпедонн: 'торпедо',
}

/** Нормализует имя клуба: нижний регистр, без пробелов/тире/точек, с учётом алиасов. */
export function normalizeKhlName(name) {
  const cleaned = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]/g, '')
  return KHL_ALIAS[cleaned] ?? cleaned
}

/**
 * Ищет событие КХЛ, соответствующее матчу записи (m.home / m.away).
 * Требует ровно одного совпадения по нормализованным именам — при неоднозначности
 * возвращает null (матч останется без результата, день не будет помечен сыгранным).
 */
export function matchKhlEvent(events, m) {
  const home = normalizeKhlName(m?.home)
  const away = normalizeKhlName(m?.away)
  const candidates = (events ?? []).filter(
    (e) => normalizeKhlName(e.team_a?.name) === home && normalizeKhlName(e.team_b?.name) === away,
  )
  return candidates.length === 1 ? candidates[0] : null
}

/** Итог тотала дня для записи (record = элемент store.records). */
export async function resolveResults(record) {
  if (!record?.matches?.length) return { actualTotal: null, results: [], complete: false }
  if (record.league === 'НХЛ') return resolveNhl(record)
  if (record.league === 'КХЛ') return resolveKhl(record)
  return { actualTotal: null, results: [], complete: false }
}

/** Сдвиг даты YYYY-MM-DD на N дней. */
function shiftDate(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

async function resolveNhl(record) {
  // Важно: API НХЛ датирует игры по восточному времени (ET), а у нас даты по Москве.
  // Матчи московского дня попадают в ET-день на сутки раньше (00:00–03:00 UTC = предыдущие сутки ET),
  // поэтому запрашиваем день назад — ответ API покрывает целую неделю и включает все наши матчи.
  const data = await getJson(`${NHL_BASE}/schedule/${shiftDate(record.date, -1)}`)
  const games = []
  for (const week of data?.gameWeek ?? []) for (const g of week.games ?? []) games.push(g)
  const byPair = new Map()
  for (const g of games) {
    const key = `${g.homeTeam?.abbrev}|${g.awayTeam?.abbrev}`
    byPair.set(key, g)
  }

  const results = []
  let complete = true
  for (const m of record.matches) {
    const h = NHL_TEAM[m.home]
    const a = NHL_TEAM[m.away]
    const g = h && a ? byPair.get(`${h}|${a}`) ?? byPair.get(`${a}|${h}`) : null
    if (!g) {
      complete = false
      results.push({ home: m.home, away: m.away, hs: null, as: null, outcome: null })
      continue
    }
    const hs = g.homeTeam?.score
    const as = g.awayTeam?.score
    if (g.gameState !== 'OFF' || hs == null || as == null) complete = false
    // REG / OT / SO — как закончился матч (для точного исхода).
    const outcome = g.gameOutcome?.lastPeriodType ?? null
    // Голы по правилам рынка: основное время + овертайм, буллиты не в счёт.
    const regTotal = regulationTotal(hs, as, outcome)
    const state = nhlState(g.gameState)
    results.push({ home: m.home, away: m.away, hs: hs ?? null, as: as ?? null, outcome, regTotal, state })
  }

  const allResolved = results.every((r) => r.hs != null && r.as != null)
  const actualTotal = allResolved ? results.reduce((s, r) => s + (r.regTotal ?? r.hs + r.as), 0) : null
  return { actualTotal, results, complete }
}

async function resolveKhl(record) {
  // Если у записи нет времени старта (backfill-день) — берём начало московского дня.
  const base = record.start
    ? Date.parse(record.start)
    : Date.parse(`${record.date}T00:00:00+03:00`)
  const from = Math.floor(base / 1000) - 3600
  const to = from + 24 * 3600
  const url =
    `${KHL_BASE}/events_v2.json?q[start_at_gt_time_from_unixtime]=${from}` +
    `&q[start_at_lt_time_from_unixtime]=${to}&locale=ru`
  const arr = await getJson(url)
  const events = (Array.isArray(arr) ? arr : []).map((x) => x?.event).filter(Boolean)

  const results = []
  let complete = true
  for (const m of record.matches) {
    // Совпадение только по нормализованному имени (с учётом алиасов) и ровно одному
    // событию: неоднозначное/отсутствующее событие = матч без результата (complete = false),
    // а не «первый попавшийся» с чужим счётом.
    const ev = matchKhlEvent(events, m)
    if (!ev) {
      complete = false
      results.push({ home: m.home, away: m.away, hs: null, as: null, outcome: null })
      continue
    }
    const finished = /finish|final|ended|complete/.test(ev.game_state_key ?? '')
    const [hs, as] = String(ev.score ?? '').split(':').map((x) => Number(x))
    if (!finished || !Number.isFinite(hs) || !Number.isFinite(as)) complete = false
    // Точный исход: буллиты (bullitt) -> БУЛ, овертайм -> ОТ, иначе основное время.
    const s = ev.scores ?? {}
    const outcome = finished ? (s.bullitt ? 'SO' : s.overtime ? 'OT' : 'REG') : null
    // Голы по правилам рынка: три периода + овертайм (буллиты не учитываются).
    const hasPeriods = [s.first_period, s.second_period, s.third_period].some((x) => typeof x === 'string')
    const regTotal = Number.isFinite(hs) && Number.isFinite(as)
      ? (hasPeriods
          ? periodTotal(s.first_period, s.second_period, s.third_period, s.overtime)
          : regulationTotal(hs, as, outcome))
      : null
    results.push({
      home: m.home,
      away: m.away,
      hs: finished && Number.isFinite(hs) ? hs : null,
      curHs: Number.isFinite(hs) ? hs : null,
      curAs: Number.isFinite(as) ? as : null,
      as: finished && Number.isFinite(as) ? as : null,
      outcome,
      regTotal,
      state: khlState(ev.game_state_key),
      // Счёт по трём периодам (основное время) — чтобы показать, как был решён матч.
      regScore: hasPeriods ? periodScore(s.first_period, s.second_period, s.third_period) : null,
      // Голы овертайма (в тотал входят, в счёте основного времени — нет).
      otScore: s.overtime ? periodScore(s.overtime) : null,
    })
  }

  const allResolved = results.every((r) => r.hs != null && r.as != null)
  const actualTotal = allResolved ? results.reduce((s, r) => s + (r.regTotal ?? r.hs + r.as), 0) : null
  return { actualTotal, results, complete }
}
