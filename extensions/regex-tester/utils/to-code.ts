// cspell:words imsx imsxu
// cspell:words IGNORECASE DOTALL Regexp preg
import type { CodeLanguage } from '../types.ts'
import { captureNames } from './match-kernel.ts'
import { escapeSlashes } from './parse-query.ts'

export interface CodeInput {
  source: string
  flags: string
  replacement: string | null
}

type Part =
  | { lit: string }
  | { group: number }
  | { name: string }
  | { whole: true }
  | { before: true }
  | { after: true }

/** A JS replacement template (`$1`, `$<name>`, `$&`, `$$`) as parts. */
function parseTemplate(template: string, groupCount: number): Part[] {
  const parts: Part[] = []
  let lit = ''
  const push = (p: Part) => {
    if (lit) parts.push({ lit })
    lit = ''
    parts.push(p)
  }
  for (let i = 0; i < template.length; i++) {
    const c = template[i]
    const n = template[i + 1]
    if (c !== '$' || n === undefined) {
      lit += c
      continue
    }
    if (n === '$') {
      lit += '$'
      i++
    } else if (n === '&') {
      push({ whole: true })
      i++
    } else if (n === '`') {
      push({ before: true })
      i++
    } else if (n === "'") {
      push({ after: true })
      i++
    } else if (n >= '0' && n <= '9') {
      const two = template.slice(i + 1, i + 3)
      if (/^\d\d$/.test(two) && Number(two) >= 1 && Number(two) <= groupCount) {
        push({ group: Number(two) })
        i += 2
      } else if (Number(n) >= 1 && Number(n) <= groupCount) {
        push({ group: Number(n) })
        i++
      } else lit += c
    } else if (n === '<') {
      const close = template.indexOf('>', i + 2)
      if (close < 0) lit += c
      else {
        push({ name: template.slice(i + 2, close) })
        i = close
      }
    } else lit += c
  }
  if (lit) parts.push({ lit })
  return parts
}

/** Rewrites `(?P<n>` / `(?P=n)` ↔ `(?<n>` / `\k<n>` outside escapes. */
function namedSyntax(source: string, python: boolean): string {
  let out = ''
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      const k = /^\\k<([A-Za-z_]\w*)>/.exec(source.slice(i))
      if (python && k) {
        out += `(?P=${k[1]})`
        i += k[0].length - 1
        continue
      }
      out += c + (source[i + 1] ?? '')
      i++
      continue
    }
    const rest = source.slice(i)
    let m: RegExpExecArray | null
    if (python && (m = /^\(\?<([A-Za-z_]\w*)>/.exec(rest))) {
      out += `(?P<${m[1]}>`
      i += m[0].length - 1
    } else if (!python && (m = /^\(\?P<([A-Za-z_]\w*)>/.exec(rest))) {
      out += `(?<${m[1]}>`
      i += m[0].length - 1
    } else if (!python && (m = /^\(\?P=([A-Za-z_]\w*)\)/.exec(rest))) {
      out += `\\k<${m[1]}>`
      i += m[0].length - 1
    } else out += c
  }
  return out
}

/** Inline-flag prefix for engines without a flags argument (Go, Rust). */
function inlineFlags(flags: string): string {
  const f = [...'imsx'].filter((x) => flags.includes(x)).join('')
  return f ? `(?${f})` : ''
}

function pyRaw(s: string): string {
  let out = ''
  let backslashes = 0
  for (const c of s) {
    if (c === '"' && backslashes % 2 === 0) out += '\\'
    out += c
    backslashes = c === '\\' ? backslashes + 1 : 0
  }
  return `r"${out}"`
}

function rustRaw(s: string): string {
  let hashes = ''
  if (s.includes('"')) {
    hashes = '#'
    while (s.includes(`"${hashes}`)) hashes += '#'
  }
  return `r${hashes}"${s}"${hashes}`
}

/** A double-quoted string with `\\` and `\"` escapes (Go, Java, Python, C-like). */
function quoted(s: string): string {
  return `"${s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')}"`
}

