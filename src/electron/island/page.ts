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
    --isl-chip-hover: var(--omnibar-selection, rgba(255, 255, 255, 0.18));
    --isl-open: cubic-bezier(0.2, 1.12, 0.35, 1);
    --isl-close: cubic-bezier(0.4, 0, 0.2, 1);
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
      left 280ms var(--isl-close),
      top 280ms var(--isl-close),
      width 280ms var(--isl-close),
      height 280ms var(--isl-close),
      border-radius 280ms var(--isl-close),
      background-color 160ms ease 120ms,
      box-shadow 160ms ease,
      opacity 140ms ease;
  }
  .pill.hidden { opacity: 0; transition: none; }
  /* Open: theme surface + shell-frame border (2px accent square in the cursor theme). */
  .pill.open {
    background: var(--isl-bg);
    border-radius: var(--isl-radius);
    box-shadow: inset 0 0 0 var(--isl-frame-w) var(--isl-frame);
    transition:
      left 440ms var(--isl-open),
      top 440ms var(--isl-open),
      width 440ms var(--isl-open),
      height 440ms var(--isl-open),
      border-radius 300ms ease,
      background-color 120ms ease,
      box-shadow 200ms ease 60ms,
      opacity 120ms ease;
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
    transition: opacity 140ms ease;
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
    border: 0;
    border-radius: var(--radius-sm, 999px);
    padding: 5px 12px;
    cursor: pointer;
  }
  .actions button:hover { background: var(--isl-chip-hover); }

  .content.overview { padding: 10px 14px 10px 10px; min-width: 260px; }
  .overview .row { padding: 4px 4px; border-radius: var(--isl-radius-inner); }
  .overview .row + .row { margin-top: 2px; }
  .overview .row.link:hover { background: var(--isl-chip); }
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

  @media (prefers-reduced-motion: reduce) {
    .pill, .content { transition-duration: 1ms !important; }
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

  function build(view) {
    content.replaceChildren()
    content.classList.remove('overview')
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
      if (pill.classList.contains('open')) fit()
      else place(closedRect())
      return
    }
    // Only a new activity restarts the animation (and cancels pending steps).
    const t = ++token
    if (wasOpen) {
      content.style.opacity = '0'
      later(140, t, () => {
        build(view)
        fit()
        content.style.opacity = '1'
      })
      return
    }
    build(view)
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
      later(200, t, () => { content.style.opacity = '1' })
    })
  }

  function close(gen) {
    const t = ++token
    currentId = null
    content.style.opacity = '0'
    later(110, t, () => {
      pill.classList.remove('open')
      place(closedRect())
      // Stay on the dot as the accent square until the window hides; the panel
      // dot takes over from there.
      later(300, t, () => bridge.closed(gen))
    })
  }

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
    if (msg.view) applyTheme(msg.view.theme)
    if (msg.view) open(msg.view)
    else close(msg.gen)
  })
  bridge.ready()
</script>
</body>
</html>
`
