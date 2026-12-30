// Статистика стратегии «тотал меньше максимума» и эмуляция банкролла (флэт).
// Считаются две стратегии: по максимальной линии (★) и по базовой линии.
// Чистые функции без сети — считают по уже сохранённым записям хранилища.
import { baseTotalBet } from './fonbet.mjs'

/** Сводка по стратегии по всем дням, где была зафиксирована линия. */
export function computeStats(records) {
  const days = []
  for (const rec of Object.values(records ?? {})) {
    const r = rec.result
    if (!r || r.maxLine == null) continue // день без линии — стратегию не считаем
    const base = baseTotalBet(rec)
    const actualTotal = r.actualTotal
    // Победа по базовой линии: итог дня строго меньше базовой линии.
    const baseWon =
      base && actualTotal != null && r.complete ? actualTotal < base.line : null
    // Дополнительные признаки — по ним видно, почему ставка выиграла или проиграла.
    const matches = rec.matches ?? []
    const matchCount = matches.length
    // Исходы (ОТ/БУЛ) у прошедших дней лежат в results, у текущего — в matches.
    const outcomes = rec.results?.length ? rec.results : matches
    const otCount = outcomes.filter((m) => m.outcome === 'OT').length
    const soCount = outcomes.filter((m) => m.outcome === 'SO').length
    const perMatch = matchCount && actualTotal != null ? Number((actualTotal / matchCount).toFixed(2)) : null
    const normPerMatch = base && matchCount ? Number((base.line / matchCount).toFixed(2)) : null
    days.push({
      league: rec.league,
      date: rec.date,
      maxLine: r.maxLine,
      underOdds: r.underOdds,
      baseLine: base?.line ?? null,
      baseUnderOdds: base?.under ?? null,
      actualTotal,
      won: r.won,
      baseWon,
      complete: !!r.complete,
      // Запас: сколько голов осталось до линии (минус — не хватило).
      margin: actualTotal != null ? Number((r.maxLine - actualTotal).toFixed(1)) : null,
      matchCount,
      otCount,
      soCount,
      perMatch,
      normPerMatch,
    })
  }
  days.sort((a, b) => (a.date < b.date ? -1 : 1))

  const settled = days.filter((d) => d.won === true || d.won === false)
  const wins = settled.filter((d) => d.won).length
  const losses = settled.length - wins
  const pending = days.filter((d) => d.complete && d.won == null).length
  const margins = settled
    .filter((d) => d.actualTotal != null)
    .map((d) => Number((d.maxLine - d.actualTotal).toFixed(1)))
  const avgMargin = margins.length
    ? Number((margins.reduce((s, x) => s + x, 0) / margins.length).toFixed(2))
    : null
  const avgActual = settled.length
    ? Number((settled.reduce((s, d) => s + (d.actualTotal ?? 0), 0) / settled.length).toFixed(2))
    : null

  // Та же сводка, но по базовой линии.
  const baseSettled = days.filter((d) => d.baseWon === true || d.baseWon === false)
  const baseWins = baseSettled.filter((d) => d.baseWon).length

  return {
    total: days.length,
    settled: settled.length,
    wins,
    losses,
    pending,
    winRate: settled.length ? Number((wins / settled.length).toFixed(3)) : null,
    avgMargin,
    avgActualTotal: avgActual,
    base: {
      settled: baseSettled.length,
      wins: baseWins,
      losses: baseSettled.length - baseWins,
      winRate: baseSettled.length ? Number((baseWins / baseSettled.length).toFixed(3)) : null,
    },
    days,
  }
}

/**
 * Сводка по числу матчей в игровом дне.
 * Показывает закономерность: запас линии (max над средним) примерно постоянный,
 * а разброс суммы растёт как √n — поэтому с ростом числа матчей
 * стратегия «тотал меньше максимума» срабатывает реже.
 */
export function statsByMatchCount(days, buckets = [[1, 5], [6, 10], [11, 999]]) {
  return buckets.map(([from, to]) => {
    const list = days.filter(
      (d) =>
        d.matchCount >= from &&
        d.matchCount <= to &&
        (d.won === true || d.won === false),
    )
    const wins = list.filter((d) => d.won).length
    const margins = list.map((d) => d.margin ?? 0)
    return {
      label: to === 999 ? `${from}+` : from === to ? `${from}` : `${from}-${to}`,
      from,
      to,
      days: list.length,
      wins,
      losses: list.length - wins,
      winRate: list.length ? Number((wins / list.length).toFixed(3)) : null,
      avgMargin: list.length
        ? Number((margins.reduce((s, x) => s + x, 0) / list.length).toFixed(2))
        : null,
      avgPerMatch: list.length
        ? Number(
            (list.reduce((s, d) => s + (d.perMatch ?? 0), 0) / list.length).toFixed(2),
          )
        : null,
    }
  })
}

/**
 * Эмуляция флэта: фиксированная ставка на каждый зафиксированный день.
 * strategy: 'max' — ставка на максимальную линию (★), 'base' — на базовую.
 * Возвращает финальный банк, прибыль, ROI (к обороту) и максимальную просадку.
 */
export function simulateBankroll(records, { stake = 100, startBank = 10000, strategy = 'max' } = {}) {
  const stats = computeStats(records)
  const useBase = strategy === 'base'
  const row = []
  let bank = startBank
  let peak = startBank
  let maxDrawdown = 0

  for (const d of stats.days) {
    const won = useBase ? d.baseWon : d.won
    if (won !== true && won !== false) continue
    const odds = useBase ? d.baseUnderOdds : d.underOdds
    const profit = won ? stake * ((odds ?? 1) - 1) : -stake
    bank += profit
    if (bank > peak) peak = bank
    const dd = peak > 0 ? (peak - bank) / peak : 0
    if (dd > maxDrawdown) maxDrawdown = dd
    row.push({
      date: d.date,
      league: d.league,
      line: useBase ? d.baseLine : d.maxLine,
      actualTotal: d.actualTotal,
      won,
      profit: Number(profit.toFixed(2)),
      bank: Number(bank.toFixed(2)),
      dd: Number(dd.toFixed(4)),
    })
  }

  const turnover = stake * row.length
  return {
    strategy,
    stake,
    startBank,
    bets: row.length,
    profit: Number((bank - startBank).toFixed(2)),
    final: Number(bank.toFixed(2)),
    roi: turnover ? Number((((bank - startBank) / turnover) * 100).toFixed(2)) : 0,
    maxDrawdown: Number((maxDrawdown * 100).toFixed(2)),
    row,
  }
}
