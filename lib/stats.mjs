// Статистика стратегии «тотал меньше максимума» и эмуляция банкролла (флэт).
// Чистые функции без сети — считают по уже сохранённым записям хранилища.
/** Сводка по стратегии по всем дням, где была зафиксирована линия. */
export function computeStats(records) {
  const days = []
  for (const rec of Object.values(records ?? {})) {
    const r = rec.result
    if (!r || r.maxLine == null) continue // день без линии — стратегию не считаем
    days.push({
      league: rec.league,
      date: rec.date,
      maxLine: r.maxLine,
      underOdds: r.underOdds,
      actualTotal: r.actualTotal,
      won: r.won,
      complete: !!r.complete,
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

  return {
    total: days.length,
    settled: settled.length,
    wins,
    losses,
    pending,
    winRate: settled.length ? Number((wins / settled.length).toFixed(3)) : null,
    avgMargin,
    avgActualTotal: avgActual,
    days,
  }
}

/**
 * Эмуляция флэта: фиксированная ставка на каждый зафиксированный день.
 * Возвращает финальный банк, прибыль, ROI (к обороту) и максимальную просадку.
 */
export function simulateBankroll(records, { stake = 100, startBank = 10000 } = {}) {
  const stats = computeStats(records)
  const row = []
  let bank = startBank
  let peak = startBank
  let maxDrawdown = 0

  for (const d of stats.days) {
    if (d.won !== true && d.won !== false) continue
    const profit = d.won ? stake * ((d.underOdds ?? 1) - 1) : -stake
    bank += profit
    if (bank > peak) peak = bank
    const dd = peak > 0 ? (peak - bank) / peak : 0
    if (dd > maxDrawdown) maxDrawdown = dd
    row.push({
      date: d.date,
      league: d.league,
      maxLine: d.maxLine,
      actualTotal: d.actualTotal,
      won: d.won,
      profit: Number(profit.toFixed(2)),
      bank: Number(bank.toFixed(2)),
      dd: Number(dd.toFixed(4)),
    })
  }

  const turnover = stake * row.length
  return {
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
