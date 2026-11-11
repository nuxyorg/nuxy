import { POWER_ACTIONS, type PowerAction } from './commands.ts'

/** Language-independent keywords, so "kapat" works even with the UI in English. */
const KEYWORDS: Record<PowerAction, string[]> = {
  suspend: ['suspend', 'sleep', 'uyku', 'uyut', 'askiya'],
  logout: ['logout', 'log out', 'sign out', 'signout', 'cikis', 'oturum', 'oturumu kapat'],
  restart: ['restart', 'reboot', 'yeniden', 'yeniden baslat'],
  shutdown: ['shutdown', 'shut down', 'power off', 'poweroff', 'kapat', 'bilgisayari kapat'],
}

const GENERIC = ['power', 'guc', 'system', 'sistem']

const MIN_QUERY_LENGTH = 2

/** Lowercase and strip diacritics (incl. Turkish dotless ı) so "ÇIKIŞ" ≈ "cikis". */
export function normalize(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim()
}

function matches(query: string, candidate: string): boolean {
  const c = normalize(candidate)
  return c.startsWith(query) || (query.length >= 4 && query.startsWith(c))
}

/**
 * Returns the power actions a free-text omnibar query refers to, in canonical order.
 * `labels` are the localized action titles, so the current UI language matches too.
 */
export function matchPowerActions(
  query: string,
  labels: Record<PowerAction, string>
): PowerAction[] {
  const q = normalize(query)
  if (q.length < MIN_QUERY_LENGTH) return []
  if (GENERIC.some((g) => matches(q, g))) return [...POWER_ACTIONS]
  return POWER_ACTIONS.filter(
    (action) => KEYWORDS[action].some((k) => matches(q, k)) || matches(q, labels[action] ?? action)
  )
}
