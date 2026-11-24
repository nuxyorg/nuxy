#!/usr/bin/env node
// cspell:words annotations annotationsDerived gemoji confusables tts unassigned
/**
 * Rebuilds `data/*.ts` from the official sources. Run by hand when Unicode or CLDR
 * updates, then commit the output:
 *
 *   node extensions/symbols/scripts/build-data.mjs [--cache <dir>] [--offline]
 *
 * Downloads are cached in `<tmp>/nuxy-symbols-src` (or `--cache`); `--offline` uses
 * only the cache. The extension backend only loads `.ts` modules, so each data file
 * is a module exporting JSON (or a compact line format) as a string, parsed on first use.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CLDR = 'https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json'
const UCD = 'https://unicode.org/Public/UCD/latest/ucd'

export const LANGS = ['en', 'tr', 'ja']

export const SOURCES = {
  'emoji-test.txt': 'https://unicode.org/Public/emoji/latest/emoji-test.txt',
  'UnicodeData.txt': `${UCD}/UnicodeData.txt`,
  'Blocks.txt': `${UCD}/Blocks.txt`,
  'Scripts.txt': `${UCD}/Scripts.txt`,
  'confusables.txt': 'https://www.unicode.org/Public/security/latest/confusables.txt',
  'gemoji.json': 'https://raw.githubusercontent.com/github/gemoji/master/db/emoji.json',
  'entities.json': 'https://html.spec.whatwg.org/entities.json',
  'cldr-pkg.json': `${CLDR}/cldr-annotations-full/package.json`,
  ...Object.fromEntries(
    LANGS.flatMap((l) => [
      [`ann-${l}.json`, `${CLDR}/cldr-annotations-full/annotations/${l}/annotations.json`],
      [
        `der-${l}.json`,
        `${CLDR}/cldr-annotations-derived-full/annotationsDerived/${l}/annotations.json`,
      ],
    ])
  ),
}

/** Category ids, in display order. Indexes into this list are stored in the data. */
export const CATEGORIES = [
  'smileys',
  'people',
  'nature',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
  'arrows',
  'math',
  'currency',
  'typography',
  'keyboard',
  'box',
  'greek',
  'super',
  'roman',
]

const EMOJI_GROUPS = {
  'Smileys & Emotion': 'smileys',
  'People & Body': 'people',
  'Animals & Nature': 'nature',
  'Food & Drink': 'food',
  'Travel & Places': 'travel',
  Activities: 'activities',
  Objects: 'objects',
  Symbols: 'symbols',
  Flags: 'flags',
}

/** Emoji subgroups that also belong to a symbol category. */
const SUBGROUP_CATS = { arrow: 'arrows', math: 'math', currency: 'currency' }

const TONE_MODIFIERS = [0x1f3fb, 0x1f3fc, 0x1f3fd, 0x1f3fe, 0x1f3ff]
const HANDSHAKE = 0x1f91d
const ZWJ = 0x200d

/** Names left out of the identify table to keep it small (shown as block + code point). */
const SKIPPED_NAMES =
  /^(CJK COMPATIBILITY IDEOGRAPH|TANGUT|KHITAN|NUSHU CHARACTER|EGYPTIAN HIEROGLYPH|CUNEIFORM|ANATOLIAN HIEROGLYPH|SIGNWRITING|BAMUM LETTER PHASE|YI SYLLABLE|LINEAR A SIGN|LINEAR B |MAYAN|DUPLOYAN|ZNAMENNY|VITHKUQI|CYPRO-MINOAN|SUTTON|MEROITIC|OLD |GARAY|TULU|BYZANTINE MUSICAL|MUSICAL SYMBOL|KAWI|TANGSA)/

const stripVs = (s) => s.replace(/\uFE0F/g, '')
const cps = (s) => [...s].map((c) => c.codePointAt(0))
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0')

// ── Parsers ───────────────────────────────────────────────────────────────────

