/**
 * Self-contained island page, loaded into the island window as a `data:` URL.
 * It talks to the main process only through `window.nuxyIsland`
 * (`bootstrap/island-bridge.ts`). Text is set with `textContent`; icons are
 * CSS masks over `data:image/svg+xml` URLs, so no markup from extensions is
 * ever parsed into the page.
 *
 * The pill starts as the same 8×8 orange dot as the GNOME panel anchor and
 * springs open into the activity; closing reverses it, then reports back so
 * the window can hide.
 */
export const ISLAND_PAGE_HTML = String.raw`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>Nuxy Island</title>
<style>
  /* Theme-driven: the main process sends the active Nuxy theme's colors and
     tokens with every state, applied as CSS vars on :root (same names as the
     shell). The --isl-* aliases add fallbacks for themes that omit a key. */
  :root {
    --isl-dot: var(--accent, #ff7a1a);
    --isl-bg: var(--bg-base, #0b0b0c);
    --isl-frame: var(--shell-frame, var(--border-default, rgba(255, 255, 255, 0.08)));
    --isl-frame-w: var(--shell-frame-width, 1px);
    --isl-radius: var(--radius-xl, 22px);
    --isl-radius-inner: var(--radius-md, 10px);
    --isl-title: var(--text-primary, #f5f5f5);
    --isl-body: var(--text-secondary, #a1a1aa);
    --isl-chip: var(--surface-accent, rgba(255, 255, 255, 0.1));
    /* Same hover as the shell's list items: light fill + 1px border. */
    --isl-hover-bg: var(--highlight-bg, var(--syntax-comment, rgba(255, 255, 255, 0.08)));
    --isl-hover-border: var(--highlight-border, transparent);
    --isl-hover-radius: var(--radius-md, 8px);
    --isl-lyric-on: var(--text-primary, #ffffff);
    --isl-lyric-off: var(--text-dim, rgba(255, 255, 255, 0.38));
    /* Local Motion token mirror (Island has no ui-default). Keep in sync with
       extensions/shared/motion.ts / ui-default base.css. No overshoot easings. */
    --motion-duration-fast: 100ms;
    --motion-duration-normal: 150ms;
    --motion-duration-moderate: 200ms;
    --motion-ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    --motion-ease-standard: cubic-bezier(0.4, 0, 0.2, 1);
    --isl-open: var(--motion-ease-out);
    --isl-close: var(--motion-ease-standard);
  }
  html, body {
    margin: 0;
    height: 100%;
    background: transparent;
    overflow: hidden;
    font: 13px/1.35 var(--font-sans, system-ui, -apple-system, 'Segoe UI', sans-serif);
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  body { position: relative; }

  /* Closed: the same small accent dot as the panel anchor. */
  /* Positioned in window coordinates: closed = exactly on the panel dot,
     open = beyond the panel. left/top animate with the size, so it slides. */
  .pill {
    position: absolute;
    left: 0;
    top: 0;
    width: 8px;
    height: 8px;
    border-radius: min(var(--isl-radius), 4px);
    background: var(--isl-dot);
    box-shadow: inset 0 0 0 0 var(--isl-frame);
    overflow: hidden;
    cursor: pointer;
    opacity: 1;
    transition:
      left var(--motion-duration-moderate) var(--isl-close),
      top var(--motion-duration-moderate) var(--isl-close),
      width var(--motion-duration-moderate) var(--isl-close),
      height var(--motion-duration-moderate) var(--isl-close),
      border-radius var(--motion-duration-moderate) var(--isl-close),
      background-color var(--motion-duration-normal) ease,
      box-shadow var(--motion-duration-normal) ease,
      opacity var(--motion-duration-fast) ease;
  }
  .pill.hidden { opacity: 0; transition: none; }
  /* Open: theme surface + shell-frame border (2px accent square in the cursor theme). */
  .pill.open {
    background: var(--isl-bg);
    border-radius: var(--isl-radius);
    box-shadow: inset 0 0 0 var(--isl-frame-w) var(--isl-frame);
    transition:
      left var(--motion-duration-moderate) var(--isl-open),
      top var(--motion-duration-moderate) var(--isl-open),
      width var(--motion-duration-moderate) var(--isl-open),
      height var(--motion-duration-moderate) var(--isl-open),
      border-radius var(--motion-duration-moderate) var(--isl-open),
      background-color var(--motion-duration-fast) ease,
      box-shadow var(--motion-duration-moderate) ease,
      opacity var(--motion-duration-fast) ease;
  }

  .content {
    position: absolute;
    left: 0;
    top: 0;
    width: max-content;
    min-width: 220px;
    max-width: 380px;
    box-sizing: border-box;
    padding: 12px 20px 12px 12px;
    opacity: 0;
    transition: opacity var(--motion-duration-fast) ease;
  }
  .row { display: flex; align-items: center; gap: 12px; }
  .icon {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: var(--isl-radius-inner);
    background: var(--isl-chip);
    display: grid;
    place-items: center;
  }
  .icon > i {
    width: 20px;
    height: 20px;
    background: var(--isl-dot);
    -webkit-mask: var(--mask) center / contain no-repeat;
  }
  .icon.dot > i { width: 10px; height: 10px; border-radius: min(var(--isl-radius-inner), 5px); -webkit-mask: none; }
  .text { min-width: 0; }
  .title {
    color: var(--isl-title);
    font-weight: 600;
    font-size: 14px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .body {
    color: var(--isl-body);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .actions { display: flex; gap: 8px; margin: 10px 0 0 48px; }
  .actions button {
    font: inherit;
    font-weight: 500;
    color: var(--isl-title);
    background: var(--isl-chip);
    border: 1px solid transparent;
    border-radius: var(--isl-hover-radius);
    padding: 4px 12px;
    cursor: pointer;
  }
  .actions button:hover { background: var(--isl-hover-bg); border-color: var(--isl-hover-border); }

  .content.overview { padding: 10px 14px 10px 10px; min-width: 260px; }
  .overview .row { padding: 3px; border: 1px solid transparent; border-radius: var(--isl-hover-radius); }
  .overview .row + .row { margin-top: 2px; }
  .overview .row.link:hover { background: var(--isl-hover-bg); border-color: var(--isl-hover-border); }
  .overview .icon { width: 30px; height: 30px; }
  .overview .icon > i { width: 16px; height: 16px; }
  .count {
    margin-left: auto;
    padding-left: 14px;
    min-width: 5ch;
    text-align: right;
    color: var(--isl-dot);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .clock .title { font-size: 20px; font-variant-numeric: tabular-nums; }

  /* Live line: one row, words fill from --isl-lyric-off to --isl-lyric-on. */
  .content.live { min-width: 120px; max-width: 400px; padding: 8px 10px 8px 14px; }
  .live .row { gap: 10px; }
  .live .icon { width: 22px; height: 22px; background: none; }
  .live .icon > i { width: 16px; height: 16px; }
  .live .lyric { min-width: 0; flex: 1; overflow: hidden; position: relative; }
  .live .track {
    display: inline-block;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 600;
  }
  .live .track.in { animation: lyric-in var(--motion-duration-moderate) var(--isl-close); }
  .live .track.out {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    animation: lyric-out var(--motion-duration-moderate) var(--isl-close) forwards;
  }
  @keyframes lyric-in {
    from { opacity: 0; translate: 0 10px; }
    to { opacity: 1; translate: 0 0; }
  }
  @keyframes lyric-out {
    from { opacity: 1; translate: 0 0; }
    to { opacity: 0; translate: 0 -10px; }
  }
  .live .w {
    background: linear-gradient(90deg, var(--isl-lyric-on) var(--p, 0%), var(--isl-lyric-off) var(--p, 0%));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .live .ctl { display: flex; gap: 4px; flex: none; }
  .live .ctl button {
    font: inherit;
    font-size: 12px;
    color: var(--isl-title);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--isl-hover-radius);
    min-width: 30px;
    height: 30px;
    padding: 0 6px;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .live .ctl button:hover { background: var(--isl-hover-bg); border-color: var(--isl-hover-border); }
  .live .ctl button > i {
    width: 16px;
    height: 16px;
    background: var(--isl-title);
    -webkit-mask: var(--mask) center / contain no-repeat;
  }

  /* Media card: artwork + title/subtitle + buttons, the lyric line below. */
  .pill.open.card { border-radius: min(var(--isl-radius), 12px); }
  .content.live.card { width: 360px; min-width: 360px; max-width: 360px; padding: 10px 12px 12px 10px; }
  .card .head { display: flex; align-items: center; gap: 10px; }
  .card .art {
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: min(var(--isl-radius-inner), 6px);
    background: var(--isl-chip) center / cover no-repeat;
    display: grid;
    place-items: center;
  }
  .card .art > i {
    width: 20px;
    height: 20px;
    background: var(--isl-dot);
    -webkit-mask: var(--mask) center / contain no-repeat;
  }
  /* Lines under the cover, out of the flow (no layout shift); visible only while switching with the wheel. */
  .card .head { position: relative; }
  .card .pager {
    position: absolute;
    left: 0;
    top: 100%;
    width: 44px;
    margin-top: 4px;
    display: flex;
    flex-direction: row;
    justify-content: center;
    gap: 3px;
    opacity: 0;
    transition: opacity var(--motion-duration-normal) ease;
    pointer-events: none;
  }
  .card .pager.show { opacity: 1; transition-duration: var(--motion-duration-fast); }
  .card .pager i {
    width: 8px;
    height: 2px;
    border-radius: 1px;
    background: var(--isl-body);
    opacity: 0.7;
  }
  .card .pager i.on { width: 12px; opacity: 1; background: var(--isl-dot); }
  .card .meta { min-width: 0; flex: 1; }
  .card .meta .t {
    color: var(--isl-title);
    font-weight: 600;
    font-size: 14px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card .meta .s {
    color: var(--isl-body);
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card .ctl { gap: 2px; }
  .card .ctl button { min-width: 34px; height: 34px; }
  .card .ctl button > i { width: 18px; height: 18px; }
  .card .lyric { display: block; margin: 10px 2px 0; }
  .card .lyric.empty { display: none; }
  .card .track { font-size: 13px; }

  /* Effective mode is written to <html data-animations> from config ∩ OS. */
  :root[data-animations="off"] *,
  :root[data-animations="off"] *::before,
  :root[data-animations="off"] *::after {
    animation: none !important;
    transition: none !important;
  }
  :root[data-animations="reduced"] .pill,
  :root[data-animations="reduced"] .live .track {
    transition-duration: 0ms !important;
    animation: none !important;
  }
  :root[data-animations="reduced"] .content,
  :root[data-animations="reduced"] .card .pager {
    transition-duration: var(--motion-duration-fast) !important;
  }
</style>
</head>
<body>
<div class="pill hidden" id="pill"><div class="content" id="content"></div></div>
<script>
  const bridge = window.nuxyIsland
  const pill = document.getElementById('pill')
  const content = document.getElementById('content')
  let currentId = null
  let token = 0

  // Local Motion mirror — keep in sync with extensions/shared/motion.ts
  const Motion = {
    duration: { fast: 100, normal: 150, moderate: 200 },
  }
  function resolveAnimationsMode(config, osReduced) {
    const cfg = config === 'reduced' || config === 'off' ? config : 'full'
    if (cfg === 'off') return 'off'
    if (cfg === 'reduced' || osReduced) return 'reduced'
    return 'full'
  }
  function applyAnimations(config) {
    const osReduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    document.documentElement.setAttribute('data-animations', resolveAnimationsMode(config, osReduced))
  }

  const later = (ms, t, fn) => setTimeout(() => { if (t === token) fn() }, ms)

  const pad = (n) => String(n).padStart(2, '0')
  function remaining(endsAt) {
    let s = Math.max(0, Math.round((endsAt - Date.now()) / 1000))
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    const m = Math.floor((s % 3600) / 60)
    s = s % 60
    if (d > 0) return d + 'd ' + h + 'h'
    if (h > 0) return h + ':' + pad(m) + ':' + pad(s)
    return m + ':' + pad(s)
  }
  function tick() {
    for (const el of content.querySelectorAll('[data-ends]')) {
      el.textContent = remaining(Number(el.dataset.ends))
    }
    const clock = content.querySelector('[data-clock]')
    if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  setInterval(tick, 1000)

  function iconEl(src) {
    const icon = document.createElement('div')
    icon.className = src ? 'icon' : 'icon dot'
    const glyph = document.createElement('i')
    if (src) glyph.style.setProperty('--mask', 'url("' + src + '")')
    icon.append(glyph)
    return icon
  }

  function textEl(titleText, bodyText) {
    const text = document.createElement('div')
    text.className = 'text'
    const title = document.createElement('div')
    title.className = 'title'
    title.textContent = titleText
    text.append(title)
    if (bodyText) {
      const body = document.createElement('div')
      body.className = 'body'
      body.textContent = bodyText
      text.append(body)
    }
    return text
  }

  function buildOverview(view) {
    content.classList.add('overview')
    if (!view.items.length) {
      const row = document.createElement('div')
      row.className = 'row clock'
      const now = new Date()
      const text = textEl('', now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))
      text.firstChild.dataset.clock = ''
      row.append(iconEl(null), text)
      content.append(row)
      tick()
      return
    }
    for (const item of view.items) {
      const row = document.createElement('div')
      row.className = 'row link'
      row.append(iconEl(item.icon), textEl(item.title, item.body))
      if (typeof item.endsAt === 'number') {
        const count = document.createElement('div')
        count.className = 'count'
        count.dataset.ends = String(item.endsAt)
        row.append(count)
      }
      row.addEventListener('click', (e) => {
        e.stopPropagation()
        if (currentId) bridge.interact({ id: currentId, action: item.extId })
      })
      content.append(row)
    }
    tick()
  }

  // ── Live line ─────────────────────────────────────────────────────────────
  // { key, clock, words: [{ el, start, end, v }], box, track, shift }
  let live = null
  let raf = 0
  const frame = window.requestAnimationFrame
    ? (fn) => window.requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 16)
  const cancelFrame = window.cancelAnimationFrame
    ? (id) => window.cancelAnimationFrame(id)
    : (id) => clearTimeout(id)

  function stopLive() {
    if (raf) cancelFrame(raf)
    raf = 0
    live = null
  }

  function clockAt(c) {
    return c ? c.elapsed + (Date.now() - c.at) * c.rate : 0
  }

  // Long lines page half a window at a time (1-4, 3-6, 5-8, 7-10). The slide
  // is a function of the clock, so it is never behind the words: it runs while
  // the last fully visible word is sung and ends just before the next one.
  const SLIDE_LEAD = 80
  const MIN_SLIDE = 300

  function planPages(words, boxW, trackW) {
    if (!boxW || trackW <= boxW) return []
    const max = trackW - boxW
    const steps = []
    let p = 0
    let prevEnd = -Infinity
    while (p < max) {
      // Next page start: the word boundary nearest half a window on.
      const target = p + boxW / 2
      let best = null
      for (const w of words) {
        if (w.left <= p) continue
        if (!best || Math.abs(w.left - target) < Math.abs(best.left - target)) best = w
      }
      const next = Math.min(max, best ? best.left : max)
      if (next <= p) break
      // Trigger: the first word the current page does not fully show.
      const ti = words.findIndex((w) => w.right > p + boxW)
      if (ti < 0) break
      const trig = words[ti]
      const prev = words[ti - 1]
      const end = Math.max(prevEnd, trig.start - SLIDE_LEAD)
      const begin = Math.max(prevEnd, end - Math.max(prev ? prev.end - prev.start : 0, MIN_SLIDE))
      steps.push({ from: p, to: next, begin, end })
      prevEnd = end
      p = next
    }
    return steps
  }

  function shiftAt(steps, t) {
    let shift = 0
    for (const st of steps) {
      if (t >= st.end) {
        shift = st.to
        continue
      }
      if (t > st.begin) {
        const x = (t - st.begin) / (st.end - st.begin)
        return st.from + (st.to - st.from) * x * x * (3 - 2 * x)
      }
      return st.from
    }
    return shift
  }

  function paint() {
    raf = 0
    if (!live) return
    const t = clockAt(live.clock)
    for (const w of live.words) {
      const p =
        w.end > w.start ? Math.max(0, Math.min(1, (t - w.start) / (w.end - w.start))) : t >= w.start ? 1 : 0
      const v = (p * 100).toFixed(1) + '%'
      if (w.v !== v) {
        w.el.style.setProperty('--p', v)
        w.v = v
      }
    }
    // Re-plan when the measured widths change (fonts, theme, first layout).
    const boxW = live.box.offsetWidth
    const trackW = live.track.offsetWidth
    const planKey = boxW + ':' + trackW
    if (live.planKey !== planKey) {
      const base = live.track.offsetLeft
      for (const w of live.words) {
        w.left = w.el.offsetLeft - base
        w.right = w.left + w.el.offsetWidth
      }
      live.steps = planPages(live.words, boxW, trackW)
      live.planKey = planKey
    }
    const shift = Math.round(shiftAt(live.steps, t))
    if (shift !== live.shift) {
      live.track.style.transform = shift ? 'translateX(' + -shift + 'px)' : ''
      live.shift = shift
    }
    if (live.clock && live.clock.rate > 0) raf = frame(paint)
  }

  function schedulePaint() {
    if (raf) cancelFrame(raf)
    raf = frame(paint)
  }

  function liveActions(view) {
    const ctl = document.createElement('div')
    ctl.className = 'ctl'
    for (const a of view.actions || []) {
      const b = document.createElement('button')
      b.setAttribute('aria-label', a.label)
      b.title = a.label
      if (a.icon) {
        const glyph = document.createElement('i')
        glyph.style.setProperty('--mask', 'url("' + a.icon + '")')
        b.append(glyph)
      } else {
        b.textContent = a.label
      }
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        if (currentId) bridge.interact({ id: currentId, action: a.id })
      })
      ctl.append(b)
    }
    return ctl
  }

  function lineTrack(view, animate) {
    const hasLine = !!view.text
    const words =
      view.words && view.words.length ? view.words : hasLine ? [{ text: view.text, start: -1, end: -1 }] : []
    const track = document.createElement('span')
    track.className = animate ? 'track in' : 'track'
    const spans = []
    words.forEach((w, i) => {
      if (i > 0) track.append(document.createTextNode(' '))
      const el = document.createElement('span')
      el.className = 'w'
      el.textContent = w.text
      track.append(el)
      spans.push({ el, start: w.start, end: w.end, v: '' })
    })
    return { track, spans }
  }

  function lyricBox(view, animate) {
    const box = document.createElement('div')
    box.className = view.text ? 'lyric' : 'lyric empty'
    const { track, spans } = lineTrack(view, animate)
    box.append(track)
    return { box, track, spans }
  }

  const LINE_OUT_MS = Motion.duration.moderate

  /**
   * Same card, next line: the old line leaves upwards while the new one rolls
   * in from below; with no next line the row folds once the old one is gone.
   */
  function rollLine(view, lineKey, headKey) {
    const box = live.box
    const old = live.track
    stopLive()
    old.classList.remove('in')
    old.classList.add('out')
    setTimeout(() => old.remove(), LINE_OUT_MS)
    const { track, spans } = lineTrack(view, true)
    if (view.text) {
      box.classList.remove('empty')
      box.append(track)
    } else {
      setTimeout(() => {
        if (live && live.box === box && !live.words.length) {
          box.classList.add('empty')
          fit()
        }
      }, LINE_OUT_MS)
    }
    content.querySelector('.ctl').replaceWith(liveActions(view))
    live = { key: lineKey, headKey, clock: view.clock || null, words: spans, box, track, shift: 0, steps: [], planKey: '' }
    paint()
    if (view.text) fit()
  }

  /** Media-card header: artwork, title / subtitle, buttons. */
  function cardHead(view) {
    const head = document.createElement('div')
    head.className = 'head'
    if (view.pager && view.pager.count > 1) {
      const pager = document.createElement('div')
      pager.className = Date.now() < pagerUntil ? 'pager show' : 'pager'
      for (let i = 0; i < view.pager.count; i++) {
        const dot = document.createElement('i')
        if (i === view.pager.index) dot.className = 'on'
        pager.append(dot)
      }
      head.append(pager)
    }
    const art = document.createElement('div')
    art.className = 'art'
    // artwork is validated by the main process as a base64 png/jpeg data URL.
    if (view.artwork) art.style.backgroundImage = 'url("' + view.artwork + '")'
    else if (view.icon) art.style.setProperty('--mask', 'url("' + view.icon + '")')
    if (!view.artwork && view.icon) art.append(document.createElement('i'))
    const meta = document.createElement('div')
    meta.className = 'meta'
    const t = document.createElement('div')
    t.className = 't'
    t.textContent = view.title
    meta.append(t)
    if (view.subtitle) {
      const sub = document.createElement('div')
      sub.className = 's'
      sub.textContent = view.subtitle
      meta.append(sub)
    }
    head.append(art, meta, liveActions(view))
    return head
  }

  function buildLive(view) {
    const lineKey = JSON.stringify([view.text, view.words || null, view.title ? null : view.icon || null])
    const card = !!view.title
    const headKey = card
      ? JSON.stringify([view.title, view.subtitle || '', view.artwork || '', view.icon || '', view.pager || null])
      : ''
    const isLive = live && content.classList.contains('live')
    if (isLive && live.key === lineKey && live.headKey === headKey) {
      // Same line: resync the clock and refresh the buttons only.
      live.clock = view.clock || null
      content.querySelector('.ctl').replaceWith(liveActions(view))
      schedulePaint()
      return
    }
    const animate = !!live
    if (card && isLive && live.headKey === headKey) {
      // Same track, new line: keep the header, roll the lyric row.
      rollLine(view, lineKey, headKey)
      return
    }
    stopLive()
    content.replaceChildren()
    content.classList.remove('overview', 'card')
    content.classList.add('live')
    pill.classList.toggle('card', card)
    if (card) content.classList.add('card')
    const { box, track, spans } = lyricBox(view, animate)
    if (card) {
      content.append(cardHead(view), box)
    } else {
      const row = document.createElement('div')
      row.className = 'row'
      if (view.icon) row.append(iconEl(view.icon))
      row.append(box, liveActions(view))
      content.append(row)
    }
    live = { key: lineKey, headKey, clock: view.clock || null, words: spans, box, track, shift: 0, steps: [], planKey: '' }
    paint()
  }

  function build(view) {
    if (view.live) return buildLive(view)
    stopLive()
    content.replaceChildren()
    content.classList.remove('overview', 'live', 'card')
    pill.classList.remove('card')
    if (view.id === 'overview') return buildOverview(view)
    const row = document.createElement('div')
    row.className = 'row'
    row.append(iconEl(view.icon), textEl(view.title, view.body))
    content.append(row)
    if (view.actions && view.actions.length) {
      const actions = document.createElement('div')
      actions.className = 'actions'
      for (const a of view.actions) {
        const b = document.createElement('button')
        b.textContent = a.label
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          if (currentId) bridge.interact({ id: currentId, action: a.id })
        })
        actions.append(b)
      }
      content.append(actions)
    }
  }

  const GAP = 6
  const DOT = 8
  /** Longest wait for the compositor's placement report before opening anyway. */
  const PLACEMENT_WAIT_MS = 300
  let awaitingPlacement = false
  let layout = { dot: { x: 0, y: 0, width: DOT, height: DOT }, panelEdge: 0, width: 420, height: 240 }
  let edge = 'bottom'
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

  function place(r) {
    pill.style.left = Math.round(r.left) + 'px'
    pill.style.top = Math.round(r.top) + 'px'
    pill.style.width = Math.round(r.w) + 'px'
    pill.style.height = Math.round(r.h) + 'px'
  }

  /** The closed pill covers the panel dot exactly. */
  function closedRect() {
    const d = layout.dot
    return { left: d.x + (d.width - DOT) / 2, top: d.y + (d.height - DOT) / 2, w: DOT, h: DOT }
  }

  /** The open island sits GAP beyond the panel, centered on the dot. */
  function openRect(w, h) {
    const d = layout.dot
    const left = clamp(d.x + d.width / 2 - w / 2, 0, layout.width - w)
    const top = clamp(d.y + d.height / 2 - h / 2, 0, layout.height - h)
    switch (edge) {
      case 'top':
        return { left, top: Math.min(layout.height - h, layout.panelEdge + GAP), w, h }
      case 'left':
        return { left: Math.min(layout.width - w, layout.panelEdge + GAP), top, w, h }
      case 'right':
        return { left: Math.max(0, layout.panelEdge - GAP - w), top, w, h }
      default:
        return { left, top: Math.max(0, layout.panelEdge - GAP - h), w, h }
    }
  }

  function fit() {
    place(openRect(content.offsetWidth, content.offsetHeight))
  }

  function open(view) {
    edge = view.edge
    if (view.layout) layout = view.layout
    const wasOpen = currentId !== null
    const sameId = currentId === view.id
    currentId = view.id
    if (sameId) {
      // Same activity: refresh content / re-anchor (e.g. the real window
      // position arrived) without restarting the animation.
      build(view)
      if (awaitingPlacement) {
        if (layout.placed !== false) reveal(token)
        return
      }
      if (pill.classList.contains('open')) fit()
      else place(closedRect())
      return
    }
    // Only a new activity restarts the animation (and cancels pending steps).
    const t = ++token
    if (wasOpen && !awaitingPlacement) {
      content.style.opacity = '0'
      later(Motion.duration.fast, t, () => {
        build(view)
        fit()
        content.style.opacity = '1'
      })
      return
    }
    build(view)
    // The window was just mapped and the compositor has not reported where it
    // landed: it may still sit where it was first mapped (mutter centers new
    // windows), so drawing now would open the island from the wrong corner and
    // slide it across. Stay hidden until the placement arrives (or a timeout).
    if (pill.classList.contains('hidden') && layout.placed === false) {
      awaitingPlacement = true
      later(PLACEMENT_WAIT_MS, t, () => reveal(t))
      return
    }
    reveal(t)
  }

  function reveal(t) {
    awaitingPlacement = false
    // First show: the pill still sits at 0,0 with transitions off. Snap it onto
    // the dot before transitions come back, or it slides in from the top-left.
    if (pill.classList.contains('hidden')) pill.style.transition = 'none'
    pill.classList.remove('hidden', 'open')
    place(closedRect())
    void pill.offsetWidth
    pill.style.transition = ''
    later(16, t, () => {
      pill.classList.add('open')
      fit()
      later(Motion.duration.moderate, t, () => { content.style.opacity = '1' })
    })
  }

  function close(gen) {
    stopLive()
    const t = ++token
    currentId = null
    awaitingPlacement = false
    content.style.opacity = '0'
    later(Motion.duration.fast, t, () => {
      pill.classList.remove('open')
      place(closedRect())
      // Stay on the dot as the accent square until the window hides; the panel
      // dot takes over from there.
      later(Motion.duration.moderate, t, () => bridge.closed(gen))
    })
  }

  // Page dots only appear while the user switches with the wheel.
  const PAGER_VISIBLE_MS = 1500
  let pagerUntil = 0
  let pagerTimer = 0
  function showPager() {
    pagerUntil = Date.now() + PAGER_VISIBLE_MS
    const el = content.querySelector('.pager')
    if (el) el.classList.add('show')
    clearTimeout(pagerTimer)
    pagerTimer = setTimeout(() => {
      const dots = content.querySelector('.pager')
      if (dots) dots.classList.remove('show')
    }, PAGER_VISIBLE_MS)
  }

  // Wheel over a live activity: one step per gesture (trackpads send many
  // small deltas), then a short cooldown.
  const WHEEL_STEP = 40
  const WHEEL_COOLDOWN_MS = 300
  let wheelAcc = 0
  let wheelBlockedUntil = 0
  pill.addEventListener(
    'wheel',
    (e) => {
      if (!live || !currentId) return
      e.preventDefault()
      const now = Date.now()
      if (now < wheelBlockedUntil) return
      wheelAcc += e.deltaMode === 0 ? e.deltaY : e.deltaY * WHEEL_STEP
      if (Math.abs(wheelAcc) < WHEEL_STEP) return
      bridge.interact({ id: currentId, scroll: wheelAcc > 0 ? 1 : -1 })
      wheelAcc = 0
      wheelBlockedUntil = now + WHEEL_COOLDOWN_MS
      showPager()
    },
    { passive: false }
  )

  pill.addEventListener('click', (e) => {
    e.stopPropagation()
    if (currentId) bridge.interact({ id: currentId })
  })
  // The window is larger than the island; its transparent area still catches
  // clicks. Treat those like a click elsewhere on the screen.
  document.addEventListener('click', () => {
    if (currentId) bridge.dismiss()
  })

  const VAR_NAME = /^[A-Za-z0-9-]{1,64}$/
  let themeKeys = []
  function applyTheme(theme) {
    if (!theme) return
    const root = document.documentElement.style
    for (const k of themeKeys) if (!(k in theme)) root.removeProperty('--' + k)
    themeKeys = []
    for (const [k, v] of Object.entries(theme)) {
      if (!VAR_NAME.test(k) || typeof v !== 'string') continue
      root.setProperty('--' + k, v)
      themeKeys.push(k)
    }
  }

  bridge.onState((msg) => {
    if (msg.view) {
      applyAnimations(msg.view.animations)
      applyTheme(msg.view.theme)
      open(msg.view)
    } else close(msg.gen)
  })
  bridge.ready()
</script>
</body>
</html>
`
