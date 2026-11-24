// cspell:words nodot
// cspell:words kimlik journald
import type { LibraryEntry, Translate } from '../types.ts'
import { formatQuery } from './parse-query.ts'

/**
 * Curated patterns. Every entry is tested against its samples (`matches` must
 * match as a whole, `rejects` must not) and passes the ReDoS check.
 */
export const LIBRARY: LibraryEntry[] = [
  {
    id: 'email',
    category: 'contact',
    source: "[\\w.+'-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}",
    flags: 'g',
    matches: ['user@example.com', 'first.last+tag@sub.example.co.uk'],
    rejects: ['user@localhost', '@example.com', 'user@@example.com'],
  },
  {
    id: 'url',
    category: 'contact',
    source: 'https?:\\/\\/[^\\s/$.?#][^\\s]*',
    flags: 'g',
    matches: ['https://example.com', 'http://localhost:3000/path?q=1#top'],
    rejects: ['ftp://example.com', 'https:// spaced.com'],
  },
  {
    id: 'domain',
    category: 'contact',
    source: '(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,}',
    flags: 'g',
    matches: ['example.com', 'sub.domain-name.org'],
    rejects: ['-bad.com', 'nodot', 'a..com'],
  },
  {
    id: 'ipv4',
    category: 'network',
    source:
      '(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)',
    flags: 'g',
    matches: ['192.168.1.1', '255.255.255.255', '0.0.0.0'],
    rejects: ['256.1.1.1', '1.2.3', '01.2.3.4'],
  },
  {
    id: 'ipv6',
    category: 'network',
    source:
      '(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){1,7}:|(?:[0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}|::(?:[0-9A-Fa-f]{1,4}:){0,5}[0-9A-Fa-f]{1,4}|::',
    flags: 'g',
    matches: ['2001:db8:0:0:0:0:2:1', 'fe80::1', '::1', '::'],
    rejects: ['2001:db8::g', '12345::1'],
  },
  {
    id: 'mac',
    category: 'network',
    source: '[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}',
    flags: 'g',
    matches: ['00:1A:2B:3C:4D:5E', 'aa-bb-cc-dd-ee-ff'],
    rejects: ['00:1A:2B:3C:4D', '00:1A:2B:3C:4D:5G'],
  },
  {
    id: 'isoDate',
    category: 'time',
    source: '\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])',
    flags: 'g',
    matches: ['2026-11-24', '1999-01-31'],
    rejects: ['2026-13-01', '2026-11-32', '26-11-24'],
  },
  {
    id: 'time',
    category: 'time',
    source: '(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?',
    flags: 'g',
    matches: ['09:30', '23:59:59'],
    rejects: ['24:00', '9:30', '12:60'],
  },
  {
    id: 'isoDateTime',
    category: 'time',
    source:
      '\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|[+-](?:[01]\\d|2[0-3]):?[0-5]\\d)?',
    flags: 'g',
    matches: ['2026-11-24T10:00:00Z', '2026-11-24T10:00:00.123+03:00', '2026-11-24T10:00'],
    rejects: ['2026-11-24 10:00', '2026-11-24T25:00'],
  },
  {
    id: 'hexColor',
    category: 'code',
    source: '#(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})',
    flags: 'g',
    matches: ['#fff', '#ff8800', '#ff880080'],
    rejects: ['ff8800', '#ggg', '#ff88800'],
  },
  {
    id: 'uuid',
    category: 'code',
    source: '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
    flags: 'g',
    matches: ['123e4567-e89b-12d3-a456-426614174000'],
    rejects: ['123e4567-e89b-12d3-a456-42661417400', '123e4567e89b12d3a456426614174000'],
  },
  {
    id: 'semver',
    category: 'code',
    source:
      '(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?',
    flags: 'g',
    matches: ['1.0.0', '2.10.3-beta.1', '1.0.0+build.5'],
    rejects: ['1.0', '01.0.0', 'v1.0.0'],
  },
  {
    id: 'phoneTr',
    category: 'local',
    source: '(?:\\+90|0)?\\s?5\\d{2}\\s?\\d{3}\\s?\\d{2}\\s?\\d{2}',
    flags: 'g',
    matches: ['+90 532 123 45 67', '05321234567', '532 123 45 67'],
    rejects: ['+90 212 123 45 67', '0532 123 45'],
  },
  {
    id: 'tcKimlik',
    category: 'local',
    source: '[1-9]\\d{10}',
    flags: 'g',
    matches: ['10000000146'],
    rejects: ['01234567890', '1234567890'],
  },
  {
    id: 'iban',
    category: 'local',
    source: '[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?',
    flags: 'g',
    matches: ['TR330006100519786457841326', 'DE89 3704 0044 0532 0130 00'],
    rejects: ['tr330006100519786457841326', 'TR33'],
  },
  {
    id: 'creditCard',
    category: 'local',
    source: '(?:\\d{4}[ -]?){3}\\d{4}|3[47]\\d{2}[ -]?\\d{6}[ -]?\\d{5}',
    flags: 'g',
    matches: ['4111 1111 1111 1111', '4111-1111-1111-1111', '378282246310005'],
    rejects: ['4111 1111 1111', '4111a1111b1111c1111'],
  },
  {
    id: 'slug',
    category: 'files',
    source: '[a-z0-9]+(?:-[a-z0-9]+)*',
    flags: 'g',
    matches: ['hello-world', 'regex-tester-2'],
    rejects: ['Hello-World', 'double--dash', '-start'],
  },
  {
    id: 'posixPath',
    category: 'files',
    source: '(?:\\/[^\\/\\0\\n]+)+\\/?|\\/',
    flags: 'g',
    matches: ['/usr/local/bin', '/home/user/file.txt', '/'],
    rejects: ['relative/path', 'C:\\Windows'],
  },
  {
    id: 'windowsPath',
    category: 'files',
    source: '[A-Za-z]:\\\\(?:[^\\\\/:*?"<>|\\r\\n]+\\\\)*[^\\\\/:*?"<>|\\r\\n]*',
    flags: 'g',
    matches: ['C:\\Windows\\System32', 'D:\\file.txt', 'C:\\'],
    rejects: ['/usr/bin', 'C:/Windows'],
  },
  {
    id: 'nginxLog',
    category: 'files',
    source:
      '(\\d{1,3}(?:\\.\\d{1,3}){3}) - (\\S+) \\[([^\\]]+)\\] "(\\w+) (\\S+) ([^"]+)" (\\d{3}) (\\d+|-)(?: "([^"]*)" "([^"]*)")?',
    flags: 'gm',
    matches: [
      '203.0.113.5 - - [24/Nov/2026:10:00:00 +0000] "GET /index.html HTTP/1.1" 200 512 "-" "curl/8.0"',
    ],
    rejects: ['GET /index.html 200'],
  },
  {
    id: 'journald',
    category: 'files',
    source: '(\\w{3} [ \\d]\\d \\d{2}:\\d{2}:\\d{2}) (\\S+) ([^\\[:\\s]+)(?:\\[(\\d+)\\])?: (.*)',
    flags: 'gm',
    matches: ['Nov 24 10:00:00 host sshd[1234]: Accepted publickey for user'],
    rejects: ['2026-11-24 10:00:00 host sshd: x'],
  },
  {
    id: 'apacheLog',
    category: 'files',
    source:
      '\\[(\\w{3} \\w{3} \\d{2} [\\d:.]+ \\d{4})\\] \\[([\\w:]+)\\] (?:\\[pid (\\d+)[^\\]]*\\] )?(.*)',
    flags: 'gm',
    matches: [
      '[Tue Nov 24 10:00:00.123456 2026] [core:error] [pid 42] AH00037: Symbolic link not allowed',
    ],
    rejects: ['Nov 24 10:00:00 error'],
  },
]

/** The omnibar text that loads an entry. */
export function entryQuery(e: LibraryEntry): string {
  return formatQuery({ flavour: 'js', source: e.source, flags: e.flags, replacement: null })
}

/** Test text for an entry: its samples, one per line, matching ones first. */
export function entryText(e: LibraryEntry): string {
  return [...e.matches, ...e.rejects].join('\n')
}

/** Entries whose localised name, id or category contains `query`. */
export function filterLibrary(
  entries: LibraryEntry[],
  query: string,
  t: Translate
): LibraryEntry[] {
  const q = query.trim().toLocaleLowerCase()
  if (!q) return entries
  return entries.filter((e) =>
    [e.id, t(`library.${e.id}.name`), t(`category.${e.category}`)].some((s) =>
      s.toLocaleLowerCase().includes(q)
    )
  )
}