function singleQuoted(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** The pattern as a string literal in `lang` (flags inline where the language needs that). */
export function patternLiteral(lang: CodeLanguage, source: string, flags = ''): string {
  switch (lang) {
    case 'js':
    case 'ts':
      return `/${escapeSlashes(namedSyntax(source, false))}/${flags}`
    case 'py':
      return pyRaw(namedSyntax(source, true))
    case 'go': {
      const s = inlineFlags(flags) + source
      return s.includes('`') ? quoted(s) : `\`${s}\``
    }
    case 'rust':
      return rustRaw(inlineFlags(flags) + source)
    case 'php': {
      const f = [...'imsxu'].filter((x) => flags.includes(x)).join('')
      return singleQuoted(`/${escapeSlashes(source)}/${f}`)
    }
    case 'java':
      return quoted(namedSyntax(source, false))
    case 'csharp':
      return `@"${namedSyntax(source, false).replace(/"/g, '""')}"`
  }
}

function replacementFor(lang: CodeLanguage, template: string, source: string): string {
  const names = captureNames(source)
  const parts = parseTemplate(template, names.length)
  const indexOf = (name: string) => names.indexOf(name) + 1
  const map = (fn: (p: Part) => string) => parts.map(fn).join('')
  switch (lang) {
    case 'js':
    case 'ts':
      return singleQuoted(template)
    case 'py':
      return quoted(
        map((p) =>
          'lit' in p
            ? p.lit.replace(/\\/g, '\\\\')
            : 'group' in p
              ? `\\g<${p.group}>`
              : 'name' in p
                ? `\\g<${p.name}>`
                : 'whole' in p
                  ? '\\g<0>'
                  : ''
        )
      )
    case 'go':
    case 'rust':
      return quoted(
        map((p) =>
          'lit' in p
            ? p.lit.replace(/\$/g, '$$$$')
            : 'group' in p
              ? `\${${p.group}}`
              : 'name' in p
                ? `\${${p.name}}`
                : 'whole' in p
                  ? '${0}'
                  : ''
        )
      )
    case 'java':
      return quoted(
        map((p) =>
          'lit' in p
            ? p.lit.replace(/\\/g, '\\\\').replace(/\$/g, '\\$')
            : 'group' in p
              ? `$${p.group}`
              : 'name' in p
                ? `\${${p.name}}`
                : 'whole' in p
                  ? '$0'
                  : ''
        )
      )
    case 'csharp':
      return quoted(
        map((p) =>
          'lit' in p
            ? p.lit.replace(/\$/g, '$$$$')
            : 'group' in p
              ? `\${${p.group}}`
              : 'name' in p
                ? `\${${p.name}}`
                : 'whole' in p
                  ? '$0'
                  : 'before' in p
                    ? '$`'
                    : "$'"
        )
      )
    case 'php':
      return singleQuoted(
        map((p) =>
          'lit' in p
            ? p.lit
            : 'group' in p
              ? `\${${p.group}}`
              : 'name' in p
                ? `\${${indexOf(p.name)}}`
                : 'whole' in p
                  ? '${0}'
                  : ''
        )
      )
  }
}

const PY_FLAGS: Record<string, string> = {
  i: 're.IGNORECASE',
  m: 're.MULTILINE',
  s: 're.DOTALL',
  x: 're.VERBOSE',
}
const JAVA_FLAGS: Record<string, string> = {
  i: 'Pattern.CASE_INSENSITIVE',
  m: 'Pattern.MULTILINE',
  s: 'Pattern.DOTALL',
  x: 'Pattern.COMMENTS',
  u: 'Pattern.UNICODE_CASE',
}
const CS_FLAGS: Record<string, string> = {
  i: 'RegexOptions.IgnoreCase',
  m: 'RegexOptions.Multiline',
  s: 'RegexOptions.Singleline',
  x: 'RegexOptions.IgnorePatternWhitespace',
}

function flagList(flags: string, table: Record<string, string>): string[] {
  return [...flags].filter((f) => table[f]).map((f) => table[f])
}

/** A ready-to-paste snippet: compile, then find all (`g`), the first match, or replace. */
export function toCode(lang: CodeLanguage, input: CodeInput): string {
  const { source, flags, replacement } = input
  const all = flags.includes('g')
  const rep = replacement === null ? null : replacementFor(lang, replacement, source)
  switch (lang) {
    case 'js': {
      const lit = patternLiteral('js', source, flags)
      if (rep !== null) return `const re = ${lit}\nconst result = text.replace(re, ${rep})`
      return all
        ? `const re = ${lit}\nconst matches = [...text.matchAll(re)]`
        : `const re = ${lit}\nconst match = text.match(re)`
    }
    case 'ts': {
      const lit = patternLiteral('ts', source, flags)
      if (rep !== null)
        return `const re: RegExp = ${lit}\nconst result: string = text.replace(re, ${rep})`
      return all
        ? `const re: RegExp = ${lit}\nconst matches: RegExpMatchArray[] = [...text.matchAll(re)]`
        : `const re: RegExp = ${lit}\nconst match: RegExpMatchArray | null = text.match(re)`
    }
    case 'py': {
      const f = flagList(flags, PY_FLAGS)
      const compile = `pattern = re.compile(${pyRaw(namedSyntax(source, true))}${f.length ? `, ${f.join(' | ')}` : ''})`
      const use =
        rep !== null
          ? `result = pattern.sub(${rep}, text${all ? '' : ', count=1'})`
          : all
            ? 'matches = pattern.findall(text)'
            : 'match = pattern.search(text)'
      return `import re\n\n${compile}\n${use}`
    }
    case 'go': {
      const compile = `re := regexp.MustCompile(${patternLiteral('go', source, flags)})`
      const use =
        rep !== null
          ? `result := re.ReplaceAllString(text, ${rep})`
          : all
            ? 'matches := re.FindAllString(text, -1)'
            : 'match := re.FindString(text)'
      return `import "regexp"\n\n${compile}\n${use}`
    }
    case 'rust': {
      const compile = `let re = Regex::new(${patternLiteral('rust', source, flags)}).unwrap();`
      const use =
        rep !== null
          ? `let result = re.${all ? 'replace_all' : 'replace'}(text, ${rep});`
          : all
            ? 'let matches: Vec<&str> = re.find_iter(text).map(|m| m.as_str()).collect();'
            : 'let found = re.find(text);'
      return `use regex::Regex;\n\n${compile}\n${use}`
    }
    case 'php': {
      const lit = patternLiteral('php', source, flags)
      if (rep !== null) return `$result = preg_replace(${lit}, ${rep}, $text${all ? '' : ', 1'});`
      return all ? `preg_match_all(${lit}, $text, $matches);` : `preg_match(${lit}, $text, $match);`
    }
    case 'java': {
      const f = flagList(flags, JAVA_FLAGS)
      const compile = `Pattern pattern = Pattern.compile(${patternLiteral('java', source)}${f.length ? `, ${f.join(' | ')}` : ''});`
      const use =
        rep !== null
          ? `String result = pattern.matcher(text).${all ? 'replaceAll' : 'replaceFirst'}(${rep});`
          : all
            ? 'List<String> matches = pattern.matcher(text).results().map(MatchResult::group).toList();'
            : 'Matcher matcher = pattern.matcher(text);\nboolean found = matcher.find();'
      return `import java.util.regex.*;\n\n${compile}\n${use}`
    }
    case 'csharp': {
      const f = flagList(flags, CS_FLAGS)
      const opts = f.length ? `, ${f.join(' | ')}` : ''
      const compile = `var regex = new Regex(${patternLiteral('csharp', source)}${opts});`
      const use =
        rep !== null
          ? all
            ? `var result = regex.Replace(text, ${rep});`
            : `var result = regex.Replace(text, ${rep}, 1);`
          : all
            ? 'var matches = regex.Matches(text);'
            : 'var match = regex.Match(text);'
      return `using System.Text.RegularExpressions;\n\n${compile}\n${use}`
    }
  }
}
