/**
 * Beaver end to end: encrypted background deeplinks over the control socket
 * reach the worker, never show the window, and land in the tool's list.
 * Also covers worker delivery of background deeplinks for the kernel (C26).
 */
import { test, expect } from '../../../src/e2e/fixtures.js'
import net from 'node:net'
import { encryptEnvelope, importPairingKey, parsePairingCode } from '../utils/crypto.ts'

const EXT = 'com.nuxy.beaver'

function send(socketPath: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(socketPath, () => client.end(data))
    client.on('error', reject)
    client.on('close', () => resolve())
  })
}

async function ipc<T>(page: any, channel: string, payload?: unknown): Promise<T> {
  const res = await page.evaluate(
    ([ext, ch, p]: [string, string, unknown]) =>
      (window as any).core.ipc.invoke(ext, ch, p, { callerExtId: ext }),
    [EXT, channel, payload]
  )
  if (!res?.success) throw new Error(res?.error ?? `${channel} failed`)
  return res.data as T
}

function mediaPacket(tabId: number, ts = Date.now()) {
  return {
    v: 1,
    ts,
    browser: 'chrome',
    tab: { id: tabId, url: 'https://example.com/watch/1', title: 'E2E page' },
    userAgent: 'E2E',
    cookies: { 'cdn.example.com': 'session=e2e-secret' },
    media: [
      {
        id: `${tabId}:1`,
        kind: 'hls',
        url: 'https://cdn.example.com/v/master.m3u8',
        title: 'E2E video',
        height: 720,
        cookieDomain: 'cdn.example.com',
      },
    ],
  }
}

test.describe('Beaver background deeplinks', () => {
  test('encrypted packets list media without showing the window; forged ones are dropped', async ({
    socketPath,
    electronApp,
    appPage,
  }) => {
    const isVisible = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())
    await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide())

    const pairing = await ipc<{ keyId: string; code: string }>(appPage, 'pairing', { reveal: true })
    const key = await importPairingKey(parsePairingCode(pairing.code)!)
    const deeplink = async (path: string, body: unknown, k = pairing.keyId) =>
      `open:nuxy://${EXT}/${path}?bg=1&k=${k}&d=${await encryptEnvelope(key, path, JSON.stringify(body))}\n`

    // Forged: right keyId, wrong key.
    const forgedKey = await importPairingKey(new Uint8Array(32).fill(1))
    const forged = await encryptEnvelope(forgedKey, 'media', JSON.stringify(mediaPacket(7)))
    await send(socketPath, `open:nuxy://${EXT}/media?bg=1&k=${pairing.keyId}&d=${forged}`)

    await send(socketPath, await deeplink('media', mediaPacket(412)))

    await expect
      .poll(
        async () =>
          (await ipc<{ tabs: Array<{ id: number }> }>(appPage, 'list')).tabs.map((t) => t.id),
        {
          timeout: 3000,
        }
      )
      .toEqual([412])
    expect(await isVisible()).toBe(false)

    const listed = await ipc<{ paired: boolean; tabs: unknown[] }>(appPage, 'list')
    expect(listed.paired).toBe(true)
    expect(JSON.stringify(listed)).not.toContain('e2e-secret')

    await send(socketPath, await deeplink('tab-closed', { v: 1, ts: Date.now(), tab: { id: 412 } }))
    await expect
      .poll(async () => (await ipc<{ tabs: unknown[] }>(appPage, 'list')).tabs.length, {
        timeout: 3000,
      })
      .toBe(0)
    expect(await isVisible()).toBe(false)
  })

  test('the tool lists the tab and its media', async ({ socketPath, appPage }) => {
    const pairing = await ipc<{ keyId: string; code: string }>(appPage, 'pairing', { reveal: true })
    const key = await importPairingKey(parsePairingCode(pairing.code)!)
    const d = await encryptEnvelope(key, 'media', JSON.stringify(mediaPacket(77)))
    await send(socketPath, `open:nuxy://${EXT}/media?bg=1&k=${pairing.keyId}&d=${d}\n`)
    await send(socketPath, `open:nuxy://${EXT}\n`)

    const tool = appPage.locator('nuxy-tool-beaver')
    await expect(tool).toBeVisible({ timeout: 5000 })
    await expect(tool).toContainText('E2E page', { timeout: 5000 })
    await expect(tool).toContainText('E2E video')
    await expect(tool).toContainText('cdn.example.com')
    if (process.env.BEAVER_SCREENSHOT)
      await appPage.screenshot({ path: process.env.BEAVER_SCREENSHOT })
  })
})
