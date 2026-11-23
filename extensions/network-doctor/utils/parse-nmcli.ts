export interface WifiNetwork {
  inUse: boolean
  ssid: string
  /** 0…100 */
  signal: number
  channel: number
  freqMhz: number
  rateMbps: number
  security: string
}

/** One `nmcli -t` line → its fields (`\:` is a colon, `\\` a backslash). */
export function splitTerse(line: string): string[] {
  const fields: string[] = []
  let cur = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i]
    } else if (ch === ':') {
      fields.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  fields.push(cur)
  return fields
}

const num = (s: string | undefined): number => {
  const n = parseFloat(s ?? '')
  return Number.isFinite(n) ? n : 0
}

/** `nmcli -t -f IN-USE,SSID,SIGNAL,CHAN,FREQ,RATE,SECURITY dev wifi list` */
export function parseWifiList(text: string): WifiNetwork[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map(splitTerse)
    .filter((f) => f.length >= 7)
    .map((f) => ({
      inUse: f[0].trim() === '*',
      ssid: f[1],
      signal: num(f[2]),
      channel: num(f[3]),
      freqMhz: num(f[4]),
      rateMbps: num(f[5]),
      security: f[6],
    }))
}

/** The network in use, and how many other networks share its channel. */
export function currentWifi(
  list: WifiNetwork[]
): { network: WifiNetwork; neighbours: number } | null {
  const network = list.find((n) => n.inUse)
  if (!network) return null
  const neighbours = list.filter((n) => n !== network && n.channel === network.channel).length
  return { network, neighbours }
}

/** `/proc/net/wireless` (no NetworkManager): link quality of `dev` as 0…100, out of 70. */
export function parseProcWireless(text: string, dev: string): number | null {
  for (const line of text.split('\n')) {
    const m = /^\s*([^:\s]+):\s+\S+\s+([\d.]+)/.exec(line)
    if (m && m[1] === dev) return Math.round(Math.min(100, (Number(m[2]) / 70) * 100))
  }
  return null
}
