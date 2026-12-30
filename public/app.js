const app = document.getElementById('app')
const historyEl = document.getElementById('history')
const statsEl = document.getElementById('stats')
const btn = document.getElementById('refresh')
const statusEl = document.getElementById('status')
const staleEl = document.getElementById('stale')
const nextEl = document.getElementById('next')
const errorEl = document.getElementById('error')
const themeBtn = document.getElementById('theme')
const progressEl = document.getElementById('progress')
const progressFill = document.getElementById('progressFill')
const progressStep = document.getElementById('progressStep')
const progressPct = document.getElementById('progressPct')

const REFRESH_MS = 60 * 60 * 1000 // автообновление раз в час
const PROGRESS_POLL_ACTIVE_MS = 400 // опрос прогресса, пока идёт обновление
const PROGRESS_POLL_IDLE_MS = 2500 // редкий опрос в покое (вдруг сервер сам запустил обновление)
const PROGRESS_DONE_VISIBLE_MS = 15000 // сколько держать «Готово» после завершения

// ---------- Тема ----------
const THEME_KEY = 'td-theme'
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  themeBtn.textContent = dark ? '☀️' : '🌙'
  themeBtn.title = dark ? 'Светлая тема' : 'Тёмная тема'
}
themeBtn.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light')
  applyTheme(dark)
})
applyTheme(localStorage.getItem(THEME_KEY) === 'dark')

// ---------- Прогресс обновления ----------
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
    renderNextRefresh(data.nextRefreshAt)
    if (data.refreshing) delay = PROGRESS_POLL_ACTIVE_MS
  } catch {
    // сервер недоступен — просто попробуем ещё раз позже
  }
  progressTimer = setTimeout(pollProgress, delay)
}

// Когда сервер обновит данные в следующий раз (для понимания «свежести» карточки).
function renderNextRefresh(iso) {
  if (!nextEl) return
  if (!iso) {
    nextEl.hidden = true
    return
  }
  nextEl.hidden = false
  nextEl.textContent = 'след. обновление ' + timeOnly(iso)
}

function startProgressPolling() {
  clearTimeout(progressTimer)
  progressTimer = setTimeout(pollProgress, 0)
}

// ---------- Форматирование ----------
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

function pct(v, digits = 1) {
  return typeof v === 'number' ? (v * 100).toFixed(digits) + '%' : '—'
}

