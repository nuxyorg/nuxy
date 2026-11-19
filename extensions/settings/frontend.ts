import { LitElement, html, css, nothing, customElement, property, ref } from '@nuxyorg/core'
import type { NuxyToolElement } from '@nuxyorg/core'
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
  private _deeplinkApplied = false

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
    this.controller = new SettingsController(() => this.requestUpdate())
    this.controller.connect()
    if (this._query) this.controller.setFilterQuery(this._query)
    if (this.committedQuery) {
      this._deeplinkApplied = this.controller.selectPanelFromDeeplinkPath(this.committedQuery)
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.disconnect()
    this.controller = null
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
    if (this.committedQuery && this.controller && !this._deeplinkApplied) {
      this._deeplinkApplied = this.controller.selectPanelFromDeeplinkPath(this.committedQuery)
    }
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
        <nuxy-scroll-area>
          ${selectedSection ? this.renderSection(selectedSection) : nothing}
        </nuxy-scroll-area>
      </nuxy-two-panel>
    `
  }

  private renderSection(section: RenderSection) {
    if (!this.controller) return nothing
    const meta = this.controller.computedMeta
    if (!meta) return nothing

    const { selectedRow, activePriorityList } = this.controller.state
    const start = meta.sectionStartIndex[section.id] ?? 0
    const end = start + section.resolvedRows.length
    const sectionActiveIndex =
      activePriorityList !== null
        ? -1
        : selectedRow >= start && selectedRow < end
          ? selectedRow - start
          : -1

    return html`
      <nuxy-list active-index=${sectionActiveIndex} scroll-speed="0.15">
        ${section.resolvedRows.map((row, i) => this.renderSettingRow(section, row, i))}
      </nuxy-list>
      ${section.id === 'language'
        ? html`
            <div class="nuxy-settings-language-hint">${this.controller?.t.t('language.hint')}</div>
          `
        : nothing}
    `
  }

  private renderSettingRow(section: RenderSection, row: AnyRow, i: number) {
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

    const isActive = globalIdx === selectedRow && activeSelect === null
    const isPriorityEditing = activePriorityList === row.key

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
              ${ref((el) => {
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
                    ?open=${activeSelect === row.key}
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
                      ${ref((el) => {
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
                        } else {
                          if (this.controller) {
                            this.controller.inputRefs[row.key] = null
                          }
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
