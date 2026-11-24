// cspell:words gims gimsu imsu
// cspell:words IGNORECASE DOTALL Regexp
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toCode, patternLiteral, type CodeInput } from '../utils/to-code.ts'

const input = (source: string, flags = '', replacement: string | null = null): CodeInput => ({
  source,
  flags,
  replacement,
})

function has(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

const HAS_PYTHON = has('python3', ['--version'])
const HAS_GO = has('go', ['version'])

/** Patterns whose escaping is easy to get wrong. */
const TRICKY: Array<[string, string]> = [
  ['\\d+', 'g'],
  ['say "hi"', 'g'],
  ['a/b', 'g'],
  ["it's", 'gi'],
  ['back\\\\slash', 'g'],
  ['\\\\"q', 'g'],
  ['tick`s', 'g'],
  ['"#x', 'g'],
  ['(?<year>\\d{4})-(?<month>\\d{2})', 'g'],
  ['^\\w+$', 'gm'],
  ['a.b', 'gs'],
  ['\\$\\{x\\}', 'g'],
]
const SAMPLE = `a/b say "hi" it's IT'S back\\slash \\"q tick\`s "#x 2026-11\nword\na\nb \${x}`

describe('toCode', () => {
  it('README: a JS /\\d+/g becomes a raw string and findall in Python', () => {
    const code = toCode('py', input('\\d+', 'g'))
    expect(code).toContain('pattern = re.compile(r"\\d+")')
    expect(code).toContain('matches = pattern.findall(text)')
  })

  it('README example 4: named groups become (?P<…>) in Python', () => {
    expect(toCode('py', input('(?<year>\\d{4})-(?<month>\\d{2})', 'g'))).toContain(
      're.compile(r"(?P<year>\\d{4})-(?P<month>\\d{2})")'
    )
  })

  it('JS / TS literals escape the slash and keep the flags', () => {
    expect(toCode('js', input('a/b', 'gi'))).toContain('/a\\/b/gi')
    expect(toCode('js', input('[/]', 'g'))).toContain('/[\\/]/g')
    expect(toCode('ts', input('a', 'g'))).toContain(': RegExp')
  })

  it('Python raw strings escape a bare quote only', () => {
    expect(patternLiteral('py', 'say "hi"')).toBe('r"say \\"hi\\""')
    expect(patternLiteral('py', '\\"q')).toBe('r"\\"q"')
    expect(patternLiteral('py', '\\\\"q')).toBe('r"\\\\\\"q"')
  })

  it('Go uses a raw string unless the pattern has a backtick', () => {
    expect(patternLiteral('go', '\\d+')).toBe('`\\d+`')
    expect(patternLiteral('go', 'a`b\\d"')).toBe('"a`b\\\\d\\""')
  })

  it('Rust adds hashes as needed', () => {
    expect(patternLiteral('rust', '\\d')).toBe('r"\\d"')
    expect(patternLiteral('rust', 'say "hi"')).toBe('r#"say "hi""#')
    expect(patternLiteral('rust', '"#x')).toBe('r##""#x"##')
  })

  it('PHP, Java and C# string escaping', () => {
    expect(patternLiteral('php', "it's/\\d", 'i')).toBe("'/it\\'s\\\\/\\\\d/i'")
    expect(patternLiteral('java', 'a\\d"')).toBe('"a\\\\d\\""')
    expect(patternLiteral('csharp', 'a\\d"')).toBe('@"a\\d"""')
  })

  it('maps flags per language', () => {
    expect(toCode('py', input('a', 'gims'))).toContain('re.IGNORECASE | re.MULTILINE | re.DOTALL')
    expect(toCode('go', input('a', 'gim'))).toContain('`(?im)a`')
    expect(toCode('rust', input('a', 'gs'))).toContain('r"(?s)a"')
    expect(toCode('java', input('a', 'im'))).toContain(
      'Pattern.CASE_INSENSITIVE | Pattern.MULTILINE'
    )
    expect(toCode('csharp', input('a', 'is'))).toContain(
      'RegexOptions.IgnoreCase | RegexOptions.Singleline'
    )
    expect(toCode('php', input('a', 'gimsu'))).toContain("'/a/imsu'")
  })

  it('g picks all matches vs the first one', () => {
    expect(toCode('js', input('a', 'g'))).toContain('matchAll')
    expect(toCode('js', input('a', ''))).toContain('.match(')
    expect(toCode('go', input('a', 'g'))).toContain('FindAllString(text, -1)')
    expect(toCode('go', input('a', ''))).toContain('FindString(text)')
    expect(toCode('php', input('a', 'g'))).toContain('preg_match_all')
  })

  it('converts the replacement syntax', () => {
    const rep = '$2:$1 [$<n>] $& $$'
    const src = '(?<n>a)(b)'
    expect(toCode('js', input(src, 'g', rep))).toContain("'$2:$1 [$<n>] $& $$'")
    expect(toCode('py', input(src, 'g', rep))).toContain(
      '"\\\\g<2>:\\\\g<1> [\\\\g<n>] \\\\g<0> $"'
    )
    expect(toCode('go', input(src, 'g', rep))).toContain('"${2}:${1} [${n}] ${0} $$"')
    expect(toCode('rust', input(src, 'g', rep))).toContain('"${2}:${1} [${n}] ${0} $$"')
    expect(toCode('java', input(src, 'g', rep))).toContain('"$2:$1 [${n}] $0 \\\\$"')
    expect(toCode('csharp', input(src, 'g', rep))).toContain('"${2}:${1} [${n}] $0 $$"')
    expect(toCode('php', input(src, 'g', rep))).toContain("'${2}:${1} [${1}] ${0} $'")
  })

  it('the JS snippet round-trips (eval)', () => {
    for (const [src, flags] of TRICKY) {
      const code = toCode('js', input(src, flags))
      const re = new Function(`${code.split('\n')[0]}; return re`)() as RegExp
      expect([src, re.source, re.flags]).toEqual([src, new RegExp(src, flags).source, flags])
    }
  })

  it.skipIf(!HAS_PYTHON)(
    'the Python snippets compile and match like JS (python3)',
    () => {
      const ascii = TRICKY.filter(([src]) => !src.includes('(?<'))
      const program = [
        'import json',
        `text = ${JSON.stringify(SAMPLE)}`,
        'out = []',
        ...ascii.flatMap(([src, flags]) => [
          toCode('py', input(src, flags))
            .split('\n')
            .filter((l) => l.startsWith('import') || l.startsWith('pattern ='))
            .join('\n'),
          'out.append([list(m.span()) for m in pattern.finditer(text)])',
        ]),
        'print(json.dumps(out))',
      ].join('\n')
      const out = JSON.parse(
        execFileSync('python3', ['-I', '-c', program], { encoding: 'utf8', timeout: 20_000 })
      ) as number[][][]
      ascii.forEach(([src, flags], i) => {
        const js = [...SAMPLE.matchAll(new RegExp(src, `${flags.replace('g', '')}g`))].map((m) => [
          m.index,
          m.index! + m[0].length,
        ])
        expect([src, out[i]]).toEqual([src, js])
      })
    },
    30_000
  )

  it.skipIf(!HAS_GO)(
    'the Go snippets compile and match like JS (go run)',
    () => {
      const cases = TRICKY.filter(([src]) => !src.includes('\\\\"q'))
      const body = cases
        .map(([src, flags]) => {
          const line = toCode('go', input(src, flags))
            .split('\n')
            .find((l) => l.includes('regexp.MustCompile'))!
          return `{\n${line}\nout = append(out, re.FindAllStringIndex(text, -1))\n}`
        })
        .join('\n')
      const program = `package main
import ("encoding/json"; "fmt"; "regexp")
func main() {
text := ${JSON.stringify(SAMPLE)}
out := [][][]int{}
${body}
b, _ := json.Marshal(out)
fmt.Println(string(b))
}
`
      const dir = mkdtempSync(join(tmpdir(), 'regex-tester-go-'))
      try {
        writeFileSync(join(dir, 'main.go'), program)
        const out = JSON.parse(
          execFileSync('go', ['run', join(dir, 'main.go')], {
            encoding: 'utf8',
            timeout: 120_000,
            cwd: dir,
          })
        ) as Array<number[][] | null>
        cases.forEach(([src, flags], i) => {
          const js = [...SAMPLE.matchAll(new RegExp(src, `${flags.replace('g', '')}g`))].map(
            (m) => [m.index, m.index! + m[0].length]
          )
          expect([src, out[i] ?? []]).toEqual([src, js])
        })
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    150_000
  )
})