// ---------- Расчёт линий ----------
// Базовый тотал: линия, где кэфы Больше/Меньше ближе всего друг к другу.
function balancedTotal(r) {
  const totals = r.totals ?? []
  // Сервер уже отметил базовую линию (main) — доверяем ей.
  const marked = totals.find((t) => t.main)
  if (marked) return marked
  let best = null
  let bestDiff = Infinity
  for (const t of totals) {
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

// ---------- Карточка игрового дня ----------
function rowCard(r) {
  const balanced = balancedTotal(r)
  const max = maxTotal(r)
  const totals = (r.totals ?? [])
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
  const finishedCount = list.filter((m) => m.status === 'finished').length
  // Текущий итог дня по основному времени (только по матчам, которые уже начались).
  const scored = list.filter(
    (m) => (m.status === 'live' || m.status === 'finished') && typeof m.regTotal === 'number',
  )
  const liveSum = scored.reduce((s, m) => s + m.regTotal, 0)
  // Серверный вердикт приоритетнее: он появляется сразу, как доиграл последний матч.
  const serverDone = r.result?.complete === true
  const allFinished = serverDone || (list.length > 0 && finishedCount === list.length)
  const totalSoFar = serverDone ? r.result.actualTotal : liveSum
  const verdictLine = serverDone && r.result.maxLine != null ? r.result.maxLine : max?.line
  const verdict =
    allFinished && verdictLine != null
      ? totalSoFar < Number(verdictLine)
        ? 'выиграла ✓'
        : 'проиграла ✗'
      : null
  const verdictCls = verdict ? (verdict.startsWith('выиграла') ? 'win' : 'lost') : ''
  const runningBadge = scored.length || serverDone
    ? `<span class="running-badge${allFinished ? ` final ${verdictCls}` : ''}">${
        allFinished ? 'итог дня' : 'итог на сейчас'
      }: ${totalSoFar}${verdict ? ` · ${verdict}` : ''}${
        allFinished ? '' : ` · ${scored.length} из ${list.length} матч.`
      }</span>`
    : ''
  const matchItems = list
    .map((m) => {
      const live = m.status === 'live'
      const finished = m.status === 'finished'
      const t = m.total
        ? `<span class="mtotal">тотал <b>${m.total.line}</b> · Б ${odds(m.total.over)} / М ${odds(m.total.under)}</span>`
        : ''
      let status
      if (live) {
        status = `<span class="live-badge">live${m.score ? ` ${m.score.home}:${m.score.away}` : ''}${m.timer ? ` · ${m.timer}` : ''}</span>`
      } else if (finished) {
        status = `<span class="finished-badge">завершён${m.score ? ` ${m.score.home}:${m.score.away}` : ''}</span>`
      } else {
        status = `<span class="mtime">${timeOnly(m.start)}</span>`
      }
      // Как был решён матч: ОТ (голы в овертайме) или БУЛ (решающий буллит).
      const outcomeBadge =
        m.outcome === 'OT' ? ' <em class="ot-badge">ОТ</em>' : m.outcome === 'SO' ? ' <em class="ot-badge">БУЛ</em>' : ''
      // Счёт основного времени, если он отличается от финального.
      const regHint =
        finished && m.regScore && m.score && (m.regScore.home !== m.score.home || m.regScore.away !== m.score.away)
          ? `<span class="reg-hint">осн. ${m.regScore.home}:${m.regScore.away}</span>`
          : ''
      return `<li class="${live ? 'is-live' : ''}${finished ? ' is-finished' : ''}">
        <span class="mteams">${m.home} — ${m.away}</span>
        ${status}${outcomeBadge}${regHint}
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
      ${runningBadge}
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

// ---------- Главные карточки ----------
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

  // Бейдж «данные устарели».
  const m = data.staleMinutes
  if (m == null || m < 60) {
    staleEl.hidden = true
  } else {
    staleEl.hidden = false
    const h = Math.floor(m / 60)
    staleEl.textContent = `⚠ данные устарели: ${h} ч ${m % 60} мин`
  }

  if (!data.rows || data.rows.length === 0) {
    app.innerHTML =
      '<p class="empty">Активных игровых дней нет — сыгранные дни перенесены в историю ниже.</p>'
    return
  }
  app.innerHTML = data.rows.map(rowCard).join('')
}

// ---------- История ----------
async function renderHistory(preloaded) {
  let data = preloaded
  if (!data) {
    try {
      const res = await fetch('/api/history')
      data = await res.json()
    } catch {
      historyEl.innerHTML = ''
      return
    }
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
          const regHint =
            m.regScore && m.hs != null && (m.regScore.home !== m.hs || m.regScore.away !== m.as)
              ? `<span class="reg-hint">осн. ${m.regScore.home}:${m.regScore.away}</span>`
              : ''
          return `<li><span class="mteams">${m.home} — ${m.away}</span><span>${score}${regHint}</span></li>`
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
          <span class="h-total">итог (без буллитов) ${actual}</span>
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

// ---------- Статистика и график ----------
function buildStats(stats, bankroll, bankrollBase, byMatchCount, snapDays) {
  if (!stats || (!stats.days.length && !stats.total)) {
    return '<section class="stats"><h2>Статистика</h2><p class="caption">Пока нет зафиксированных дней со ставкой — статистика накопится после первого рассчитанного дня.</p></section>'
  }

  const cards = [
    { label: 'Дней с линией', value: stats.total, cls: '' },
    { label: '★ Выиграла', value: stats.wins, cls: 'win' },
    { label: '★ Проиграла', value: stats.losses, cls: 'lost' },
    { label: '★ Процент', value: pct(stats.winRate), cls: '' },
    { label: '★ Прибыль (флэт)', value: bankroll.profit > 0 ? `+${bankroll.profit}` : bankroll.profit, cls: bankroll.profit > 0 ? 'win' : bankroll.profit < 0 ? 'lost' : '' },
    { label: '★ ROI (к обороту)', value: bankroll.bets ? bankroll.roi + '%' : '—', cls: bankroll.profit > 0 ? 'win' : bankroll.profit < 0 ? 'lost' : '' },
    { label: 'База: выиграла', value: stats.base?.wins ?? '—', cls: 'win' },
    { label: 'База: проиграла', value: stats.base?.losses ?? '—', cls: 'lost' },
    { label: 'База: процент', value: pct(stats.base?.winRate), cls: '' },
    { label: 'База: прибыль', value: bankrollBase?.bets ? (bankrollBase.profit > 0 ? `+${bankrollBase.profit}` : bankrollBase.profit) : '—', cls: bankrollBase?.profit > 0 ? 'win' : bankrollBase?.profit < 0 ? 'lost' : '' },
    { label: 'Ср. запас (линия − итог)', value: stats.avgMargin != null ? stats.avgMargin : '—', cls: '' },
    { label: 'Ср. итог дня', value: stats.avgActualTotal != null ? stats.avgActualTotal : '—', cls: '' },
    { label: 'Макс. просадка (★)', value: bankroll.bets ? bankroll.maxDrawdown + '%' : '—', cls: '' },
  ]
  const cardsHtml = cards.map((c) => `<div class="stat ${c.cls}"><span>${c.label}</span><b>${c.value}</b></div>`).join('')

  const bankrollHtml = `
    <div class="bankroll">
      <b>★ Стратегия (максимальная линия):</b> старт ${bankroll.startBank} · ставка ${bankroll.stake} · ставок ${bankroll.bets} ·
      итог ${bankroll.final} (<span class="${bankroll.profit > 0 ? 'pos' : bankroll.profit < 0 ? 'neg' : ''}">${bankroll.profit > 0 ? '+' : ''}${bankroll.profit}</span>)
      &nbsp;·&nbsp;
      <b>Базовая линия:</b> ставок ${bankrollBase?.bets ?? 0} ·
      итог ${bankrollBase?.final ?? '—'} (<span class="${bankrollBase?.profit > 0 ? 'pos' : bankrollBase?.profit < 0 ? 'neg' : ''}">${bankrollBase?.profit > 0 ? '+' : ''}${bankrollBase?.profit ?? '—'}</span>)
    </div>`

  const chartOpts = snapDays
    .map((e) => `<option value="${e.date}">${e.date} · ${e.league}</option>`)
    .join('')
  const chartHtml = snapDays.length
    ? `<div class="chart-block">
        <label class="chart-label">Движение линии по снимкам:
          <select id="chartDay">${chartOpts}</select>
        </label>
        <canvas id="lineChart" width="800" height="240"></canvas>
        <div class="chart-legend">
          <span><i class="dot dot-max"></i> линия стратегии (max)</span>
          <span><i class="dot dot-base"></i> базовая линия</span>
        </div>
      </div>`
    : ''

  const rows = stats.days
    .slice()
    .reverse()
    .map((d) => {
      const mark = (won) =>
        won === true ? '<span class="bet-status won">✓</span>' : won === false ? '<span class="bet-status lost">✗</span>' : '<span class="bet-status pending">…</span>'
      const baseBet = d.baseLine != null ? `Б ${d.baseLine} @ ${odds(d.baseUnderOdds)}` : '—'
      // Запас: положительный — выиграли с запасом, отрицательный — не хватило.
      const margin = d.margin
      const marginText = margin == null ? '—' : `${margin > 0 ? '+' : ''}${margin}`
      const marginCls = margin == null ? '' : margin >= 0 ? 'pos' : 'neg'
      // Голы на матч: сравниваем с нормой дня (базовая линия ÷ матчи).
      const perMatch = d.perMatch != null ? d.perMatch : '—'
      const hot = d.perMatch != null && d.normPerMatch != null && d.perMatch > d.normPerMatch
      const otInfo = d.otCount || d.soCount ? `ОТ ${d.otCount} · БУЛ ${d.soCount}` : '—'
      // Подсказка: почему такой результат.
      const hint = buildHint(d)
      return `<tr${hint ? ` title="${hint}"` : ''}>
        <td>${d.date}</td>
        <td>${d.league}</td>
        <td>М ${d.maxLine} @ ${odds(d.underOdds)}</td>
        <td>${baseBet}</td>
        <td>${d.matchCount || '—'}</td>
        <td>${d.actualTotal ?? '—'}</td>
        <td class="${hot ? 'hot' : ''}">${perMatch}</td>
        <td class="${marginCls}">${marginText}</td>
        <td>${otInfo}</td>
        <td>${mark(d.won)}</td>
        <td>${mark(d.baseWon)}</td>
      </tr>`
    })
    .join('')

  // Как стратегия ведёт себя при разном числе матчей в дне.
  const bucketsHtml = (byMatchCount ?? [])
    .filter((b) => b.days > 0)
    .map((b) => {
      const rate = b.winRate != null ? pct(b.winRate, 0) : '—'
      const cls = b.winRate == null ? '' : b.winRate >= 0.5 ? 'pos' : 'neg'
      return `<tr>
        <td>${b.label}</td>
        <td>${b.days}</td>
        <td class="${cls}">${b.wins} / ${b.losses}</td>
        <td class="${cls}">${rate}</td>
        <td class="${b.avgMargin >= 0 ? 'pos' : 'neg'}">${b.avgMargin > 0 ? '+' : ''}${b.avgMargin}</td>
        <td>${b.avgPerMatch ?? '—'}</td>
      </tr>`
    })
    .join('')
  const bucketsBlock = bucketsHtml
    ? `<div class="chart-block">
        <p class="snap-title">Стратегия в зависимости от числа матчей в дне</p>
        <p class="caption">Запас линии над средним примерно постоянный, а разброс суммы растёт как √n — поэтому в дни с большим числом матчей «тотал меньше максимума» срабатывает реже.</p>
        <div class="table-scroll">
          <table class="stats-table">
            <thead><tr><th>Матчей в дне</th><th>Ставок</th><th>Выиграла/проиграла</th><th>Процент</th><th>Ср. запас</th><th>Гол/матч</th></tr></thead>
            <tbody>${bucketsHtml}</tbody>
          </table>
        </div>
      </div>`
    : ''

  return `<section class="stats">
    <h2>Статистика · «тотал меньше максимума»</h2>
    <div class="stats-grid">${cardsHtml}</div>
    ${bankrollHtml}
    ${bucketsBlock}
    ${chartHtml}
    <div class="table-scroll">
      <table class="stats-table">
        <thead><tr><th>Дата</th><th>Лига</th><th>★ Ставка</th><th>Базовая линия</th><th>Матчей</th><th>Итог</th><th>Гол/матч</th><th>Запас ★</th><th>ОТ/БУЛ</th><th>★</th><th>База</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </section>`
}

// Короткое пояснение по дню: из-за чего такой результат.
function buildHint(d) {
  const parts = []
  if (d.actualTotal != null && d.maxLine != null) {
    const diff = Number((d.actualTotal - d.maxLine).toFixed(1))
    parts.push(
      diff > 0
        ? `итог выше линии на ${diff} гола — ставка «меньше» проиграла`
        : diff < 0
          ? `итог ниже линии на ${Math.abs(diff)} гола — ставка выиграла с запасом`
          : 'итог ровно на линии — ставка «меньше» проиграла (нужно строго меньше)',
    )
  }
  if (d.perMatch != null && d.normPerMatch != null) {
    parts.push(
      d.perMatch > d.normPerMatch
        ? `день результативнее нормы: ${d.perMatch} гола на матч при ${d.normPerMatch}`
        : `день в пределах нормы: ${d.perMatch} гола на матч при ${d.normPerMatch}`,
    )
  }
  if (d.matchCount && d.maxLine != null) {
    parts.push(`на матч приходилось ${(d.maxLine / d.matchCount).toFixed(2)} гола по линии`)
  }
  if (d.matchCount) parts.push(`матчей в дне: ${d.matchCount}`)
  if (d.otCount) parts.push(`в овертайме: ${d.otCount}`)
  if (d.soCount) parts.push(`в буллитах: ${d.soCount}`)
  return parts.join('; ')
}

function drawChart(canvas, snapDays, date) {
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const e = snapDays.find((x) => x.date === date)
  if (!e) return
  const snaps = e.snapshots ?? []
  if (!snaps.length) return

  const series = [
    { label: 'max', color: '#b45309', pts: [] },
    { label: 'base', color: '#2563eb', pts: [] },
  ]
  for (const s of snaps) {
    const t = Date.parse(s.at)
    const mx = maxTotal({ totals: s.totals })
    const bs = balancedTotal({ totals: s.totals })
    if (mx) series[0].pts.push({ t, v: Number(mx.line) })
    if (bs) series[1].pts.push({ t, v: Number(bs.line) })
  }

  const allPts = series.flatMap((s) => s.pts)
  if (!allPts.length) return
  const tMin = Math.min(...allPts.map((p) => p.t))
  const tMax = Math.max(...allPts.map((p) => p.t))
  const vMin = Math.min(...allPts.map((p) => p.v)) - 0.5
  const vMax = Math.max(...allPts.map((p) => p.v)) + 0.5
  const PAD = { l: 44, r: 12, t: 12, b: 28 }
  const W = canvas.width - PAD.l - PAD.r
  const H = canvas.height - PAD.t - PAD.b

  const x = (t) => PAD.l + (tMax === tMin ? 0.5 : (t - tMin) / (tMax - tMin)) * W
  const y = (v) => PAD.t + (1 - (v - vMin) / (vMax - vMin)) * H

  // сетка + ось Y
  ctx.strokeStyle = 'rgba(128,128,128,0.25)'
  ctx.fillStyle = '#9ca3af'
  ctx.font = '11px system-ui'
  ctx.textAlign = 'right'
  const steps = 4
  for (let i = 0; i <= steps; i++) {
    const v = vMin + ((vMax - vMin) * i) / steps
    const yy = y(v)
    ctx.beginPath()
    ctx.moveTo(PAD.l, yy)
    ctx.lineTo(PAD.l + W, yy)
    ctx.stroke()
    ctx.fillText(v.toFixed(1), PAD.l - 6, yy + 4)
  }

  // серии
  let anyDrawn = false
  for (const s of series) {
    if (s.pts.length < 2) continue
    anyDrawn = true
    ctx.strokeStyle = s.color
    ctx.lineWidth = 2
    ctx.beginPath()
    s.pts.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.v)) : ctx.moveTo(x(p.t), y(p.v))))
    ctx.stroke()
    for (const p of s.pts) {
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.arc(x(p.t), y(p.v), 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  // если точек мало — нарисовать одиночные маркеры
  if (!anyDrawn) {
    for (const s of series) {
      for (const p of s.pts) {
        ctx.fillStyle = s.color
        ctx.beginPath()
        ctx.arc(x(p.t), y(p.v), 4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  // подпись времени
  ctx.textAlign = 'center'
  if (snaps.length && tMax !== tMin) {
    ctx.fillStyle = '#9ca3af'
    ctx.fillText(fmtTime(new Date(tMin).toISOString()), PAD.l, canvas.height - 8)
    ctx.fillText(fmtTime(new Date(tMax).toISOString()), PAD.l + W, canvas.height - 8)
  }
}

function bindChart(snapDays) {
  const select = document.getElementById('chartDay')
  const canvas = document.getElementById('lineChart')
  if (!select || !canvas) return
  select.onchange = () => drawChart(canvas, snapDays, select.value)
  drawChart(canvas, snapDays, select.value)
}

async function renderStats(preloadedHistory) {
  let s
  let h
  try {
    const statsPromise = fetch('/api/stats').then((r) => r.json())
    const historyPromise = preloadedHistory
      ? Promise.resolve(preloadedHistory)
      : fetch('/api/history').then((r) => r.json())
    ;[s, h] = await Promise.all([statsPromise, historyPromise])
  } catch (e) {
    console.error('Не удалось загрузить статистику:', e)
    statsEl.innerHTML = ''
    return
  }
  const snapDays = (h.history ?? []).filter((e) => (e.snapshots ?? []).length)
  statsEl.innerHTML = buildStats(s.stats, s.bankroll, s.bankrollBase, s.byMatchCount, snapDays)
  // Сбой отрисовки графика не должен стирать саму статистику.
  try {
    bindChart(snapDays)
  } catch (e) {
    console.error('Не удалось построить график:', e)
  }
}

// ---------- Загрузка / обновление ----------
async function load() {
  let historyData = null
  try {
    const [totalRes, historyRes] = await Promise.all([fetch('/api/total-day'), fetch('/api/history')])
    render(await totalRes.json())
    historyData = await historyRes.json()
  } catch (e) {
    errorEl.textContent = 'Не удалось получить данные: ' + e.message
    errorEl.hidden = false
  }
  renderHistory(historyData)
  renderStats(historyData)
}

// Ждём завершения фонового обновления (сервер отвечает 202 и работает в фоне).
async function waitForRefresh(timeoutMs = 180000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const data = await (await fetch('/api/progress', { cache: 'no-store' })).json()
      if (!data.refreshing) return true
    } catch {
      // сервер временно недоступен — пробуем ещё раз
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}

async function refresh() {
  btn.disabled = true
  btn.textContent = 'Обновление…'
  renderProgress({ active: true, percent: 2, step: 'Запускаем обновление…', error: null })
  try {
    const res = await fetch('/api/refresh', { method: 'POST' })
    if (!res.ok && res.status !== 202) throw new Error('HTTP ' + res.status)
    renderProgress({ active: true, percent: 2, step: 'Обновляем данные…', error: null })
    await waitForRefresh()
    await load()
  } catch (e) {
    errorEl.textContent = 'Ошибка обновления: ' + e.message
    errorEl.hidden = false
  } finally {
    btn.disabled = false
    btn.textContent = 'Обновить данные'
  }
}

btn.addEventListener('click', refresh)
load()
startProgressPolling()
setInterval(load, REFRESH_MS)