export function parseEmojiTest(text) {
  const version = /^# Version: ([\d.]+)/m.exec(text)?.[1] ?? '?'
  const emoji = []
  const qualified = new Set()
  let group = ''
  let subgroup = ''
  for (const line of text.split('\n')) {
    const g = /^# group: (.+)$/.exec(line)
    if (g) group = g[1].trim()
    const sg = /^# subgroup: (.+)$/.exec(line)
    if (sg) subgroup = sg[1].trim()
    const m = /^([0-9A-F ]+?)\s*;\s*fully-qualified\s*#/.exec(line)
    if (!m) continue
    const char = String.fromCodePoint(...m[1].split(' ').map((h) => parseInt(h, 16)))
    qualified.add(char)
    emoji.push({ char, group, subgroup })
  }
  return { version, emoji, qualified }
}

export function parseUnicodeData(text) {
  const names = new Map()
  const ranges = []
  let open = null
  for (const line of text.split('\n')) {
    if (!line) continue
    const f = line.split(';')
    const cp = parseInt(f[0], 16)
    let name = f[1]
    const first = /^<(.+), First>$/.exec(name)
    if (first) {
      open = { start: cp, label: first[1] }
      continue
    }
    if (/^<.+, Last>$/.test(name) && open) {
      ranges.push({ start: open.start, end: cp, label: open.label })
      open = null
      continue
    }
    if (name === '<control>') name = f[10] || ''
    if (name) names.set(cp, { name, gc: f[2] })
  }
  return { names, ranges }
}

export function parseBlocks(text) {
  const version = /Blocks-([\d.]+)\.txt/.exec(text)?.[1] ?? '?'
  const blocks = []
  for (const line of text.split('\n')) {
    const m = /^([0-9A-F]+)\.\.([0-9A-F]+); (.+)$/.exec(line.trim())
    if (m) blocks.push({ start: parseInt(m[1], 16), end: parseInt(m[2], 16), name: m[3] })
  }
  return { version, blocks }
}

/** Script names, the most common first (runtime tests them with `\p{Script=…}`). */
export function parseScripts(text) {
  const counts = new Map()
  for (const line of text.split('\n')) {
    const m = /^([0-9A-F]+)(?:\.\.([0-9A-F]+))?\s*; (\w+)/.exec(line)
    if (!m) continue
    const n = m[2] ? parseInt(m[2], 16) - parseInt(m[1], 16) + 1 : 1
    counts.set(m[3], (counts.get(m[3]) ?? 0) + n)
  }
  return [...counts.entries()]
    .filter(([name]) => name !== 'Common' && name !== 'Inherited')
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
}

/** Non-ASCII characters that look like one printable ASCII character. */
export function parseConfusables(text) {
  const map = new Map()
  for (const line of text.split('\n')) {
    const m = /^([0-9A-F]+)\s*;\s*([0-9A-F]+)\s*;\s*MA/.exec(line)
    if (!m) continue
    const src = parseInt(m[1], 16)
    const target = parseInt(m[2], 16)
    if (src < 0x80 || target < 0x21 || target > 0x7e) continue
    map.set(src, String.fromCodePoint(target))
  }
  return map
}

// ── Skin tones ────────────────────────────────────────────────────────────────

/** Inserts a Fitzpatrick modifier after each person in the sequence. Mirrors utils/skin-tone.ts. */
export function applyTone(char, modifier, bases) {
  const list = cps(char)
  const zwj = list.includes(ZWJ)
  const out = []
  for (let i = 0; i < list.length; i++) {
    const cp = list[i]
    out.push(cp)
    if (bases.has(cp) && !(zwj && cp === HANDSHAKE)) {
      out.push(modifier)
      if (list[i + 1] === 0xfe0f) i++
    }
  }
  return String.fromCodePoint(...out)
}

function modifierBases(qualified) {
  const bases = new Set()
  for (const char of qualified) {
    const list = cps(char)
    list.forEach((cp, i) => {
      if (i > 0 && TONE_MODIFIERS.includes(cp)) bases.add(list[i - 1])
    })
  }
  return bases
}

