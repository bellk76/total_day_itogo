// Итог игрового дня и вердикт стратегии «тотал меньше максимума».
// Считается один раз и сохраняется в записи хранилища (поле result),
// чтобы история читалась без повторных запросов к API.
import { maxTotalBet } from './fonbet.mjs'
import { resolveResults } from './results.mjs'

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
  }))
  const complete = results.length > 0 && results.every((r) => r.hs != null && r.as != null)
  return { results, complete, actualTotal: record.actualTotal ?? null }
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
  const allFinished = matches.every(
    (m) => m.status === 'finished' && typeof m.regTotal === 'number',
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
    resolvedAt: new Date().toISOString(),
  }
}

/**
 * Разрешает результаты прошедшего дня и обновляет запись в хранилище.
 * Возвращает { actualTotal, complete, won, error }.
 */
export async function resolvePastResult(record) {
  try {
    if (record.backfilled) {
      const r = resultsFromBackfill(record)
      // Счета уже лежат в matches — отдельный массив results не дублируем.
      delete record.results
      record.result = buildResult(record, r)
      return record.result
    }
    const r = await resolveResults(record)
    record.results = r.results ?? []
    record.result = buildResult(record, r)
    return record.result
  } catch (err) {
    return { error: err.message, actualTotal: null, complete: false, won: null }
  }
}
