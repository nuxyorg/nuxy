import {
  LitElement,
  html,
  nothing,
  customElement,
  property,
  type TemplateResult,
} from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { RegexTesterController } from './controller.ts'
import type { HighlightLine, Piece } from './utils/text.ts'
import type { ReplaceResult } from './types.ts'

const STYLES = html`<style>
  nuxy-tool-regex-tester .rt-bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) var(--space-3);
    font-size: var(--font-sm);
    color: var(--text-secondary);
    min-height: 1.6em;
  }
  nuxy-tool-regex-tester .rt-bar__status {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  nuxy-tool-regex-tester .rt-pane {
    box-sizing: border-box;
    height: 100%;
    overflow: auto;
    padding: var(--space-2) var(--space-3);
  }
  nuxy-tool-regex-tester .rt-text {
    font-family: var(--font-mono);
    font-size: var(--font-sm);
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
    color: var(--text-primary);
  }
  nuxy-tool-regex-tester .rt-m {
    background: var(--surface-accent-subtle);
    border-radius: var(--radius-xs);
  }
  nuxy-tool-regex-tester .rt-m--alt {
    background: var(--accent-subtle);
  }
  nuxy-tool-regex-tester .rt-m--sel {
    outline: 1px solid var(--border-accent);
  }
  nuxy-tool-regex-tester .rt-g1 {
    text-decoration: underline 2px var(--syntax-string);
  }
  nuxy-tool-regex-tester .rt-g2 {
    text-decoration: underline 2px var(--syntax-keyword);
  }
  nuxy-tool-regex-tester .rt-g3 {
    text-decoration: underline 2px var(--syntax-number);
  }
  nuxy-tool-regex-tester .rt-g4 {
    text-decoration: underline 2px var(--syntax-function);
  }
  nuxy-tool-regex-tester .rt-caret {
    display: inline-block;
    width: 0;
    height: 1.1em;
    vertical-align: text-bottom;
    border-left: 2px solid var(--color-accent);
  }
  nuxy-tool-regex-tester .rt-changed {
    background: var(--surface-accent-subtle);
  }
  nuxy-tool-regex-tester .rt-explain {
    font-size: var(--font-sm);
    line-height: 1.6;
    color: var(--text-primary);
  }
  nuxy-tool-regex-tester .rt-groups {
    font-family: var(--font-mono);
    font-size: var(--font-xs);
    color: var(--text-secondary);
  }
  nuxy-tool-regex-tester .rt-unset {
    font-style: italic;
    color: var(--text-muted);
  }
  nuxy-tool-regex-tester .rt-stack {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>`

@customElement('nuxy-tool-regex-tester')
export class NuxyToolRegexTesterElement extends LitElement implements NuxyToolElement {
  protected createRenderRoot(): this {
    return this
  }

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: RegexTesterController | null = null
  private _query = ''

  get query(): string {
    return this._query
  }

  set query(value: string) {
    this._query = value ?? ''
    this.controller?.setQuery(this._query)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.style.display = 'flex'
    this.style.flexDirection = 'column'
    this.style.flex = '1'
    this.style.minHeight = '0'
    this.controller = new RegexTesterController(() => this.requestUpdate())
    this.controller.connect()
    this.controller.setQuery(this._query)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
  }

  private piece(p: Piece): TemplateResult | string {
    if (p.match === null) return p.text
    if (p.caret) return html`<span class=${`rt-caret${p.selected ? ' rt-m--sel' : ''}`}></span>`
    const cls = ['rt-m']
    if (p.alt) cls.push('rt-m--alt')
    if (p.selected) cls.push('rt-m--sel')
    if (p.group !== null) cls.push(`rt-g${((p.group - 1) % 4) + 1}`)
    return html`<span class=${cls.join(' ')}>${p.text}</span>`
  }

  private renderText(lines: HighlightLine[], empty: boolean, emptyText: string): TemplateResult {
    if (empty) return html`<nuxy-empty-state message=${emptyText}></nuxy-empty-state>`
    return html`<div class="rt-text">
      ${lines.map(
        (l) => html`<div>${l.pieces.length ? l.pieces.map((p) => this.piece(p)) : '​'}</div>`
      )}
    </div>`
  }

  private renderReplaced(r: ReplaceResult): TemplateResult {
    const parts: Array<TemplateResult | string> = []
    let pos = 0
    for (const s of r.spans) {
      parts.push(r.text.slice(pos, s.start))
      parts.push(html`<span class="rt-changed">${r.text.slice(s.start, s.end)}</span>`)
      pos = s.end
    }
    parts.push(r.text.slice(pos))
    return html`<div class="rt-text">${parts}</div>`
  }

  private renderMatches(c: RegexTesterController): TemplateResult {
    const t = c.t.t
    const rows = c.matchRows
    if (!rows.length)
      return html`<nuxy-empty-state message=${c.status || t('matches.empty')}></nuxy-empty-state>`
    const active = rows.findIndex((r) => r.index === c.state.selected)
    return html`<nuxy-list active-index=${active}>
      ${rows.map(
        (r) =>
          html`<nuxy-list-item ?active=${r.index === c.state.selected}>
            <nuxy-list-item-body>
              <nuxy-list-item-text>${r.text === '' ? '∅' : r.text}</nuxy-list-item-text>
              ${r.groups.length
                ? html`<nuxy-list-item-meta>
                    <span class="rt-groups"
                      >${r.groups.map(
                        (g) =>
                          html`${g.label} →
                          ${g.value === null
                            ? html`<span class="rt-unset">${t('matches.unset')}</span>`
                            : `“${g.value}”`} `
                      )}</span
                    >
                  </nuxy-list-item-meta>`
                : nothing}
            </nuxy-list-item-body>
            <nuxy-tag>${r.position}</nuxy-tag>
          </nuxy-list-item>`
      )}
    </nuxy-list>`
  }

