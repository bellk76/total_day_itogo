const app = document.getElementById('app')
const historyEl = document.getElementById('history')
const btn = document.getElementById('refresh')
const statusEl = document.getElementById('status')
const errorEl = document.getElementById('error')
const progressEl = document.getElementById('progress')
const progressFill = document.getElementById('progressFill')
const progressStep = document.getElementById('progressStep')
const progressPct = document.getElementById('progressPct')

const REFRESH_MS = 60 * 60 * 1000 // автообновление раз в час
const PROGRESS_POLL_ACTIVE_MS = 400 // опрос прогресса, пока идёт обновление
const PROGRESS_POLL_IDLE_MS = 2500 // редкий опрос в покое (вдруг сервер сам запустил обновление)
const PROGRESS_DONE_VISIBLE_MS = 15000 // сколько держать «Готово» после завершения

let progressTimer = null
let progressHideTimer = null

function renderProgress(p) {
  if (!p) {
    progressEl.hidden = true
    return
  }
  const active = !!p.active
  const failed = !active && !!p.error
  const finishedAt = p.finishedAt ? Date.parse(p.finishedAt) : 0
  const staleDone =
    !active && !failed && finishedAt > 0 && Date.now() - finishedAt > PROGRESS_DONE_VISIBLE_MS

  if (!active && !failed && ((p.percent ?? 0) === 0 || staleDone)) {
    progressEl.hidden = true
    return
  }

  clearTimeout(progressHideTimer)
  progressEl.hidden = false
  progressEl.classList.toggle('done', !active && !failed)
  progressEl.classList.toggle('failed', failed)
  const pct = Math.max(0, Math.min(100, Number(p.percent) || 0))
  progressFill.style.width = `${active ? Math.max(2, pct) : pct}%`
  progressStep.textContent = p.step || (active ? 'Обновление…' : '')
  progressPct.textContent = `${Math.round(pct)}%`

  if (!active && !failed) {
    progressHideTimer = setTimeout(() => {
      progressEl.hidden = true
    }, 3000)
  }
}

async function pollProgress() {
  let delay = PROGRESS_POLL_IDLE_MS
  try {
    const res = await fetch('/api/progress', { cache: 'no-store' })
    const data = await res.json()
    renderProgress(data.progress)
    if (data.refreshing) delay = PROGRESS_POLL_ACTIVE_MS
  } catch {
    // сервер недоступен — просто попробуем ещё раз позже
  }
  progressTimer = setTimeout(pollProgress, delay)
}

function startProgressPolling() {
  clearTimeout(progressTimer)
  progressTimer = setTimeout(pollProgress, 0)
}

