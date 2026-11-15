/**
 * Background deeplinks and control-socket framing (Beaver Phase 1).
 *
 * Delivery to a worker is covered end to end with Beaver
 * (extensions/beaver/tests/e2e.spec.ts); the installed extension set has no
 * background deeplink of its own. Here: the window never comes up for `bg=1`
 * traffic, oversized links are rejected, and large socket commands work.
 */
import { test, expect } from './fixtures.js'
import net from 'node:net'

function send(socketPath: string, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(socketPath, () => client.end(data))
    client.on('error', reject)
    client.on('close', () => resolve())
  })
}

test.describe('background deeplinks via the control socket', () => {
  test('bg=1 traffic and oversized links never show the window', async ({
    socketPath,
    electronApp,
    appPage,
  }) => {
    const isVisible = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())
    const hide = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide())

    await hide()
    expect(await isVisible()).toBe(false)

    // Undeclared path (scheme-not-allowed), unknown extension, > 64 KB: all rejected quietly.
    await send(socketPath, 'open:nuxy://com.nuxy.settings/media?bg=1&d=x')
    await send(socketPath, 'open:nuxy://com.nuxy.nope/media?bg=1&d=x')
    await send(socketPath, `open:nuxy://com.nuxy.settings/x?bg=1&d=${'a'.repeat(64 * 1024)}`)
    await appPage.waitForTimeout(150)
    expect(await isVisible()).toBe(false)

    // A 60 KB command split over several chunks still arrives whole: a
    // foreground deeplink of that size opens the window.
    await send(socketPath, `open:nuxy://com.nuxy.settings?pad=${'a'.repeat(60 * 1024)}\n`)
    await expect.poll(isVisible, { timeout: 2000 }).toBe(true)
  })

  test('toggle and show still work after the framing change', async ({
    socketPath,
    electronApp,
    appPage: _appPage,
  }) => {
    const isVisible = () =>
      electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible())
    await send(socketPath, 'show')
    await expect.poll(isVisible, { timeout: 2000 }).toBe(true)
    await send(socketPath, 'toggle')
    await expect.poll(isVisible, { timeout: 2000 }).toBe(false)
    await send(socketPath, 'show\n')
    await expect.poll(isVisible, { timeout: 2000 }).toBe(true)
  })
})
