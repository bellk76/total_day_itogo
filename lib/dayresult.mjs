// Итог игрового дня и вердикт стратегии «тотал меньше максимума».
// Считается один раз и сохраняется в записи хранилища (поле result),
// чтобы история читалась без повторных запросов к API.
import { maxTotalBet } from './fonbet.mjs'
import { resolveResults, regulationTotal } from './results.mjs'

// Правило подсчёта итога дня: основное время + овертайм, буллиты не в счёт.
// Метка нужна, чтобы при смене правила пересчитать старые дни (см. миграцию в store.mjs).
export const RESULT_RULE = 'reg+ot'

/** Собирает объект result по готовым данным дня. */
export function buildResult(record, { actualTotal, complete }) {
  const bet = maxTotalBet(record)
  const won = bet && complete && actualTotal != null ? actualTotal < bet.line : null
  return {
    actualTotal: actualTotal ?? null,
    maxLine: bet?.line ?? null,
    underOdds: bet?.under ?? null,
    won: won ?? null,
    complete: !!complete,
    rule: RESULT_RULE,
    resolvedAt: new Date().toISOString(),
  }
}

/** Результаты матчей из backfill-записи: счета уже лежат в matches. */
export function resultsFromBackfill(record) {
  const results = (record.matches ?? []).map((m) => ({
    home: m.home,
    away: m.away,
    hs: m.hs ?? null,
    as: m.as ?? null,
    outcome: m.outcome ?? null,
    // Итог по правилам рынка: у КХЛ финальный счёт уже включает голы ОТ,
    // а решающий буллит (исход SO) из тотала вычитается.
    regTotal:
      m.hs != null && m.as != null ? regulationTotal(m.hs, m.as, m.outcome) : (m.regTotal ?? null),
  }))
  const complete = results.length > 0 && results.every((r) => r.hs != null && r.as != null)
  const actualTotal = complete
    ? results.reduce((s, r) => s + (r.regTotal ?? r.hs + r.as), 0)
    : null
  return { results, complete, actualTotal }
}

/**
 * Счета матчей из поля `matches` (для captured-дней, где отдельный массив `results`
 * не сохранился, но счета/итоги лежат прямо в матчах). У captured-дней счёт хранится
 * в `m.score`, у backfill-дней — в `m.hs`/`m.as`; учитываем оба варианта.
 * В отличие от resultsFromBackfill, предпочитаем сохранённый `m.regTotal`
 * и пересчитываем regulationTotal только при его отсутствии.
 */
export function resultsFromMatches(record) {
  return (record.matches ?? []).map((m) => {
    const hs = m.score?.home ?? m.hs ?? null
    const as = m.score?.away ?? m.as ?? null
    return {
      home: m.home,
      away: m.away,
      hs,
      as,
      outcome: m.outcome ?? null,
      regScore: m.regScore ?? null,
      regTotal: m.regTotal ?? (hs != null && as != null ? regulationTotal(hs, as, m.outcome) : null),
    }
  })
}

// Сколько раз активно пробуем посчитать результат дня, прежде чем «отпустить».
export const RESULT_MAX_ATTEMPTS = 5
// После лимита попыток — проверяем не чаще, чем раз в 12 часов (матч мог перенестись).
export const RESULT_RETRY_AFTER_MS = 12 * 60 * 60 * 1000

/**
 * Можно ли снова пробовать посчитать результат дня.
 * Нужно, чтобы перенесённый/не доигранный день не дёргал API на каждом цикле обновления.
 */
export function canRetryResult(record, now = Date.now()) {
  const attempts = record?.resultAttempts ?? 0
  if (attempts < RESULT_MAX_ATTEMPTS) return true
  const lastTry = record?.resultLastTry ? Date.parse(record.resultLastTry) : 0
  if (!Number.isFinite(lastTry) || lastTry === 0) return true
  return now - lastTry >= RESULT_RETRY_AFTER_MS
}

/**
 * Итог и вердикт дня по уже известным счетам матчей.
 * Возвращает null, пока день не доиграл (не все матчи завершены).
 * Нужен, чтобы вердикт появлялся сразу после последнего матча,
 * а не только когда сменится дата.
 */
export function dayResultFromMatches(record) {
  const matches = record?.matches ?? []
  if (!matches.length) return null
  // День сыгран, только когда у каждого матча есть финальный счёт И итог по правилам рынка.
  // Статус «finished» без счёта (или regTotal: NaN) не считается — иначе вердикт дня
  // вычисляется по неполным данным и может оказаться ложным.
  const allFinished = matches.every(
    (m) =>
      m.status === 'finished' &&
      Number.isFinite(m.regTotal) &&
      m.score != null &&
      Number.isFinite(m.score.home) &&
      Number.isFinite(m.score.away),
  )
  if (!allFinished) return null
  const actualTotal = matches.reduce((s, m) => s + m.regTotal, 0)
  const bet = maxTotalBet(record)
  return {
    actualTotal,
    maxLine: bet?.line ?? null,
    underOdds: bet?.under ?? null,
    won: bet ? actualTotal < bet.line : null,
    complete: true,
    rule: RESULT_RULE,
    resolvedAt: new Date().toISOString(),
  }
}

/**
 * Разрешает результаты прошедшего дня и обновляет запись в хранилище.
 * Возвращает { actualTotal, complete, won, error }.
 */
export async function resolvePastResult(record) {
  // Сначала официальный API: там полный список матчей дня и разбивка по периодам.
  let api = null
  let apiError = null
  try {
    api = await resolveResults(record)
  } catch (err) {
    apiError = err.message
  }
  if (api?.complete) {
    record.results = api.results ?? []
    record.result = buildResult(record, api)
    return record.result
  }
  if (record.backfilled) {
    // API не дал полного результата (или недоступен) — берём сохранённые счёты.
    const fb = resultsFromBackfill(record)
    // Счета уже лежат в matches — отдельный массив results не дублируем.
    delete record.results
    record.result = buildResult(record, fb)
    return record.result
  }
  if (api) {
    record.results = api.results ?? []
    record.result = buildResult(record, api)
    return record.result
  }
  return { error: apiError, actualTotal: null, complete: false, won: null }
}