  private renderExplain(c: RegexTesterController): TemplateResult {
    const t = c.t.t
    const redos = c.redos
    const notes = c.notes
    return html`<div class="rt-pane rt-stack">
      ${c.parseError ? html`<nuxy-alert variant="danger">${c.parseError}</nuxy-alert>` : nothing}
      ${redos?.risky
        ? html`<nuxy-callout variant="warning" title=${t('redos.title')}>
            ${t(`redos.${redos.reason}`)}
            ${redos.fix ? t('redos.fix', { fix: redos.fix }) : t('redos.exclusive')}
          </nuxy-callout>`
        : nothing}
      ${notes.length
        ? html`<nuxy-callout variant="info" title=${t('notes.title')}>
            ${notes.map(
              (n) =>
                html`<div>
                  ${t(`notes.${n.id}`)} ·
                  ${t('notes.unsupported', {
                    list: n.unsupported.map((f) => t(`flavour.${f}`)).join(', '),
                  })}
                </div>`
            )}
          </nuxy-callout>`
        : nothing}
      <div class="rt-explain">
        ${c.explainLines.map(
          (l) =>
            html`<div style=${`padding-inline-start: calc(var(--space-4) * ${l.depth})`}>
              ${l.text}
            </div>`
        )}
      </div>
    </div>`
  }

  private renderRight(c: RegexTesterController): TemplateResult {
    const t = c.t.t
    switch (c.state.panel) {
      case 'matches':
        return this.renderMatches(c)
      case 'explain':
        return this.renderExplain(c)
      case 'replace': {
        const r = c.replaced
        return html`<div class="rt-pane">
          ${r
            ? this.renderReplaced(r)
            : html`<nuxy-empty-state message=${t('replace.none')}></nuxy-empty-state>`}
        </div>`
      }
      case 'code':
        return html`<div class="rt-pane rt-stack">
          <nuxy-heading level="3"
            >${t('code.title', { language: t(`language.${c.state.codeLanguage}`) })}</nuxy-heading
          >
          <nuxy-code-block
            .code=${c.code}
            language=${c.state.codeLanguage}
            show-copy="false"
          ></nuxy-code-block>
        </div>`
    }
  }

  private renderLibrary(c: RegexTesterController): TemplateResult {
    const t = c.t.t
    const rows = c.libraryRows
    const sel = c.selectedLibraryRow
    const index = sel ? rows.indexOf(sel) : -1
    let section = ''
    return html`<nuxy-two-panel min-scale="1/4" default-position="2/5">
      <div slot="left">
        <nuxy-list active-index=${index}>
          ${rows.map((r, i) => {
            const header = r.section !== section
            section = r.section
            return html`${header
                ? html`<nuxy-section-header label=${r.section}></nuxy-section-header>`
                : nothing}
              <nuxy-list-item ?active=${i === index}>
                <nuxy-list-item-body>
                  <nuxy-list-item-text>${r.label}</nuxy-list-item-text>
                </nuxy-list-item-body>
              </nuxy-list-item>`
          })}
        </nuxy-list>
      </div>
      <div slot="right">
        ${sel?.entry
          ? html`<div class="rt-pane rt-stack">
              <nuxy-heading level="3">${sel.label}</nuxy-heading>
              <nuxy-code-block
                .code=${sel.meta}
                language="text"
                show-copy="false"
              ></nuxy-code-block>
              <nuxy-text>${t(`library.${sel.entry.id}.limits`)}</nuxy-text>
              <nuxy-section-header label=${t('library.samples')}></nuxy-section-header>
              <div class="rt-text">
                ${sel.entry.matches.map((s) => html`<div><span class="rt-m">${s}</span></div>`)}
                ${sel.entry.rejects.map((s) => html`<div>${s}</div>`)}
              </div>
            </div>`
          : sel
            ? html`<div class="rt-pane">
                <nuxy-code-block
                  .code=${sel.label}
                  language="text"
                  show-copy="false"
                ></nuxy-code-block>
              </div>`
            : nothing}
      </div>
    </nuxy-two-panel>`
  }

  render(): TemplateResult | typeof nothing {
    const c = this.controller
    if (!c) return nothing
    const t = c.t.t
    this.style.direction = c.t.dir
    const s = c.state
    if (s.library) return html`${STYLES}${this.renderLibrary(c)}`
    const redos = c.redos
    return html`
      ${STYLES}
      <div class="rt-bar">
        ${s.editing ? html`<nuxy-tag variant="accent">${t('mode.editing')}</nuxy-tag>` : nothing}
        <nuxy-tag>${t(`flavour.${c.parsed.flavour}`)}</nuxy-tag>
        <nuxy-tag>${t(`panel.${s.panel}`)}</nuxy-tag>
        <span class="rt-bar__status">${c.status}</span>
        ${redos?.risky ? html`<nuxy-tag variant="orange">${t('redos.title')}</nuxy-tag>` : nothing}
      </div>
      <nuxy-two-panel min-scale="1/4" default-position="1/2">
        <div slot="left">
          <div class="rt-pane">${this.renderText(c.highlight, s.text === '', t('text.empty'))}</div>
        </div>
        <div slot="right">${this.renderRight(c)}</div>
      </nuxy-two-panel>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'nuxy-tool-regex-tester': NuxyToolRegexTesterElement
  }
}
