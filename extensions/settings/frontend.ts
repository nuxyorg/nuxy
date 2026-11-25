import { LitElement, html, css, nothing, customElement, property, ref } from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
import { prefersReducedMotion, SLIDE_MS, slidePages } from '../shared/slide.ts'
import { DeeplinkTracker } from '../shared/deeplink-tracker.ts'
import { SettingsController } from './controller.ts'
import { handleSettingsInputKeydown, handleListAddInputKeydown } from './utils/input-keydown.ts'
import { isBooleanRow, resolveExtInputType } from './utils/settings-options.ts'
import { resolvePriorityListItems } from './utils/priority-list.ts'
import type { AnyRow, RenderSection } from './types.ts'

interface NuxyInputElement extends HTMLElement {
  nativeInput: HTMLInputElement | null
}

const TAG = 'nuxy-tool-settings'

@customElement(TAG)
export class NuxyToolSettingsElement extends LitElement implements NuxyToolElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    nuxy-two-panel {
      flex: 1;
      min-height: 0;
    }

    .nuxy-settings-viewport {
      display: grid;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      align-content: start;
    }

    .nuxy-settings-page {
      grid-area: 1 / 1;
      min-width: 0;
      min-height: 0;
      will-change: transform, opacity;
    }

    .nuxy-settings-page--leaving {
      pointer-events: none;
    }

    nuxy-scroll-area {
      flex: 1;
      min-height: 0;
    }

    .nuxy-settings-language-hint {
      padding: 2px 12px 10px;
      font-size: 0.75em;
      opacity: 0.45;
    }

    .nuxy-settings-remove-hint {
      font-size: 0.75em;
      opacity: 0.35;
    }

    .nuxy-settings-ext-description {
      font-size: 0.75em;
      opacity: 0.6;
    }

    nuxy-list-item.nuxy-settings-priority-row {
      align-items: flex-start;
    }

    nuxy-list-item.nuxy-settings-priority-row nuxy-list-item-body {
      flex: 1;
      min-width: 0;
    }

    nuxy-input.nuxy-settings-input--color {
      width: 2.5em;
    }
    nuxy-input.nuxy-settings-input--text {
      width: 10em;
    }
  `

  @property({ type: String })
  declare committedQuery: string
  @property({ type: String })
  declare extensionId: string

  private controller: SettingsController | null = null
  private _query = ''
  /** Panel deeplinks (`nuxy://settings/…`) can arrive while Settings stays open. */
  private readonly _deeplink = new DeeplinkTracker(() =>
    this.controller ? { apply: (path) => this.controller!.selectPanelFromDeeplinkPath(path) } : null
  )
  /** Section whose page is sliding out; kept until the animation ends. */
  private leaving: RenderSection | null = null
  /** Consumed in `updated` so a mid-slide reload does not restart the WAAPI. */
  private pendingSlide: 1 | -1 | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null
  private lastSection: RenderSection | null = null
  private currentPageEl: HTMLElement | null = null
  private leavingPageEl: HTMLElement | null = null

  get query(): string {
    return this._query
  }

  set query(value: string) {
    const next = value ?? ''
    if (this._query === next) return
    this._query = next
    this.controller?.setFilterQuery(next)
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.controller = new SettingsController(() => this.onControllerUpdate())
    this.controller.connect()
    if (this._query) this.controller.setFilterQuery(this._query)
    this._deeplink.sync(this.committedQuery)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = null
    this.leaving = null
    this.pendingSlide = null
    this.lastSection = null
    this.controller?.disconnect()
    this.controller = null
    this._deeplink.reset()
  }

  private onControllerUpdate(): void {
    const c = this.controller
    if (!c) return
    const nextId = c.effectiveSectionId
    const sections = c.computedMeta?.sectionsToRender ?? []
    const next = sections.find((s) => s.id === nextId) ?? null
    const dir = c.state.slideDir
    if (
      dir !== null &&
      next &&
      this.lastSection &&
      this.lastSection.id !== next.id &&
      !prefersReducedMotion()
    ) {
      this.leaving = this.lastSection
      this.pendingSlide = dir
    }
    this.lastSection = next
    this.requestUpdate()
  }

  /**
   * Deeplink round-trip: `nuxy://settings/extension/:extId` arrives as
   * `committedQuery = "extension/:extId"` (the deeplink path, forwarded
   * verbatim by nuxy-tool-host). Selects the matching extension panel when
   * the path matches that shape; no-ops otherwise.
   *
   * The target extension's section may not exist yet on the first attempt —
   * its settings schema loads asynchronously in the controller — so this
   * keeps retrying on every update until `selectPanelFromDeeplinkPath`
   * reports success, rather than gating on a single `committedQuery` change.
   */
  protected updated(): void {
    this._deeplink.sync(this.committedQuery)
    const c = this.controller
    const dir = this.pendingSlide
    if (!c || !this.leaving || dir === null) return
    this.pendingSlide = null
    slidePages(this.currentPageEl, this.leavingPageEl, dir)
    if (this.leaveTimer !== null) clearTimeout(this.leaveTimer)
    this.leaveTimer = setTimeout(() => {
      this.leaveTimer = null
      this.leaving = null
      c.clearSlideDir()
      this.requestUpdate()
    }, SLIDE_MS)
  }

  render() {
    if (!this.controller) return nothing

    const meta = this.controller.computedMeta
    if (!meta) return nothing

    const effectiveSectionId = this.controller.effectiveSectionId
    const sections = meta.sectionsToRender
    const sectionIndex = sections.findIndex((s) => s.id === effectiveSectionId)
    const selectedSection = sectionIndex >= 0 ? sections[sectionIndex] : null
    const { focusedPanel } = this.controller.state

    return html`
      <nuxy-two-panel min-scale="1/4" default-position="1/6">
        <div>
          <nuxy-list
            active-index=${focusedPanel === 'left' ? sectionIndex : -1}
            current-index=${sectionIndex}
          >
            ${sections.map(
              (section) => html`
                <nuxy-list-item
                  class="nuxy-tab"
                  ?active=${focusedPanel === 'left' && section.id === effectiveSectionId}
                  @click=${() => this.controller?.setSelectedSection(section.id)}
                >
                  <nuxy-list-item-body>
                    <nuxy-list-item-text>${section.label}</nuxy-list-item-text>
                  </nuxy-list-item-body>
                </nuxy-list-item>
              `
            )}
          </nuxy-list>
        </div>
        <div class="nuxy-settings-viewport">
          ${selectedSection
            ? html`<nuxy-scroll-area
                class="nuxy-settings-page"
                ${ref((el) => {
                  this.currentPageEl = el as HTMLElement | null
                })}
              >
                ${this.renderSection(selectedSection, false)}
              </nuxy-scroll-area>`
            : nothing}
          ${this.leaving
            ? html`<nuxy-scroll-area
                class="nuxy-settings-page nuxy-settings-page--leaving"
                aria-hidden="true"
                ${ref((el) => {
                  this.leavingPageEl = el as HTMLElement | null
                })}
              >
                ${this.renderSection(this.leaving, true)}
              </nuxy-scroll-area>`
            : nothing}
        </div>
      </nuxy-two-panel>
    `
  }

  /** `inert` = leaving page: no focus chrome, no input refs (current page owns those). */
  private renderSection(section: RenderSection, inert: boolean) {
    if (!this.controller) return nothing
    const meta = this.controller.computedMeta
    if (!meta) return nothing

    const { selectedRow, activePriorityList } = this.controller.state
    const start = meta.sectionStartIndex[section.id] ?? 0
    const end = start + section.resolvedRows.length
    const sectionActiveIndex =
      inert || activePriorityList !== null
        ? -1
        : selectedRow >= start && selectedRow < end
          ? selectedRow - start
          : -1

    return html`
      <nuxy-list active-index=${sectionActiveIndex} scroll-speed="0.15">
        ${section.resolvedRows.map((row, i) => this.renderSettingRow(section, row, i, inert))}
      </nuxy-list>
      ${section.id === 'language'
        ? html`
            <div class="nuxy-settings-language-hint">${this.controller?.t.t('language.hint')}</div>
          `
        : nothing}
    `
  }

  private renderSettingRow(section: RenderSection, row: AnyRow, i: number, inert: boolean) {
    if (!this.controller) return nothing

    const meta = this.controller.computedMeta
    if (!meta) return nothing

    const globalIdx = (meta.sectionStartIndex[section.id] ?? 0) + i
    const currentValue = this.controller.getRowValue(row)
    const options = this.controller.getRowOpts(row)
    const { selectedRow, activeSelect, activePriorityList, selectFocused, priorityFocused } =
      this.controller.state

    const isLanguageRow = 'isLanguage' in row && row.isLanguage
    const isLanguageRemoveRow = 'isLanguageRemove' in row && row.isLanguageRemove
    const isListAddRow = 'isExtListAdd' in row && row.isExtListAdd
    const isListRemoveRow = 'isExtListRemove' in row && row.isExtListRemove
    const isPriorityListRow = row.isExtension && row.type === 'priority-list'
    const isBoolRow = isBooleanRow(row)
    const isSelectType =
      !isBoolRow &&
      !isListAddRow &&
      !isListRemoveRow &&
      !isPriorityListRow &&
      (isLanguageRow || !row.isExtension || row.type === 'select')

    const isActive = !inert && globalIdx === selectedRow && activeSelect === null
    const isPriorityEditing = !inert && activePriorityList === row.key

    if (isPriorityListRow) {
      const priorityItems = resolvePriorityListItems(
        currentValue,
        options,
        row.isExtension ? row.default : undefined
      )
      return html`
        <nuxy-list-item
          class="nuxy-settings-priority-row"
          ?active=${isActive}
          @click=${() => this.controller?.onItemClick(globalIdx)}
        >
          <nuxy-list-item-body>
            <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
            ${row.description
              ? html`<span class="nuxy-settings-ext-description">${row.description}</span>`
              : nothing}
            <nuxy-priority-list
              .items=${JSON.stringify(priorityItems)}
              .activeIndex=${isPriorityEditing ? priorityFocused : -1}
              ?editing=${isPriorityEditing}
              scroll-speed="0.15"
            ></nuxy-priority-list>
          </nuxy-list-item-body>
        </nuxy-list-item>
      `
    }

    if (isLanguageRemoveRow || isListRemoveRow) {
      return html`
        <nuxy-list-item ?active=${isActive} @click=${() => this.controller?.onItemClick(globalIdx)}>
          <nuxy-list-item-body>
            <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          </nuxy-list-item-body>
          <nuxy-list-item-actions>
            <span class="nuxy-settings-remove-hint"
              >${this.controller?.t.t('language.removeHint')}</span
            >
          </nuxy-list-item-actions>
        </nuxy-list-item>
      `
    }

    if (isListAddRow) {
      return html`
        <nuxy-list-item ?active=${isActive} @click=${() => this.controller?.onItemClick(globalIdx)}>
          <nuxy-list-item-body>
            <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          </nuxy-list-item-body>
          <nuxy-list-item-actions>
            <nuxy-input
              type="text"
              placeholder=${row.placeholder || ''}
              class="nuxy-settings-input--text"
              ${inert
                ? nothing
                : ref((el) => {
                    const nuxyInput = el as NuxyInputElement | null
                    if (nuxyInput) {
                      const input = nuxyInput.nativeInput
                      if (this.controller) {
                        this.controller.inputRefs[row.key] = input
                        if (input) {
                          input.onkeydown = (e: KeyboardEvent) =>
                            handleListAddInputKeydown(e, input, (value) =>
                              this.controller?.handleListAdd(row, value)
                            )
                        }
                      }
                    } else if (this.controller) {
                      this.controller.inputRefs[row.key] = null
                    }
                  })}
            ></nuxy-input>
          </nuxy-list-item-actions>
        </nuxy-list-item>
      `
    }

    return html`
      <nuxy-list-item ?active=${isActive} @click=${() => this.controller?.onItemClick(globalIdx)}>
        <nuxy-list-item-body>
          <nuxy-list-item-text>${row.label}</nuxy-list-item-text>
          ${(row.isExtension || ('isExtMemberToggle' in row && row.isExtMemberToggle)) &&
          row.description
            ? html`<span class="nuxy-settings-ext-description">${row.description}</span>`
            : nothing}
        </nuxy-list-item-body>
        <nuxy-list-item-actions>
          ${isBoolRow
            ? html`
                <nuxy-switch
                  ?checked=${Boolean(currentValue)}
                  @nuxy-switch-change=${(e: CustomEvent<{ checked: boolean }>) =>
                    this.controller?.handleRowSelect(row, e.detail.checked)}
                ></nuxy-switch>
              `
            : isSelectType
              ? html`
                  <nuxy-select-box
                    options=${JSON.stringify(options)}
                    value=${currentValue !== undefined ? String(currentValue) : ''}
                    ?open=${!inert && activeSelect === row.key}
                    focused-index=${selectFocused}
                    scroll-lookahead="48"
                    scroll-speed="0.25"
                    placeholder=${options?.length === 0 ? '(none)' : '—'}
                    ?searchable=${isLanguageRow
                      ? true
                      : row.isExtension
                        ? false
                        : ('searchable' in row ? row.searchable : false) || false}
                    @nuxy-select-box-select=${(e: CustomEvent<{ value: string }>) =>
                      this.controller?.handleRowSelect(row, e.detail.value)}
                    @nuxy-select-box-close-request=${() => this.controller?.setActiveSelect(null)}
                    @nuxy-select-box-open-request=${(e: CustomEvent<{ startIndex: number }>) =>
                      this.controller?.onSelectOpen(row.key, globalIdx, e.detail.startIndex)}
                  ></nuxy-select-box>
                `
              : row.isExtension
                ? html`
                    <nuxy-input
                      type=${resolveExtInputType(row)}
                      value=${currentValue !== undefined ? String(currentValue) : ''}
                      placeholder=${('placeholder' in row ? row.placeholder : '') || ''}
                      class=${row.type === 'color'
                        ? 'nuxy-settings-input--color'
                        : 'nuxy-settings-input--text'}
                      ${inert
                        ? nothing
                        : ref((el) => {
                            const nuxyInput = el as NuxyInputElement | null
                            if (nuxyInput) {
                              const input = nuxyInput.nativeInput
                              if (this.controller) {
                                this.controller.inputRefs[row.key] = input
                                if (input) {
                                  input.oninput = () =>
                                    this.controller?.handleExtInputChange(row, input.value)
                                  input.onblur = () =>
                                    this.controller?.handleExtInputBlur(row, input.value)
                                  input.onkeydown = (e: KeyboardEvent) =>
                                    handleSettingsInputKeydown(e, input)
                                }
                              }
                            } else if (this.controller) {
                              this.controller.inputRefs[row.key] = null
                            }
                          })}
                    ></nuxy-input>
                  `
                : nothing}
        </nuxy-list-item-actions>
      </nuxy-list-item>
    `
  }
}
