import { html, nothing, type TemplateResult } from '@nuxyorg/core'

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

/** Live examples per catalog id. Missing ids fall back to the bare tag. */
export const DEMOS: Record<string, () => TemplateResult> = {
  text: () => html`
    ${ex(
      'Sizes',
      html`${['xs', 'sm', 'md', 'lg', 'xl'].map(
        (s) => html`<nuxy-text size=${s}>Text ${s}</nuxy-text>`
      )}`
    )}
    ${ex(
      'Variants',
      html`${['default', 'muted', 'accent', 'success', 'danger'].map(
          (v) => html`<nuxy-text variant=${v}>${v}</nuxy-text>`
        )}
        <nuxy-text bold>bold</nuxy-text>
        <nuxy-text mono>mono 0123456789</nuxy-text>`
    )}
  `,
  heading: () =>
    ex(
      'Levels',
      html`${[1, 2, 3, 4, 5, 6].map(
        (l) => html`<nuxy-heading level=${l}>Heading ${l}</nuxy-heading>`
      )}`
    ),
  label: () =>
    ex(
      'Variants',
      row(
        html`<nuxy-label>Default</nuxy-label><nuxy-label required>Required</nuxy-label>
          <nuxy-label variant="success">Success</nuxy-label
          ><nuxy-label variant="error">Error</nuxy-label>`
      )
    ),
  link: () =>
    ex(
      'Links',
      row(
        html`<nuxy-link href="https://example.com">Internal</nuxy-link>
          <nuxy-link href="https://example.com" external>External</nuxy-link>`
      )
    ),
  code: () =>
    ex('Inline', html`<nuxy-text>Run <nuxy-code>pnpm dev</nuxy-code> to start.</nuxy-text>`),
  'code-block': () =>
    ex(
      'TypeScript',
      html`<nuxy-code-block
        language="ts"
        show-copy="true"
        code=${'export function add(a: number, b: number): number {\n  return a + b\n}'}
      ></nuxy-code-block>`
    ),
  'markdown-text': () =>
    ex('Rendered', html`<nuxy-markdown-text content=${SAMPLE_MD}></nuxy-markdown-text>`),
  'shimmer-text': () =>
    ex('Loop', html`<nuxy-shimmer-text text="Thinking about it…"></nuxy-shimmer-text>`),
  kbd: () =>
    ex(
      'Keys',
      row(
        html`${['Enter', 'Escape', 'ctrl', 'shift', 'K', 'ArrowUp', 'Tab', 'Space'].map(
          (k) => html`<nuxy-kbd keys=${k}></nuxy-kbd>`
        )}`
      )
    ),

  button: () => html`
    ${ex(
      'Variants',
      row(
        html`${['default', 'primary', 'success', 'danger'].map(
          (v) => html`<nuxy-button variant=${v}>${v}</nuxy-button>`
        )}`
      )
    )}
    ${ex('Disabled', row(html`<nuxy-button disabled>Disabled</nuxy-button>`))}
  `,
  'icon-button': () =>
    ex(
      'Sizes and variants',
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
      'Copy',
      html`<nuxy-copy-button value="copied from the gallery" label="Copy"></nuxy-copy-button>`
    ),
  'dropdown-menu': () =>
    ex(
      'Menu',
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
    ${ex('Default', html`<nuxy-input placeholder="Type something"></nuxy-input>`)}
    ${ex('With value', html`<nuxy-input value="Hello"></nuxy-input>`)}
    ${ex('Disabled', html`<nuxy-input disabled value="Disabled"></nuxy-input>`)}
  `,
  'search-input': () =>
    ex('Search', html`<nuxy-search-input placeholder="Search…"></nuxy-search-input>`),
  textarea: () =>
    ex('Textarea', html`<nuxy-textarea rows="4" placeholder="Multi-line"></nuxy-textarea>`),
  'number-input': () =>
    ex('0–10, step 1', html`<nuxy-number-input min="0" max="10"></nuxy-number-input>`),
  'pin-input': () => ex('PIN', html`<nuxy-pin-input></nuxy-pin-input>`),
  'file-input': () => ex('File', html`<nuxy-file-input></nuxy-file-input>`),
  checkbox: () =>
    ex(
      'States',
      row(
        html`<nuxy-checkbox>Off</nuxy-checkbox><nuxy-checkbox checked>On</nuxy-checkbox>
          <nuxy-checkbox disabled>Disabled</nuxy-checkbox>`
      )
    ),
  switch: () =>
    ex(
      'States',
      row(
        html`<nuxy-switch></nuxy-switch><nuxy-switch checked></nuxy-switch>
          <nuxy-switch disabled></nuxy-switch><nuxy-switch checked disabled></nuxy-switch>`
      )
    ),
  'radio-group': () => html`
    ${ex(
      'Vertical',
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
      'Horizontal',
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
    ${ex('Value', html`<nuxy-slider min="0" max="100" .value=${40} show-value></nuxy-slider>`)}
    ${ex(
      'Labels',
      html`<nuxy-slider min="0" max="10" step="1" .value=${3} show-labels></nuxy-slider>`
    )}
  `,
  'select-box': () =>
    ex(
      'Closed',
      html`<nuxy-select-box
        value="b"
        options=${json([
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
          { value: 'c', label: 'Gamma' },
        ])}
      ></nuxy-select-box>`
    ),
  'markdown-editor': () =>
    ex('Editor', html`<nuxy-markdown-editor value=${SAMPLE_MD}></nuxy-markdown-editor>`),

  list: () =>
    ex(
      'Active row 1',
      html`<nuxy-list active-index="1">
        ${['Inbox', 'Drafts', 'Sent', 'Archive'].map(
          (label, i) =>
            html`<nuxy-list-item ?active=${i === 1}>
              <nuxy-item-leading><nuxy-icon name="file"></nuxy-icon></nuxy-item-leading>
              <nuxy-list-item-body>
                <nuxy-list-item-text>${label}</nuxy-list-item-text>
                <nuxy-list-item-text variant="muted">Secondary line</nuxy-list-item-text>
              </nuxy-list-item-body>
              <nuxy-list-item-meta>${i * 3}</nuxy-list-item-meta>
              <nuxy-list-item-actions><nuxy-kbd keys="Enter"></nuxy-kbd></nuxy-list-item-actions>
            </nuxy-list-item>`
        )}
      </nuxy-list>`
    ),
  'priority-list': () =>
    ex(
      'Items',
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
      'Rows',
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
      'Rows',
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
      'Variants',
      row(
        html`<nuxy-tag>default</nuxy-tag>${['blue', 'green', 'orange', 'red'].map(
            (v) => html`<nuxy-tag variant=${v}>${v}</nuxy-tag>`
          )}<nuxy-tag removable>removable</nuxy-tag>`
      )
    ),
  avatar: () => html`
    ${ex(
      'Sizes',
      row(
        html`${['xs', 'sm', 'md', 'lg', 'xl'].map(
          (s) => html`<nuxy-avatar name="Nuxy User" size=${s}></nuxy-avatar>`
        )}`
      )
    )}
    ${ex(
      'Status and square',
      row(
        html`<nuxy-avatar name="On Line" status="online"></nuxy-avatar>
          <nuxy-avatar name="Square" variant="square"></nuxy-avatar>`
      )
    )}
    ${ex(
      'Group',
      html`<nuxy-avatar-group max="3">
        ${['Ada', 'Bob', 'Cem', 'Dan', 'Ece'].map(
          (n) => html`<nuxy-avatar name=${n}></nuxy-avatar>`
        )}
      </nuxy-avatar-group>`
    )}
  `,
  icon: () =>
    ex(
      'Icons',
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
      'Leading',
      row(
        html`<nuxy-item-leading><nuxy-icon name="file"></nuxy-icon></nuxy-item-leading>
          <nuxy-item-leading size="lg"><nuxy-icon name="folder"></nuxy-icon></nuxy-item-leading>`
      )
    ),
  'chat-message': () => html`
    ${ex(
      'Message',
      html`<nuxy-chat-message model="llama3" content=${SAMPLE_MD}></nuxy-chat-message>`
    )}
    ${ex('Loading', html`<nuxy-chat-message model="llama3" loading></nuxy-chat-message>`)}
  `,

  card: () => html`
    ${ex(
      'Static',
      html`<nuxy-card>
        <nuxy-card-header>Card header</nuxy-card-header>
        <nuxy-card-body>Card body content.</nuxy-card-body>
        <nuxy-card-footer>Footer</nuxy-card-footer>
      </nuxy-card>`
    )}
    ${ex(
      'Interactive',
      html`<nuxy-card interactive><nuxy-card-body>Hover me</nuxy-card-body></nuxy-card>`
    )}
  `,
  'result-card': () => html`
    ${ex(
      'Result',
      html`<nuxy-result-card
        title="2 + 2"
        value="4"
        provider-name="Calculator"
        actionable
      ></nuxy-result-card>`
    )}
    ${ex('Copied', html`<nuxy-result-card title="Copied" value="42" copied></nuxy-result-card>`)}
  `,
  'compare-card': () => ex('Compare', html`<nuxy-compare-card value="1.25"></nuxy-compare-card>`),
  'conversion-card': () =>
    ex(
      'Conversion',
      html`<nuxy-conversion-card>
        <span slot="label">Currency</span>
        <span slot="from">100 USD</span>
        <span slot="to">3,400 TRY</span>
      </nuxy-conversion-card>`
    ),
  'poster-card': () =>
    ex(
      'Posters',
      row(
        html`<nuxy-poster-card title="A movie" subtitle="2024"></nuxy-poster-card>
          <nuxy-poster-card title="Favorite" subtitle="2023" favorite active></nuxy-poster-card>`
      )
    ),
  'media-preview': () =>
    ex(
      'Media',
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
      'Variants',
      html`${TONES.map((v) => html`<nuxy-alert variant=${v}>${v} alert</nuxy-alert>`)}`
    ),
  banner: () =>
    ex(
      'Variants',
      html`${['info', 'success', 'warning', 'error'].map(
        (v) => html`<nuxy-banner variant=${v} dismissible>${v} banner</nuxy-banner>`
      )}`
    ),
  callout: () =>
    ex(
      'Variants',
      html`${['info', 'success', 'warning', 'error'].map(
        (v) => html`<nuxy-callout variant=${v} title=${v}>Callout body text.</nuxy-callout>`
      )}`
    ),
  'progress-bar': () => html`
    ${ex(
      'Sizes',
      html`${['sm', 'md', 'lg'].map(
        (s) => html`<nuxy-progress-bar size=${s} value="60" max="100"></nuxy-progress-bar>`
      )}`
    )}
    ${ex(
      'Label',
      html`<nuxy-progress-bar
        value="35"
        max="100"
        label="35% · resets in 2h"
        show-value
      ></nuxy-progress-bar>`
    )}
    ${ex('Indeterminate', html`<nuxy-progress-bar></nuxy-progress-bar>`)}
    ${ex(
      'Segments',
      html`<nuxy-progress-bar
        max="100"
        segments=${json([{ value: 30 }, { value: 20 }, { value: 10 }])}
      ></nuxy-progress-bar>`
    )}
  `,
  'circular-progress': () =>
    ex(
      'Values',
      row(
        html`${['0', '25', '60', '100'].map(
          (v) => html`<nuxy-circular-progress value=${v} show-label></nuxy-circular-progress>`
        )}`
      )
    ),
  spinner: () =>
    ex(
      'Sizes',
      row(html`${['sm', 'md', 'lg'].map((s) => html`<nuxy-spinner size=${s}></nuxy-spinner>`)}`)
    ),
  skeleton: () =>
    ex(
      'Variants',
      html`<nuxy-skeleton variant="text" width="60%"></nuxy-skeleton>
        <nuxy-skeleton variant="text" width="80%"></nuxy-skeleton>
        <nuxy-skeleton variant="circle" width="40px" height="40px"></nuxy-skeleton>
        <nuxy-skeleton width="100%" height="64px"></nuxy-skeleton>`
    ),
  'loading-state': () =>
    ex('Loading', html`<nuxy-loading-state message="Loading things…"></nuxy-loading-state>`),
  'empty-state': () =>
    ex(
      'Empty',
      html`<nuxy-empty-state
        title="Nothing here"
        message="Try a different search."
        hint="Esc to go back"
      ></nuxy-empty-state>`
    ),
  'error-state': () =>
    ex(
      'Error',
      html`<nuxy-error-state
        title="Something broke"
        message="The request failed."
        retry-label="Retry"
      ></nuxy-error-state>`
    ),
  tooltip: () =>
    ex(
      'Hover',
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
      'Tabs',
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
      'Select mode',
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
      'Focused (chrome active)',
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
      'Path',
      html`<nuxy-breadcrumb
        items=${json([{ label: 'Home' }, { label: 'Settings' }, { label: 'Appearance' }])}
      ></nuxy-breadcrumb>`
    ),
  pagination: () =>
    ex(
      'Page 4 of 20',
      html`<nuxy-pagination total="200" current="4" page-size="10"></nuxy-pagination>`
    ),
  stepper: () =>
    ex(
      'Step 2',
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
      'Header',
      html`<nuxy-section-header
        label="Section"
        description="Optional description"
      ></nuxy-section-header>`
    ),
  collapsible: () =>
    ex(
      'Open and closed',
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
      'Accordion',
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
      'Cells',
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
  'scroll-area': () =>
    ex(
      'Max height 120px',
      html`<nuxy-scroll-area max-height="120px">
        ${Array.from({ length: 20 }, (_, i) => html`<nuxy-text>Line ${i + 1}</nuxy-text>`)}
      </nuxy-scroll-area>`
    ),
  'wizard-section': () =>
    ex(
      'Section',
      html`<nuxy-wizard-section title="Step title">
        <nuxy-icon slot="icon" name="settings"></nuxy-icon>
        <nuxy-text>Wizard section body.</nuxy-text>
      </nuxy-wizard-section>`
    ),
  'two-panel': () =>
    ex(
      'Nested two panel',
      html`<div class="ui-gallery__fixed">
        <nuxy-two-panel min-scale="1/4" default-position="1/2">
          <div slot="left"><nuxy-text>Left</nuxy-text></div>
          <div slot="right"><nuxy-text>Right</nuxy-text></div>
        </nuxy-two-panel>
      </div>`
    ),

  modal: () =>
    ex(
      'Inline preview (closed)',
      html`<nuxy-text variant="muted"
          >Modals render over the window; use the Ctrl+K toasts or other tools to test
          overlays.</nuxy-text
        >
        <nuxy-modal title="Modal"><nuxy-text>Body</nuxy-text></nuxy-modal>`
    ),
  'alert-dialog': () =>
    ex(
      'Inline preview (closed)',
      html`<nuxy-alert-dialog
        title="Delete?"
        variant="danger"
        confirm-label="Delete"
        cancel-label="Cancel"
        >This cannot be undone.</nuxy-alert-dialog
      >`
    ),
}

export function renderDemo(id: string): TemplateResult | typeof nothing {
  return DEMOS[id]?.() ?? nothing
}