// ── Assembly ──────────────────────────────────────────────────────────────────

function expand(spec) {
  const [a, b] = spec.split('-').map((h) => parseInt(h, 16))
  const out = []
  for (let cp = a; cp <= (b ?? a); cp++) out.push(cp)
  return out
}

function annotation(src, lang, char) {
  const key = stripVs(char)
  const a = src.ann[lang][key] ?? src.der[lang][key]
  if (!a) return null
  return { name: a.tts?.[0] ?? '', keywords: a.default ?? [] }
}

function fallbackCategory(gc) {
  if (gc.startsWith('P')) return 'typography'
  if (gc === 'Sm') return 'math'
  if (gc === 'Sc') return 'currency'
  return 'symbols'
}

/**
 * @param src parsed sources: { emojiTest, unicode, blocks, scripts, confusables, gemoji,
 *   entities, ann: {lang: {char: {default, tts}}}, der, curated, cldrVersion }
 */
export function buildData(src) {
  const { curated } = src
  const unicode = src.unicode
  const bases = modifierBases(src.emojiTest.qualified)
  const entries = []
  const byKey = new Map()

  const add = (char, cats, emoji) => {
    const e = { char, cats: new Set(cats), emoji, tone: false, uname: '', codes: [] }
    entries.push(e)
    byKey.set(stripVs(char), e)
    return e
  }

  for (const { char, group, subgroup } of src.emojiTest.emoji) {
    const cat = EMOJI_GROUPS[group]
    if (!cat) continue
    if (cps(char).some((cp) => TONE_MODIFIERS.includes(cp))) continue
    const e = add(char, [cat], true)
    if (SUBGROUP_CATS[subgroup]) e.cats.add(SUBGROUP_CATS[subgroup])
    e.tone = TONE_MODIFIERS.every((m) => {
      const toned = applyTone(char, m, bases)
      return toned !== char && src.emojiTest.qualified.has(toned)
    })
  }
  const emojiCount = entries.length

  // `symbols` is the fallback: it never joins a character that already has a category.
  const addSymbol = (cp, cat) => {
    const key = String.fromCodePoint(cp)
    const existing = byKey.get(key)
    if (existing) {
      if (cat !== 'symbols') existing.cats.add(cat)
      return
    }
    if (unicode.names.has(cp)) add(key, [cat], false)
  }
  for (const [cat, specs] of Object.entries(curated.categories)) {
    for (const spec of specs) for (const cp of expand(spec)) addSymbol(cp, cat)
  }
  for (const ch of curated.keyboard) addSymbol(ch.codePointAt(0), 'keyboard')
  for (const key of Object.keys(src.ann.en)) {
    const list = cps(key)
    if (list.length !== 1 || byKey.has(key) || TONE_MODIFIERS.includes(list[0])) continue
    const info = unicode.names.get(list[0])
    if (info) addSymbol(list[0], fallbackCategory(info.gc))
  }

  // Emoji keep the emoji-test order; symbols follow by category, then code point.
  const catIndex = (c) => CATEGORIES.indexOf(c)
  const symbolList = entries.slice(emojiCount).sort((a, b) => {
    const ca = Math.min(...[...a.cats].map(catIndex))
    const cb = Math.min(...[...b.cats].map(catIndex))
    return ca - cb || a.char.codePointAt(0) - b.char.codePointAt(0)
  })
  const ordered = [...entries.slice(0, emojiCount), ...symbolList]

  const gemoji = new Map(src.gemoji.map((g) => [stripVs(g.emoji), g]))
  const names = Object.fromEntries(LANGS.map((l) => [l, {}]))

  for (const e of ordered) {
    const list = cps(stripVs(e.char))
    if (list.length === 1) e.uname = unicode.names.get(list[0])?.name ?? ''
    const g = gemoji.get(stripVs(e.char))
    if (g) e.codes = g.aliases
    for (const lang of LANGS) {
      const a = annotation(src, lang, e.char)
      let name = a?.name ?? ''
      const keywords = [...(a?.keywords ?? [])]
      if (lang === 'en' && g) keywords.push(...g.tags)
      const extra = curated.extra[lang]?.[e.char] ?? curated.extra[lang]?.[stripVs(e.char)]
      if (extra) {
        if (!name && extra[0]) name = extra[0]
        keywords.push(...extra.slice(1))
      }
      if (!e.emoji) {
        for (const cat of e.cats) keywords.push(...(curated.categoryKeywords[cat]?.[lang] ?? []))
      }
      const seen = new Set([name.toLowerCase()])
      const kws = keywords.filter((k) => {
        const f = k.toLowerCase()
        if (!k || seen.has(f)) return false
        seen.add(f)
        return true
      })
      if (name || kws.length) names[lang][e.char] = [name, ...kws]
    }
  }

  const popular = []
  for (const p of curated.popular) {
    const e = byKey.get(stripVs(p))
    if (e) popular.push(e.char)
    else console.warn(`build-data: popular ${p} is not in the data`)
  }

  const base = {
    cats: CATEGORIES,
    bases: [...bases].sort((a, b) => a - b),
    popular,
    e: ordered.map((e) => [
      e.char,
      [...e.cats].map(catIndex).sort((a, b) => a - b),
      (e.emoji ? 1 : 0) | (e.tone ? 2 : 0),
      e.uname,
      e.codes.join(' '),
    ]),
  }

  return { base, names, unicode: buildUnicodeTables(src) }
}

