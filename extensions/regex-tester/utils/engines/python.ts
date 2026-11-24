// cspell:words finditer groupindex DOTALL
import type { Match } from '../../types.ts'
import { codePointToUtf16 } from '../text.ts'
import type { EngineParse } from './pcre.ts'

/**
 * Run as `python3 -I -c SCRIPT <dir> <flags> <limit>`. The pattern and text are
 * read from files in the private temp directory; only the validated flags and
 * the limit are on the command line.
 */
export const PYTHON_SCRIPT = `
import json, os, re, sys
d, flags, limit = sys.argv[1], sys.argv[2], int(sys.argv[3])
with open(os.path.join(d, 'pattern'), encoding='utf-8', newline='') as f:
    src = f.read()
with open(os.path.join(d, 'text'), encoding='utf-8', newline='') as f:
    text = f.read()
fl = 0
for c, v in (('i', re.IGNORECASE), ('m', re.MULTILINE), ('s', re.DOTALL), ('x', re.VERBOSE)):
    if c in flags:
        fl |= v
try:
    rx = re.compile(src, fl)
except (re.error, ValueError, OverflowError) as e:
    print(json.dumps({'ok': False, 'error': str(e)}))
    sys.exit(0)
names = [None] * rx.groups
for n, i in rx.groupindex.items():
    names[i - 1] = n
out = []
truncated = False
if 'g' in flags:
    it = rx.finditer(text)
else:
    m = rx.search(text)
    it = [m] if m else []
for m in it:
    if len(out) >= limit:
        truncated = True
        break
    out.append([m.start(), m.end(), [list(m.span(i + 1)) for i in range(rx.groups)]])
print(json.dumps({'ok': True, 'names': names, 'matches': out, 'truncated': truncated}))
`

interface Reply {
  ok: boolean
  error?: string
  names?: Array<string | null>
  matches?: Array<[number, number, Array<[number, number]>]>
  truncated?: boolean
}

/** Python reports code point offsets; the tool works in UTF-16. */
export function parsePython(stdout: string, text: string): EngineParse {
  let reply: Reply
  try {
    reply = JSON.parse(stdout) as Reply
  } catch {
    return { ok: false, error: stdout.trim().slice(0, 200) || 'no output' }
  }
  if (!reply.ok) return { ok: false, error: reply.error ?? 'error' }
  const toU = codePointToUtf16(text)
  const names = reply.names ?? []
  const matches: Match[] = (reply.matches ?? []).map(([s, e, groups]) => {
    const start = toU(s)
    const end = toU(e)
    return {
      start,
      end,
      text: text.slice(start, end),
      groups: groups.map(([gs, ge], i) => {
        const set = gs >= 0
        const a = set ? toU(gs) : null
        const b = set ? toU(ge) : null
        return {
          index: i + 1,
          name: names[i] ?? null,
          value: set ? text.slice(a!, b!) : null,
          start: a,
          end: b,
        }
      }),
    }
  })
  return { ok: true, matches, truncated: reply.truncated === true }
}
