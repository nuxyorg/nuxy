export interface EdacMc {
  name: string
  ce: number
  ue: number
}

export function parseEdacCount(text: string | null | undefined): number | null {
  const t = text?.trim() ?? ''
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

export function edacStatus(mcs: readonly EdacMc[]): {
  status: 'pass' | 'warn' | 'fail' | 'skip'
  ce: number
  ue: number
} {
  if (mcs.length === 0) return { status: 'skip', ce: 0, ue: 0 }
  const ce = mcs.reduce((s, m) => s + m.ce, 0)
  const ue = mcs.reduce((s, m) => s + m.ue, 0)
  if (ue > 0) return { status: 'fail', ce, ue }
  if (ce > 0) return { status: 'warn', ce, ue }
  return { status: 'pass', ce, ue }
}