function buildUnicodeTables(src) {
  const lines = []
  const algorithmic = []
  let prev = -1
  let prevName = ''
  for (const [cp, { name }] of src.unicode.names) {
    if (SKIPPED_NAMES.test(name)) {
      const m = /^(.*-)([0-9A-F]{4,6})$/.exec(name)
      if (m && parseInt(m[2], 16) === cp) {
        const last = algorithmic.at(-1)
        if (last && last.label === m[1] && last.end === cp - 1) last.end = cp
        else algorithmic.push({ start: cp, end: cp, label: m[1] })
      }
      continue
    }
    let shared = 0
    while (shared < name.length && name[shared] === prevName[shared]) shared++
    const gap = cp - prev - 1
    lines.push(`${gap ? gap.toString(36) : ''},${shared.toString(36)},${name.slice(shared)}`)
    prev = cp
    prevName = name
  }
  const ranges = [
    ...src.unicode.ranges.map((r) => ({
      ...r,
      label: /^CJK Ideograph/.test(r.label)
        ? 'CJK UNIFIED IDEOGRAPH-'
        : /^Tangut Ideograph/.test(r.label)
          ? 'TANGUT IDEOGRAPH-'
          : /^Hangul Syllable/.test(r.label)
            ? 'HANGUL SYLLABLE'
            : '',
    })),
    ...algorithmic,
  ]
    .filter((r) => r.label)
    .sort((a, b) => a.start - b.start)

  const entities = {}
  for (const [key, { characters }] of Object.entries(src.entities)) {
    if (key.endsWith(';')) entities[key.slice(1, -1)] = characters
  }

  return {
    names: lines.join('\n'),
    ranges: ranges.map((r) => `${hex(r.start)},${hex(r.end)},${r.label}`).join('\n'),
    blocks: src.blocks.blocks.map((b) => `${hex(b.start)},${hex(b.end)},${b.name}`).join('\n'),
    scripts: src.scripts.join(','),
    confusables: [...src.confusables].map(([cp, t]) => `${hex(cp)} ${t}`).join('\n'),
    entities,
  }
}

// ── Output ────────────────────────────────────────────────────────────────────

