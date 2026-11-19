import type { TranslateFn } from '@nuxyorg/extension-sdk'
import type { AngrysearchItem, FilePreview } from './types.ts'

type Translate = TranslateFn

export interface PropertyRow {
  label: string
  value: string
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  const rounded = unit === 0 ? value : Math.round(value * 10) / 10
  return `${rounded} ${UNITS[unit]}`
}

export function fileTypeLabel(item: AngrysearchItem, t: Translate): string {
  if (item.isDir) return t('preview.type.folder')
  const dot = item.title.lastIndexOf('.')
  if (dot <= 0) return t('preview.type.file')
  return item.title.slice(dot + 1).toUpperCase()
}

function parentOf(path: string): string {
  return path.replace(/\/[^/]*$/, '') || '/'
}

export function previewRows(
  item: AngrysearchItem,
  preview: FilePreview | null,
  t: Translate
): PropertyRow[] {
  const rows: PropertyRow[] = [
    { label: t('preview.props.name'), value: item.title },
    { label: t('preview.props.location'), value: parentOf(item.value) },
    { label: t('preview.props.type'), value: fileTypeLabel(item, t) },
  ]
  if (!preview || preview.kind === 'missing') return rows

  if (preview.kind === 'dir') {
    rows.push({
      label: t('preview.props.contents'),
      value: t('preview.itemCount', { count: preview.total }, preview.total),
    })
  } else if (!(preview.kind === 'none' && preview.isDir)) {
    rows.push({ label: t('preview.props.size'), value: formatBytes(preview.size) })
  }
  if (preview.kind === 'pdf' && preview.pages !== undefined) {
    rows.push({ label: t('preview.props.pages'), value: String(preview.pages) })
  }
  rows.push({
    label: t('preview.props.modified'),
    value: new Date(preview.mtimeMs).toLocaleString(),
  })
  return rows
}

/** Message for previews that have no content to show, or null when there is content. */
export function unavailableMessage(preview: FilePreview, t: Translate): string | null {
  if (preview.kind === 'missing') return t('preview.unavailable.missing')
  if (preview.kind === 'none') {
    const key = preview.forceable ? 'tooLargeForceable' : preview.reason
    return t(`preview.unavailable.${key}`)
  }
  return null
}