function fmtTime(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function timeOnly(iso) {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: 'Europe/Moscow',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function odds(v) {
  return typeof v === 'number' ? v.toFixed(2) : '—'
}

function goals(n) {
  const n10 = n % 10
  const n100 = n % 100
  if (n10 === 1 && n100 !== 11) return 'гол'
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return 'гола'
  return 'голов'
}

// Базовый тотал: линия, где кэфы Больше/Меньше ближе всего друг к другу
// (это то, что Фонбет показывает по умолчанию как «Тотал»).
function balancedTotal(r) {
  let best = null
  let bestDiff = Infinity
  for (const t of r.totals ?? []) {
    const over = Number(t.over)
    const under = Number(t.under)
    if (!Number.isFinite(over) || !Number.isFinite(under)) continue
    const diff = Math.abs(over - under)
    if (diff < bestDiff) {
      bestDiff = diff
      best = t
    }
  }
  return best
}

// Самая высокая линия тотала (для стратегии «меньше максимума»).
function maxTotal(r) {
  let best = null
  for (const t of r.totals ?? []) {
    const line = Number(t.line)
    if (best == null || line > best.line) best = t
  }
  return best
}

function rowCard(r) {
  const balanced = balancedTotal(r)
  const max = maxTotal(r)
  const totals = r.totals
    .map((t) => {
      const isMain = t === balanced
      const isMax = t === max
      return `
      <tr class="${isMain ? 'main' : ''}${isMax ? ' strategy' : ''}">
        <td>Тотал ${t.line}${isMax ? ' ★' : ''}</td>
        <td class="over">${odds(t.over)}</td>
        <td class="under${isMax ? ' strat-under' : ''}">${odds(t.under)}</td>
      </tr>`
    })
    .join('')

  const list = r.matches ?? []
  const liveCount = list.filter((m) => m.status === 'live').length
  const matchItems = list
    .map((m) => {
      const live = m.status === 'live'
      const t = m.total
        ? `<span class="mtotal">тотал <b>${m.total.line}</b> · Б ${odds(m.total.over)} / М ${odds(m.total.under)}</span>`
        : ''
      const status = live
        ? `<span class="live-badge">live${m.score ? ` ${m.score.home}:${m.score.away}` : ''}${m.timer ? ` · ${m.timer}` : ''}</span>`
        : `<span class="mtime">${timeOnly(m.start)}</span>`
      return `<li class="${live ? 'is-live' : ''}">
        <span class="mteams">${m.home} — ${m.away}</span>
        ${status}
        ${t}
      </li>`
    })
    .join('')

  const stratNote = max
    ? `Стратегия ★: <b>тотал меньше ${max.line}</b> · кэф ${odds(max.under)}`
    : ''

  return `
  <article class="card">
    <header class="card-head">
      <h2>${r.league} · тотал игрового дня</h2>
      <span class="matches">${r.matchesCount}</span>
      ${liveCount ? `<span class="live-count">в игре: ${liveCount}</span>` : ''}
      <span class="date">${r.date} · ${fmtTime(r.start)} МСК</span>
    </header>
    <div class="outcome">
      <div class="side"><span>Хозяева</span><b>${odds(r.outcome.home)}</b></div>
      <div class="side"><span>Ничья</span><b>${odds(r.outcome.draw)}</b></div>
      <div class="side"><span>Гости</span><b>${odds(r.outcome.away)}</b></div>
    </div>
    <div class="double">
      Двойной шанс: <b>1X ${odds(r.doubleChance.homeOrDraw)}</b> · <b>X2 ${odds(r.doubleChance.drawOrAway)}</b>
    </div>
    <table class="totals">
      <thead>
        <tr><th>Тотал голов</th><th>Больше</th><th>Меньше</th></tr>
      </thead>
      <tbody>${totals}</tbody>
    </table>
    ${stratNote ? `<p class="strat-note">${stratNote}</p>` : ''}
    ${
      list.length
        ? `<details class="match-list" open>
            <summary>Матчи (${list.length})</summary>
            <ul>${matchItems}</ul>
          </details>`
        : ''
    }
  </article>`
}

function render(data) {
  if (data.error) {
    errorEl.textContent = 'Ошибка: ' + data.error
    errorEl.hidden = false
  } else {
    errorEl.hidden = true
  }

  statusEl.textContent = data.updatedAt
    ? `Обновлено ${fmtTime(data.updatedAt)} · накоплено записей: ${data.total}`
    : 'Данных пока нет'

  if (!data.rows || data.rows.length === 0) {
    app.innerHTML = '<p class="empty">Нет событий «тотал игрового дня» на сегодня/завтра.</p>'
    return
  }
  app.innerHTML = data.rows.map(rowCard).join('')
}

async function renderHistory() {
  let data
  try {
    const res = await fetch('/api/history')
    data = await res.json()
  } catch {
    historyEl.innerHTML = ''
    return
  }
  const h = data.history ?? []
  if (h.length === 0) {
    historyEl.innerHTML =
      '<section class="history"><h2>История · «тотал меньше максимума»</h2>' +
      '<p class="caption">Прошедших дней пока нет. Запускай программу ежедневно — история накопится, и здесь будет видно, сыграла ли ставка, и счета матчей.</p></section>'
    return
  }
  const days = h
    .map((e) => {
      let result
      if (e.maxLine == null) result = '<span class="bet-status pending">без линии</span>'
      else if (!e.complete) result = '<span class="bet-status pending">ожидает</span>'
      else if (e.won) result = '<span class="bet-status won">выиграла ✓</span>'
      else result = '<span class="bet-status lost">проиграла ✗</span>'
      const actual = e.actualTotal != null ? `${e.actualTotal} ${goals(e.actualTotal)}` : '—'
      const betLabel =
        e.maxLine != null
          ? `<b>М ${e.maxLine}</b> @ ${odds(e.underOdds)}${e.baseLine != null ? ` · база ${e.baseLine}` : ''}`
          : 'линия не зафиксирована'
      const matchList = (e.results ?? [])
        .map((m) => {
          const outBadge = m.outcome === 'OT' ? ' <em class="ot-badge">ОТ</em>' : m.outcome === 'SO' ? ' <em class="ot-badge">БУЛ</em>' : ''
          const score = m.hs != null && m.as != null ? `<b>${m.hs}:${m.as}</b>${outBadge}` : '<span class="m-noscore">—</span>'
          return `<li><span class="mteams">${m.home} — ${m.away}</span><span>${score}</span></li>`
        })
        .join('')

      // История снимков кэфов (зафиксированные значения на момент каждого обновления).
      const snaps = e.snapshots ?? []
      const snapList = snaps
        .map((s) => {
          const mx = maxTotal({ totals: s.totals })
          const label = mx ? `М ${mx.line} @ ${odds(mx.under)}` : '—'
          const all = (s.totals ?? [])
            .map((t) => {
              const isMax = mx && Number(t.line) === mx.line
              return `<span class="snap-t${isMax ? ' snap-max' : ''}">${t.line}: ${odds(t.over)}/${odds(t.under)}${isMax ? ' ★' : ''}</span>`
            })
            .join(' ')
          return `<li><span class="snap-time">${fmtTime(s.at)}</span><span class="snap-line">${label}</span><span class="snap-all">${all}</span></li>`
        })
        .join('')
      const snapBlock = snapList
        ? `<div class="history-snaps"><p class="snap-title">Зафиксированные кэфы — снимков: ${snaps.length}</p><ul>${snapList}</ul></div>`
        : ''

      return `<details class="history-day"${e.complete ? '' : ' open'}>
        <summary>
          <span class="h-date">${e.date}</span>
          <span class="h-league">${e.league}</span>
          <span class="h-meta">${e.matches} матч. · ${betLabel}</span>
          <span class="h-total">итог (осн. время) ${actual}</span>
          ${result}
        </summary>
        ${snapBlock}
        <ul class="history-matches">${matchList}</ul>
      </details>`
    })
    .join('')
  historyEl.innerHTML = `<section class="history">
    <h2>История · «тотал меньше максимума»</h2>
    ${days}
  </section>`
}

async function load() {
  try {
    const res = await fetch('/api/total-day')
    render(await res.json())
  } catch (e) {
    errorEl.textContent = 'Не удалось получить данные: ' + e.message
    errorEl.hidden = false
  }
  renderHistory()
}

async function refresh() {
  btn.disabled = true
  btn.textContent = 'Обновление…'
  renderProgress({ active: true, percent: 2, step: 'Запускаем обновление…', error: null })
  try {
    const res = await fetch('/api/refresh', { method: 'POST' })
    const data = await res.json()
    renderProgress(data.progress)
    render(data)
  } catch (e) {
    errorEl.textContent = 'Ошибка обновления: ' + e.message
    errorEl.hidden = false
  } finally {
    btn.disabled = false
    btn.textContent = 'Обновить данные'
  }
  renderHistory()
}

btn.addEventListener('click', refresh)
load()
startProgressPolling()
setInterval(load, REFRESH_MS)