/** A single-quoted TS string literal; invisible characters are escaped. */
export function tsString(text) {
  const body = JSON.stringify(text)
    .slice(1, -1)
    .replace(/\\"/g, '"')
    .replace(/'/g, "\\'")
    .replace(/[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Co}]/gu, (c) =>
      c === ' ' ? c : `\\u{${c.codePointAt(0).toString(16).toUpperCase()}}`
    )
  return `'${body}'`
}

export function renderModules(data, version) {
  const header = (what) =>
    `// Generated by scripts/build-data.mjs (${version}): ${what}. Do not edit by hand.\n`
  const json = (v) => tsString(JSON.stringify(v))
  const u = data.unicode
  return {
    'base.ts':
      header('code points, categories, shortcodes') +
      `export const VERSION = ${tsString(version)}\n\nexport default ${json(data.base)}\n`,
    ...Object.fromEntries(
      LANGS.map((l) => [
        `names-${l}.ts`,
        header(`CLDR names and keywords (${l})`) + `export default ${json(data.names[l])}\n`,
      ])
    ),
    'unicode.ts':
      header('Unicode names, blocks, scripts, confusables, HTML entities') +
      `export const NAMES = ${tsString(u.names)}\n\n` +
      `export const RANGES = ${tsString(u.ranges)}\n\n` +
      `export const BLOCKS = ${tsString(u.blocks)}\n\n` +
      `export const SCRIPTS = ${tsString(u.scripts)}\n\n` +
      `export const CONFUSABLES = ${tsString(u.confusables)}\n\n` +
      `export const ENTITIES = ${json(u.entities)}\n`,
    VERSION: `${version}\n`,
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────

async function fetchSources(cacheDir, offline) {
  await mkdir(cacheDir, { recursive: true })
  const out = {}
  for (const [file, url] of Object.entries(SOURCES)) {
    const path = join(cacheDir, file)
    if (!existsSync(path)) {
      if (offline) throw new Error(`missing ${path} (run without --offline)`)
      console.log(`build-data: downloading ${url}`)
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
      await writeFile(path, await res.text())
    }
    out[file] = await readFile(path, 'utf8')
  }
  return out
}

async function main() {
  const args = process.argv.slice(2)
  const cacheIdx = args.indexOf('--cache')
  const cacheDir = cacheIdx >= 0 ? args[cacheIdx + 1] : join(tmpdir(), 'nuxy-symbols-src')
  const raw = await fetchSources(cacheDir, args.includes('--offline'))
  const dataDir = fileURLToPath(new URL('../data/', import.meta.url))
  const curated = JSON.parse(await readFile(join(dataDir, 'curated.json'), 'utf8'))

  const emojiTest = parseEmojiTest(raw['emoji-test.txt'])
  const blocks = parseBlocks(raw['Blocks.txt'])
  const cldrVersion = JSON.parse(raw['cldr-pkg.json']).version.split('.')[0]
  const src = {
    curated,
    emojiTest,
    blocks,
    unicode: parseUnicodeData(raw['UnicodeData.txt']),
    scripts: parseScripts(raw['Scripts.txt']),
    confusables: parseConfusables(raw['confusables.txt']),
    gemoji: JSON.parse(raw['gemoji.json']),
    entities: JSON.parse(raw['entities.json']),
    ann: Object.fromEntries(
      LANGS.map((l) => [l, JSON.parse(raw[`ann-${l}.json`]).annotations.annotations])
    ),
    der: Object.fromEntries(
      LANGS.map((l) => [l, JSON.parse(raw[`der-${l}.json`]).annotationsDerived.annotations])
    ),
  }
  const version = `Unicode ${blocks.version.replace(/\.0$/, '')}, Emoji ${emojiTest.version}, CLDR ${cldrVersion}`
  const data = buildData(src)
  const files = renderModules(data, version)
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dataDir, name), content)
    console.log(`build-data: ${name} ${(Buffer.byteLength(content) / 1024).toFixed(0)} kB`)
  }
  console.log(`build-data: ${data.base.e.length} entries (${version})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
