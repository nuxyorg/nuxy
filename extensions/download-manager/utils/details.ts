import type { TranslateFn } from '@nuxyorg/extension-sdk'
import { formatBytes, formatSpeed } from './format.ts'
import type { DownloadItem } from '../types.ts'

export interface DetailRow {
  label: string
  value: string
}

/** "1.1 GB / 2.4 GB", or just "1.1 GB" while the total size is unknown. */
export function progressText(item: DownloadItem): string {
  const done = formatBytes(item.bytesDownloaded)
  return item.totalBytes ? `${done} / ${formatBytes(item.totalBytes)}` : done
}

/** Whole percent downloaded (0–100), or null while the total size is unknown. */
export function progressPercent(item: DownloadItem): number | null {
  if (!item.totalBytes) return null
  return Math.min(100, Math.round((item.bytesDownloaded / item.totalBytes) * 100))
}

/** Every fact about a download, for the details panel. */
export function detailRows(
  item: DownloadItem,
  t: TranslateFn,
  formatDate: (iso: string) => string
): DetailRow[] {
  const rows: DetailRow[] = [{ label: t('details.status'), value: t(`status.${item.status}`) }]
  if (item.filePath) rows.push({ label: t('details.location'), value: item.filePath })

  if (item.status === 'completed') {
    rows.push({
      label: t('details.size'),
      value: formatBytes(item.totalBytes ?? item.bytesDownloaded),
    })
  } else {
    const pct = progressPercent(item)
    rows.push({
      label: t('details.downloaded'),
      value: pct === null ? progressText(item) : `${progressText(item)} (${pct}%)`,
    })
  }
  if (item.status === 'downloading') {
    rows.push({ label: t('details.speed'), value: formatSpeed(item.speedBps) })
  }

  rows.push({ label: t('details.started'), value: formatDate(item.createdAt) })
  if (item.status === 'completed') {
    rows.push({ label: t('details.finished'), value: formatDate(item.updatedAt) })
  }
  if (item.error) rows.push({ label: t('details.error'), value: item.error })
  if (item.source) rows.push({ label: t('details.addedBy'), value: item.source.extensionId })
  rows.push({ label: t('details.source'), value: item.url })
  return rows
}
