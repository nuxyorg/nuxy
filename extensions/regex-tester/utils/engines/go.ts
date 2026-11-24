// cspell:words Atoi Subexp strconv filepath
import type { Match } from '../../types.ts'
import { byteToUtf16 } from '../text.ts'
import type { EngineParse } from './pcre.ts'

/** Bump when the helper changes: the cached binary name includes it. */
export const GO_HELPER_VERSION = 1

/**
 * The tiny helper, built once into the extension cache directory. Run as
 * `helper <dir> <flags> <limit>`; the pattern and text are files in `<dir>`.
 */
export const GO_HELPER_SOURCE = `package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

func emit(v any) {
	b, _ := json.Marshal(v)
	fmt.Println(string(b))
}

func main() {
	dir, flags := os.Args[1], os.Args[2]
	limit, _ := strconv.Atoi(os.Args[3])
	src, err := os.ReadFile(filepath.Join(dir, "pattern"))
	if err != nil {
		emit(map[string]any{"ok": false, "error": err.Error()})
		return
	}
	text, err := os.ReadFile(filepath.Join(dir, "text"))
	if err != nil {
		emit(map[string]any{"ok": false, "error": err.Error()})
		return
	}
	prefix := ""
	for _, c := range "imsU" {
		if strings.ContainsRune(flags, c) {
			prefix += string(c)
		}
	}
	pattern := string(src)
	if prefix != "" {
		pattern = "(?" + prefix + ")" + pattern
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		emit(map[string]any{"ok": false, "error": err.Error()})
		return
	}
	n := 1
	if strings.ContainsRune(flags, 'g') {
		n = limit + 1
	}
	idx := re.FindAllSubmatchIndex(text, n)
	truncated := len(idx) > limit
	if truncated {
		idx = idx[:limit]
	}
	if idx == nil {
		idx = [][]int{}
	}
	emit(map[string]any{"ok": true, "names": re.SubexpNames()[1:], "matches": idx, "truncated": truncated})
}
`

interface Reply {
  ok: boolean
  error?: string
  names?: string[]
  matches?: number[][]
  truncated?: boolean
}

/** Go reports UTF-8 byte offsets, `-1` for a group that did not take part. */
export function parseGo(stdout: string, text: string): EngineParse {
  let reply: Reply
  try {
    reply = JSON.parse(stdout) as Reply
  } catch {
    return { ok: false, error: stdout.trim().slice(0, 200) || 'no output' }
  }
  if (!reply.ok) return { ok: false, error: reply.error ?? 'error' }
  const toU = byteToUtf16(text)
  const names = reply.names ?? []
  const matches: Match[] = (reply.matches ?? []).map((m) => {
    const start = toU(m[0])
    const end = toU(m[1])
    const groups = []
    for (let i = 2; i + 1 < m.length; i += 2) {
      const set = m[i] >= 0
      const a = set ? toU(m[i]) : null
      const b = set ? toU(m[i + 1]) : null
      groups.push({
        index: i / 2,
        name: names[i / 2 - 1] || null,
        value: set ? text.slice(a!, b!) : null,
        start: a,
        end: b,
      })
    }
    return { start, end, text: text.slice(start, end), groups }
  })
  return { ok: true, matches, truncated: reply.truncated === true }
}
