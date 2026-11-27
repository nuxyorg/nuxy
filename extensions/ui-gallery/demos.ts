import { html, nothing, type TemplateResult } from '@nuxyorg/core'
import type { TranslateFn } from '@nuxyorg/extension-sdk'

/** Set by renderDemo for the current render; captions come from locales/. */
let t: TranslateFn = (key) => key

const json = (value: unknown): string => JSON.stringify(value)

/** One labelled example block inside a demo. */
const ex = (caption: string, body: TemplateResult): TemplateResult => html`
  <nuxy-section-header label=${caption}></nuxy-section-header>
  <div class="ui-gallery__example">${body}</div>
`

const row = (body: TemplateResult): TemplateResult =>
  html`<div class="ui-gallery__row">${body}</div>`

const SAMPLE_MD = `## Markdown
Some **bold**, *italic* and \`inline code\`.

- list item one
- list item two

> a quote`

const TONES = ['info', 'success', 'warning', 'danger'] as const

/** A minute of a made-up CPU %: a slow wave with a spike. */
const SPARK_WAVE = Array.from({ length: 60 }, (_, i) =>
  Math.round(35 + 20 * Math.sin(i / 5) + (i > 40 && i < 46 ? 35 : 0))
)

/** Live examples per catalog id. Missing ids fall back to the bare tag. */
export const DEMOS: Record<string, () => TemplateResult> = {
  text: () => html`
    ${ex(
      t('example.sizes'),
      html`${['xs', 'sm', 'md', 'lg', 'xl'].map(
        (s) => html`<nuxy-text size=${s}>Text ${s}</nuxy-text>`
      )}`
    )}
    ${ex(
      t('example.variants'),
      html`${['default', 'muted', 'accent', 'success', 'danger'].map(
          (v) => html`<nuxy-text variant=${v}>${v}</nuxy-text>`
        )}
        <nuxy-text bold>bold</nuxy-text>
        <nuxy-text mono>mono 0123456789</nuxy-text>`
    )}
  `,
  heading: () =>
    ex(
      t('example.levels'),
      html`${[1, 2, 3, 4, 5, 6].map(
        (l) => html`<nuxy-heading level=${l}>Heading ${l}</nuxy-heading>`
      )}`
    ),
  label: () =>
    ex(
      t('example.variants'),
      row(
        html`<nuxy-label>Default</nuxy-label><nuxy-label required>Required</nuxy-label>
          <nuxy-label variant="success">Success</nuxy-label
          ><nuxy-label variant="error">Error</nuxy-label>`
      )
    ),
  link: () =>
    ex(
      t('example.links'),
      row(
        html`<nuxy-link href="https://example.com">Internal</nuxy-link>
          <nuxy-link href="https://example.com" external>External</nuxy-link>`
      )
    ),
  code: () =>
    ex(
      t('example.inline'),
      html`<nuxy-text>Run <nuxy-code>pnpm dev</nuxy-code> to start.</nuxy-text>`
    ),
  'code-block': () =>
    ex(
      t('example.typescript'),
      html`<nuxy-code-block
        language="ts"
        show-copy="true"
        code=${'export function add(a: number, b: number): number {\n  return a + b\n}'}
      ></nuxy-code-block>`
    ),
  'markdown-text': () =>
    ex(t('example.rendered'), html`<nuxy-markdown-text content=${SAMPLE_MD}></nuxy-markdown-text>`),
  'shimmer-text': () =>
    ex(t('example.loop'), html`<nuxy-shimmer-text text="Thinking about it…"></nuxy-shimmer-text>`),
  kbd: () =>
    ex(
      t('example.keys'),
      row(
        html`${['Enter', 'Escape', 'ctrl', 'shift', 'K', 'ArrowUp', 'Tab', 'Space'].map(
          (k) => html`<nuxy-kbd keys=${k}></nuxy-kbd>`
        )}`
      )
    ),

  button: () => html`
    ${ex(
      t('example.variants'),
      row(
        html`${['default', 'primary', 'success', 'danger'].map(
          (v) => html`<nuxy-button variant=${v}>${v}</nuxy-button>`
        )}`
      )
    )}
    ${ex(t('example.disabled'), row(html`<nuxy-button disabled>Disabled</nuxy-button>`))}
  `,
  'icon-button': () =>
    ex(
      t('example.sizesAndVariants'),
      row(
        html`${['sm', 'md', 'lg'].map(
            (s) =>
              html`<nuxy-icon-button size=${s}
                ><nuxy-icon name="settings"></nuxy-icon
              ></nuxy-icon-button>`
          )}
          <nuxy-icon-button variant="ghost"><nuxy-icon name="search"></nuxy-icon></nuxy-icon-button>
          <nuxy-icon-button variant="danger"
            ><nuxy-icon name="trash"></nuxy-icon
          ></nuxy-icon-button>`
      )
    ),
  'copy-button': () =>
    ex(
      t('example.copy'),
      html`<nuxy-copy-button value="copied from the gallery" label="Copy"></nuxy-copy-button>`
    ),
  'dropdown-menu': () =>
    ex(
      t('example.menu'),
      html`<nuxy-dropdown-menu>
        <nuxy-button slot="trigger">Open menu</nuxy-button>
        <div slot="menu">
          <nuxy-dropdown-header>Header</nuxy-dropdown-header>
          <nuxy-dropdown-item>First</nuxy-dropdown-item>
          <nuxy-dropdown-item>Second</nuxy-dropdown-item>
          <nuxy-dropdown-divider></nuxy-dropdown-divider>
          <nuxy-dropdown-item>Last</nuxy-dropdown-item>
        </div>
      </nuxy-dropdown-menu>`
    ),

  input: () => html`
    ${ex(t('example.default'), html`<nuxy-input placeholder="Type something"></nuxy-input>`)}
    ${ex(t('example.withValue'), html`<nuxy-input value="Hello"></nuxy-input>`)}
    ${ex(t('example.disabled'), html`<nuxy-input disabled value="Disabled"></nuxy-input>`)}
  `,
  'search-input': () =>
    ex(t('example.search'), html`<nuxy-search-input placeholder="Search…"></nuxy-search-input>`),
  textarea: () =>
    ex(
      t('example.textarea'),
      html`<nuxy-textarea rows="4" placeholder="Multi-line"></nuxy-textarea>`
    ),
  'number-input': () =>
    ex(
      t('example.range0To10'),
      html`<nuxy-number-input min="0" max="10" value="4"></nuxy-number-input>`
    ),
  'pin-input': () => ex(t('example.pin'), html`<nuxy-pin-input></nuxy-pin-input>`),
  'file-input': () => ex(t('example.file'), html`<nuxy-file-input></nuxy-file-input>`),
  checkbox: () =>
    ex(
      t('example.states'),
      row(
        html`<nuxy-checkbox>Off</nuxy-checkbox><nuxy-checkbox checked>On</nuxy-checkbox>
          <nuxy-checkbox disabled>Disabled</nuxy-checkbox>`
      )
    ),
  switch: () =>
    ex(
      t('example.states'),
      row(
        html`<nuxy-switch></nuxy-switch><nuxy-switch checked></nuxy-switch>
          <nuxy-switch disabled></nuxy-switch><nuxy-switch checked disabled></nuxy-switch>`
      )
    ),
  'radio-group': () => html`
    ${ex(
      t('example.vertical'),
      html`<nuxy-radio-group
        name="g1"
        value="b"
        options=${json([
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
          { value: 'c', label: 'Gamma' },
        ])}
      ></nuxy-radio-group>`
    )}
    ${ex(
      t('example.horizontal'),
      html`<nuxy-radio-group
        name="g2"
        orientation="horizontal"
        value="x"
        options=${json([
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
        ])}
      ></nuxy-radio-group>`
    )}
  `,
  slider: () => html`
    ${ex(
      t('example.value'),
      html`<nuxy-slider min="0" max="100" .value=${40} show-value></nuxy-slider>`
    )}
    ${ex(
      t('example.labels'),
      html`<nuxy-slider min="0" max="10" step="1" .value=${3} show-labels></nuxy-slider>`
    )}
  `,
  'select-box': () =>
    ex(
      t('example.closed'),
      html`<nuxy-select-box
        value="b"
        options=${json([
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
          { value: 'c', label: 'Gamma' },
        ])}
      ></nuxy-select-box>`
    ),
  'option-stepper': () =>
    ex(
      t('example.stepper'),
      html`<nuxy-option-stepper
        active
        value="8"
        options=${json(['2', '4', '8', '16'].map((v) => ({ value: v, label: `${v} ×` })))}
        @nuxy-option-stepper-change=${(e: CustomEvent<{ value: string }>) => {
          ;(e.currentTarget as HTMLElement & { value: string }).value = e.detail.value
        }}
      ></nuxy-option-stepper>`
    ),
  'markdown-editor': () =>
    ex(t('example.editor'), html`<nuxy-markdown-editor value=${SAMPLE_MD}></nuxy-markdown-editor>`),

  list: () => html`
    ${ex(
      t('example.activeRow1'),
      html`<nuxy-list active-index="1">
        ${['Inbox', 'Drafts', 'Sent', 'Archive'].map(
          (label, i) =>
            html`<nuxy-list-item ?active=${i === 1}>
              <nuxy-item-leading><nuxy-icon name="file"></nuxy-icon></nuxy-item-leading>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${label}</nuxy-list-item-text>
              </nuxy-list-item-body>
              <nuxy-list-item-meta>${i * 3} items</nuxy-list-item-meta>
              ${i === 1
                ? html`<nuxy-list-item-actions
                    ><nuxy-kbd keys="Enter"></nuxy-kbd
                  ></nuxy-list-item-actions>`
                : nothing}
            </nuxy-list-item>`
        )}
      </nuxy-list>`
    )}
    ${ex(
      'compact',
      html`<nuxy-list compact active-index="0" style="max-width:9.5rem">
        ${[
          ['😀', 'Smileys'],
          ['🐻', 'Nature'],
          ['🍕', 'Food'],
          ['✈️', 'Travel'],
        ].map(
          ([icon, label], i) =>
            html`<nuxy-list-item ?active=${i === 0}>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${icon} ${label}</nuxy-list-item-text>
              </nuxy-list-item-body>
            </nuxy-list-item>`
        )}
      </nuxy-list>`
    )}
    ${ex(
      t('example.growingRow'),
      html`<nuxy-list active-index="1">
        ${['Pending', 'Downloading', 'Done'].map(
          (label, i) =>
            html`<nuxy-list-item ?active=${i === 1}>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${label}</nuxy-list-item-text>
                <nuxy-list-item-meta>file-${i + 1}.zip</nuxy-list-item-meta>
                ${i === 1
                  ? html`<div class="ui-gallery__grow">
                      <nuxy-progress-bar value="40" max="100" size="sm"></nuxy-progress-bar>
                      <nuxy-text size="xs" variant="muted">12.4 MB / 31 MB · 2.1 MB/s</nuxy-text>
                    </div>`
                  : nothing}
              </nuxy-list-item-body>
            </nuxy-list-item>`
        )}
      </nuxy-list>`
    )}
  `,
  'priority-list': () =>
    ex(
      t('example.items'),
      html`<nuxy-priority-list
        active-index="0"
        items=${json([
          { value: 'one', label: 'First' },
          { value: 'two', label: 'Second' },
          { value: 'three', label: 'Third' },
        ])}
      ></nuxy-priority-list>`
    ),
  table: () =>
    ex(
      t('example.rows'),
      html`<nuxy-table-container>
        ${[
          ['Name', 'Size', 'Kind'],
          ['notes.md', '4 KB', 'Markdown'],
          ['photo.png', '1.2 MB', 'Image'],
        ].map(
          (cells) =>
            html`<nuxy-table-row>
              ${cells.map((c) => html`<nuxy-table-cell>${c}</nuxy-table-cell>`)}
            </nuxy-table-row>`
        )}
      </nuxy-table-container>`
    ),
  'properties-panel': () =>
    ex(
      t('example.rows'),
      html`<nuxy-properties-panel
        title="Details"
        rows=${json([
          { label: 'Path', value: '/home/user/notes.md' },
          { label: 'Size', value: '4 KB' },
          { label: 'Modified', value: 'Yesterday' },
        ])}
      ></nuxy-properties-panel>`
    ),
  tag: () =>
    ex(
      t('example.variants'),
      row(
        html`<nuxy-tag>default</nuxy-tag>${['blue', 'green', 'orange', 'red'].map(
            (v) => html`<nuxy-tag variant=${v}>${v}</nuxy-tag>`
          )}<nuxy-tag removable>removable</nuxy-tag>`
      )
    ),
  avatar: () => html`
    ${ex(
      t('example.sizes'),
      row(
        html`${['xs', 'sm', 'md', 'lg', 'xl'].map(
          (s) => html`<nuxy-avatar name="Nuxy User" size=${s}></nuxy-avatar>`
        )}`
      )
    )}
    ${ex(
      t('example.statusAndSquare'),
      row(
        html`<nuxy-avatar name="On Line" status="online"></nuxy-avatar>
          <nuxy-avatar name="Square" variant="square"></nuxy-avatar>`
      )
    )}
    ${ex(
      t('example.group'),
      html`<nuxy-avatar-group max="3">
        ${['Ada', 'Bob', 'Cem', 'Dan', 'Ece'].map(
          (n) => html`<nuxy-avatar name=${n}></nuxy-avatar>`
        )}
      </nuxy-avatar-group>`
    )}
  `,
  icon: () =>
    ex(
      t('example.icons'),
      row(
        html`${[
          'search',
          'settings',
          'file',
          'folder',
          'check',
          'close',
          'chevron-right',
          'arrow-left',
        ].map((n) => html`<nuxy-icon name=${n} size="20"></nuxy-icon>`)}`
      )
    ),
  'item-leading': () =>
    ex(
      t('example.leading'),
      row(
        html`<nuxy-item-leading><nuxy-icon name="file"></nuxy-icon></nuxy-item-leading>
          <nuxy-item-leading size="lg"><nuxy-icon name="folder"></nuxy-icon></nuxy-item-leading>`
      )
    ),
  'chat-message': () => html`
    ${ex(
      t('example.message'),
      html`<nuxy-chat-message
        sender="assistant"
        model="llama3"
        content=${SAMPLE_MD}
      ></nuxy-chat-message>`
    )}
    ${ex(
      t('example.loading'),
      html`<nuxy-chat-message sender="assistant" model="llama3" loading></nuxy-chat-message>`
    )}
  `,

  card: () => html`
    ${ex(
      t('example.static'),
      html`<nuxy-card>
        <nuxy-card-header>Card header</nuxy-card-header>
        <nuxy-card-body>Card body content.</nuxy-card-body>
        <nuxy-card-footer>Footer</nuxy-card-footer>
      </nuxy-card>`
    )}
    ${ex(
      t('example.interactive'),
      html`<nuxy-card interactive><nuxy-card-body>Hover me</nuxy-card-body></nuxy-card>`
    )}
  `,
  'result-card': () => html`
    ${ex(
      t('example.result'),
      html`<nuxy-result-card
        title="2 + 2"
        value="4"
        provider-name="Calculator"
        actionable
      ></nuxy-result-card>`
    )}
    ${ex(
      t('example.copied'),
      html`<nuxy-result-card title="Copied" value="42" copied></nuxy-result-card>`
    )}
  `,
  'compare-card': () =>
    ex(
      t('example.compare'),
      html`<nuxy-compare-card
        value="1.25"
        .meta=${{
          left: { text: '1 EUR', badge: 'EUR' },
          right: { text: '1.25 USD', badge: 'USD' },
        }}
      ></nuxy-compare-card>`
    ),
  'conversion-card': () =>
    ex(
      t('example.conversion'),
      html`<nuxy-conversion-card>
        <span slot="label">Currency</span>
        <span slot="from">100 USD</span>
        <span slot="to">3,400 TRY</span>
      </nuxy-conversion-card>`
    ),
  'poster-card': () =>
    ex(
      t('example.posters'),
      html`<nuxy-grid min-cell-width="120" gap="8" active-index="1">
        <nuxy-grid-item
          ><nuxy-poster-card title="A movie without cover art" subtitle="2024"></nuxy-poster-card
        ></nuxy-grid-item>
        <nuxy-grid-item active
          ><nuxy-poster-card title="Favorite" subtitle="2023" favorite active></nuxy-poster-card
        ></nuxy-grid-item>
        <nuxy-grid-item
          ><nuxy-poster-card title="Another one" subtitle="Series · 2022"></nuxy-poster-card
        ></nuxy-grid-item>
      </nuxy-grid>`
    ),
  'media-preview': () =>
    ex(
      t('example.media'),
      html`<nuxy-media-preview
        title="Some video title"
        uploader="Uploader"
        duration="12:34"
        progress="40"
        footer-text="Downloading…"
      ></nuxy-media-preview>`
    ),

  alert: () =>
    ex(
      t('example.variants'),
      html`${TONES.map((v) => html`<nuxy-alert variant=${v}>${v} alert</nuxy-alert>`)}`
    ),
  banner: () =>
    ex(
      t('example.variants'),
      html`${['info', 'success', 'warning', 'error'].map(
        (v) => html`<nuxy-banner variant=${v} dismissible>${v} banner</nuxy-banner>`
      )}`
    ),
  callout: () =>
    ex(
      t('example.variants'),
      html`${['info', 'success', 'warning', 'error'].map(
        (v) => html`<nuxy-callout variant=${v} title=${v}>Callout body text.</nuxy-callout>`
      )}`
    ),
  sparkline: () => html`
    ${ex(
      t('example.sparklineHistory'),
      html`<nuxy-sparkline min="0" max="100" label="CPU" .values=${SPARK_WAVE}></nuxy-sparkline>`
    )}
    ${ex(
      t('example.sparklineFilled'),
      html`<nuxy-sparkline fill color="--syntax-green" .values=${SPARK_WAVE}></nuxy-sparkline>`
    )}
    ${ex(
      t('example.sparklineShort'),
      html`<nuxy-sparkline
        min="0"
        max="100"
        color="--syntax-function"
        .values=${SPARK_WAVE.slice(0, 12)}
      ></nuxy-sparkline>`
    )}
  `,
  'progress-bar': () => html`
    ${ex(
      t('example.sizes'),
      html`${['sm', 'md', 'lg'].map(
        (s) => html`<nuxy-progress-bar size=${s} value="60" max="100"></nuxy-progress-bar>`
      )}`
    )}
    ${ex(
      t('example.label'),
      html`<nuxy-progress-bar
        value="35"
        max="100"
        label="35% · resets in 2h"
        show-value
      ></nuxy-progress-bar>`
    )}
    ${ex(t('example.indeterminate'), html`<nuxy-progress-bar></nuxy-progress-bar>`)}
    ${ex(
      t('example.segments'),
      html`<nuxy-progress-bar
        max="100"
        segments=${json([
          { value: 100, max: 100 },
          { value: 60, max: 100 },
          { value: 20, max: 100 },
        ])}
      ></nuxy-progress-bar>`
    )}
  `,
  'circular-progress': () =>
    ex(
      t('example.values'),
      row(
        html`${['0', '25', '60', '100'].map(
          (v) => html`<nuxy-circular-progress value=${v} show-label></nuxy-circular-progress>`
        )}`
      )
    ),
  gauge: () => html`
    ${ex(
      t('example.values'),
      row(html`
        <nuxy-gauge value="35" min="0" max="100" size="150" label="Download">
          <nuxy-heading level="3">35</nuxy-heading>
          <nuxy-text size="xs" variant="muted">Mbps</nuxy-text>
        </nuxy-gauge>
        <nuxy-gauge value="72" min="0" max="100" size="150" color="--syntax-green" label="Upload">
          <nuxy-heading level="3">72</nuxy-heading>
          <nuxy-text size="xs" variant="muted">Mbps</nuxy-text>
        </nuxy-gauge>
      `)
    )}
    ${ex(
      t('example.default'),
      html`<nuxy-gauge
        value="23.5"
        secondary="24.5"
        min="16"
        max="30"
        size="180"
        stroke-width="14"
        color="#c45a1a"
        label="Target temperature"
      >
        <nuxy-text size="sm">Heat</nuxy-text>
        <nuxy-heading level="2">23.5°</nuxy-heading>
      </nuxy-gauge>`
    )}
  `,
  spinner: () =>
    ex(
      t('example.sizes'),
      row(html`${['sm', 'md', 'lg'].map((s) => html`<nuxy-spinner size=${s}></nuxy-spinner>`)}`)
    ),
  skeleton: () =>
    ex(
      t('example.variants'),
      html`<nuxy-skeleton variant="text" width="60%"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="80%"></nuxy-skeleton>
        <nuxy-skeleton variant="circle" width="40px" height="40px"></nuxy-skeleton>
        <nuxy-skeleton width="100%" height="64px"></nuxy-skeleton>`
    ),
  'loading-state': () =>
    ex(
      t('example.loading'),
      html`<nuxy-loading-state message="Loading things…"></nuxy-loading-state>`
    ),
  'empty-state': () =>
    ex(
      t('example.empty'),
      html`<nuxy-empty-state
        title="Nothing here"
        message="Try a different search."
        hint="Esc to go back"
      ></nuxy-empty-state>`
    ),
  'error-state': () =>
    ex(
      t('example.error'),
      html`<nuxy-error-state
        title="Something broke"
        message="The request failed."
        retry-label="Retry"
      ></nuxy-error-state>`
    ),
  tooltip: () =>
    ex(
      t('example.hover'),
      row(
        html`${['top', 'bottom', 'left', 'right'].map(
          (p) =>
            html`<nuxy-tooltip content=${`Tooltip ${p}`} placement=${p}
              ><nuxy-button>${p}</nuxy-button></nuxy-tooltip
            >`
        )}`
      )
    ),

  tabs: () =>
    ex(
      t('example.tabs'),
      html`<nuxy-tabs
        active="b"
        items=${json([
          { id: 'a', label: 'General' },
          { id: 'b', label: 'Appearance' },
          { id: 'c', label: 'Advanced' },
        ])}
      ></nuxy-tabs>`
    ),
  'chip-bar': () => html`
    ${ex(
      t('example.selectMode'),
      html`<nuxy-chip-bar
        mode="select"
        value="b"
        items=${json([
          { id: 'a', label: 'All' },
          { id: 'b', label: 'Movies' },
          { id: 'c', label: 'Series' },
        ])}
      ></nuxy-chip-bar>`
    )}
    ${ex(
      t('example.focusedChromeActive'),
      html`<nuxy-chip-bar
        mode="action"
        focus-index="1"
        chrome-active
        items=${json([
          { id: 'x', label: 'Refresh' },
          { id: 'y', label: 'Filter' },
        ])}
      ></nuxy-chip-bar>`
    )}
  `,
  breadcrumb: () =>
    ex(
      t('example.path'),
      html`<nuxy-breadcrumb
        items=${json([{ label: 'Home' }, { label: 'Settings' }, { label: 'Appearance' }])}
      ></nuxy-breadcrumb>`
    ),
  pagination: () =>
    ex(
      t('example.page4Of20'),
      html`<nuxy-pagination total="200" current="4" page-size="10"></nuxy-pagination>`
    ),
  stepper: () =>
    ex(
      t('example.step2'),
      html`<nuxy-stepper
        current="1"
        steps=${json([
          { title: 'Account', description: 'Sign in' },
          { title: 'Settings', description: 'Pick options' },
          { title: 'Done' },
        ])}
      ></nuxy-stepper>`
    ),

  'section-header': () =>
    ex(
      t('example.header'),
      html`<nuxy-section-header
        label="Section"
        description="Optional description"
      ></nuxy-section-header>`
    ),
  collapsible: () =>
    ex(
      t('example.openAndClosed'),
      html`<nuxy-collapsible open>
          <span slot="trigger">Open section</span>
          <div slot="content">Visible content</div>
        </nuxy-collapsible>
        <nuxy-collapsible>
          <span slot="trigger">Closed section</span>
          <div slot="content">Hidden content</div>
        </nuxy-collapsible>`
    ),
  accordion: () =>
    ex(
      t('example.accordion'),
      html`<nuxy-accordion>
        ${['One', 'Two', 'Three'].map(
          (l) =>
            html`<nuxy-collapsible>
              <span slot="trigger">Item ${l}</span>
              <div slot="content">Content ${l}</div>
            </nuxy-collapsible>`
        )}
      </nuxy-accordion>`
    ),
  grid: () =>
    ex(
      t('example.cells'),
      html`<nuxy-grid min-cell-width="72" gap="8" active-index="2">
        ${Array.from(
          { length: 8 },
          (_, i) =>
            html`<nuxy-grid-item ?active=${i === 2}
              ><nuxy-icon name="file"></nuxy-icon>${i + 1}</nuxy-grid-item
            >`
        )}
      </nuxy-grid>`
    ),
  tile: () => html`
    ${ex(
      t('example.states'),
      html`<div class="ui-gallery__tiles">
        <nuxy-tile icon="wifi" label="Wi-Fi" sublabel="Home" on menu></nuxy-tile>
        <nuxy-tile icon="bluetooth" label="Bluetooth" sublabel="Off" menu active></nuxy-tile>
        <nuxy-tile icon="sunset" label="Night light" sublabel="On" on></nuxy-tile>
        <nuxy-tile icon="bell-off" label="Do not disturb" sublabel="Off" busy></nuxy-tile>
      </div>`
    )}
    ${ex(
      t('example.expandedPanel'),
      html`<div class="ui-gallery__tiles">
          <nuxy-tile icon="wifi" label="Wi-Fi" sublabel="Home" on menu expanded></nuxy-tile>
          <nuxy-tile icon="plane" label="Airplane mode" sublabel="Off" dimmed></nuxy-tile>
        </div>
        <nuxy-tile-panel icon="wifi" label="Wi-Fi">
          <nuxy-list active-index="0">
            <nuxy-list-item active><nuxy-list-item-body>Home</nuxy-list-item-body></nuxy-list-item>
            <nuxy-list-item><nuxy-list-item-body>Office</nuxy-list-item-body></nuxy-list-item>
          </nuxy-list>
        </nuxy-tile-panel>
        <nuxy-tile icon="volume" label="Speakers" dimmed>
          <nuxy-slider min="0" max="100" value="40" show-value></nuxy-slider>
        </nuxy-tile>`
    )}
  `,
  'scroll-area': () =>
    ex(
      t('example.maxHeight120px'),
      html`<nuxy-scroll-area max-height="120px">
        ${Array.from({ length: 20 }, (_, i) => html`<nuxy-text>Line ${i + 1}</nuxy-text>`)}
      </nuxy-scroll-area>`
    ),
  'wizard-section': () =>
    ex(
      t('example.section'),
      html`<nuxy-wizard-section title="Step title">
        <nuxy-icon slot="icon" name="settings"></nuxy-icon>
        <nuxy-text>Wizard section body.</nuxy-text>
      </nuxy-wizard-section>`
    ),
  'two-panel': () =>
    ex(
      t('example.nestedTwoPanel'),
      html`<div class="ui-gallery__fixed">
        <nuxy-two-panel min-scale="1/4" default-position="1/2">
          <div slot="left"><nuxy-text>Left</nuxy-text></div>
          <div slot="right"><nuxy-text>Right</nuxy-text></div>
        </nuxy-two-panel>
      </div>`
    ),

  modal: () =>
    ex(
      t('example.inlinePreviewClosed'),
      html`<nuxy-text variant="muted"
          >Modals render over the window; use the Ctrl+K toasts or other tools to test
          overlays.</nuxy-text
        >
        <nuxy-modal title="Modal"><nuxy-text>Body</nuxy-text></nuxy-modal>`
    ),
  'alert-dialog': () =>
    ex(
      t('example.inlinePreviewClosed'),
      html`<nuxy-alert-dialog
        title="Delete?"
        variant="danger"
        confirm-label="Delete"
        cancel-label="Cancel"
        >This cannot be undone.</nuxy-alert-dialog
      >`
    ),
}

export function renderDemo(id: string, translate: TranslateFn): TemplateResult | typeof nothing {
  t = translate
  return DEMOS[id]?.() ?? nothing
}
