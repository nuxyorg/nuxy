/**
 * The root-side helper of an admin session, run as `node -e HELPER_SOURCE` under pkexec.
 *
 * It talks only over its own stdin/stdout (JSON lines), so no other process can reach it:
 *   ← {"type":"ready"}                                      once started
 *   → {"type":"deadline","at":<epoch ms>}                    set / move the end of the session
 *   → {"type":"run","id":n,"cmd":"…","args":[…],"timeoutMs":n}
 *   ← {"type":"result","id":n,"code":n,"stdout":"…","stderr":"…","timedOut"?:true}
 *   ← {"type":"result","id":n,"error":"expired"}             no deadline yet, or past it
 *
 * It exits by itself when the deadline passes or when stdin closes (the app quit or crashed),
 * so a session can never outlive the time the user chose. Commands run without a shell.
 */
export const HELPER_SOURCE = String.raw`
'use strict'
const { spawn } = require('child_process')
const readline = require('readline')
const MAX_OUTPUT = 8 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 120000
let deadline = 0
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const expired = () => deadline === 0 || Date.now() >= deadline
setInterval(() => { if (deadline !== 0 && Date.now() >= deadline) process.exit(0) }, 250)
function collect(stream) {
  const chunks = []
  let size = 0
  stream.on('data', (c) => {
    if (size >= MAX_OUTPUT) return
    chunks.push(c)
    size += c.length
  })
  return () => Buffer.concat(chunks).toString('utf8')
}
function run(m) {
  if (expired()) return send({ type: 'result', id: m.id, error: 'expired' })
  const cmd = typeof m.cmd === 'string' ? m.cmd : ''
  const args = Array.isArray(m.args) ? m.args.filter((a) => typeof a === 'string') : []
  const limit = typeof m.timeoutMs === 'number' && m.timeoutMs > 0 ? m.timeoutMs : DEFAULT_TIMEOUT_MS
  let child
  try {
    child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    return send({ type: 'result', id: m.id, code: 127, stdout: '', stderr: String(e && e.message) })
  }
  const out = collect(child.stdout)
  const err = collect(child.stderr)
  let timedOut = false
  let done = false
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, limit)
  const finish = (msg) => {
    if (done) return
    done = true
    clearTimeout(timer)
    send(Object.assign({ type: 'result', id: m.id }, msg, timedOut ? { timedOut: true } : {}))
  }
  child.on('error', (e) => finish({ code: 127, stdout: '', stderr: String(e && e.message) }))
  child.on('close', (code, signal) =>
    finish({ code: code === null ? (signal ? 128 + 9 : 1) : code, stdout: out(), stderr: err() }))
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (!m || typeof m !== 'object') return
  if (m.type === 'deadline' && typeof m.at === 'number') deadline = m.at
  else if (m.type === 'run') run(m)
}).on('close', () => process.exit(0))
send({ type: 'ready' })
`
