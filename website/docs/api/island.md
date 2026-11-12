---
title: Island API
---

# Island API

The island is a small kernel-owned surface that springs out of a dot on the GNOME top panel. Use it for short, glanceable moments: a reminder is due, a countdown ends. Requires the `island` permission in `manifest.json`.

The dot comes from the `nuxy-island@nuxyorg` GNOME Shell extension. Without it, nothing is shown and `show()` returns `available: false`, so always keep a fallback. See [Linux Desktop Integration → Dynamic island](/guide/linux-desktop-integration#dynamic-island-panel-dot) to install it.

## Show an activity

```ts
const { id, available } = await core.island.show({
  title: 'Tea',
  body: core.i18n.t('island.caption'),
  icon: 'alarm', // icon name from the active icon pack
  priority: 'high', // 'low' | 'normal' | 'high' | 'urgent'
  duration: 12_000, // ms on screen, clamped to 1500–60000 (default 6000)
  actions: [{ id: 'snooze', label: core.i18n.t('reminder.snooze') }], // max 2
  tag: `reminder:${reminder.id}`, // same tag replaces the previous activity
  openTool: `reminder/${reminder.id}`, // island click → nuxy://<extId>/reminder/<id>
  sound: 'kalimba', // optional, played once when the activity appears
})

if (!available) {
  // No panel dot connected — nothing was shown.
  await core.notifications.show({ title: 'Tea' })
}

await core.island.dismiss(id) // on screen or still queued
```

| Option     | Type                                      | Notes                                                                                                               |
| ---------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `title`    | `string`                                  | Required, at most 120 characters.                                                                                   |
| `body`     | `string`                                  | Second line, at most 300 characters.                                                                                |
| `icon`     | `string`                                  | Icon name from the active icon pack.                                                                                |
| `priority` | `'low' \| 'normal' \| 'high' \| 'urgent'` | Default `'normal'`. See [Queue](#queue).                                                                            |
| `duration` | `number`                                  | Milliseconds on screen. Default 6000, clamped to 1500–60000.                                                        |
| `actions`  | `{ id, label }[]`                         | Up to 2 buttons. Pressing one does **not** open the tool.                                                           |
| `tag`      | `string`                                  | Replace key: the same tag from the same extension replaces the earlier activity.                                    |
| `openTool` | `boolean \| string`                       | Island click. `true` (default) opens your tool, a string opens it with that deeplink path, `false` only reports it. |
| `sound`    | `string`                                  | Same names as [notification sounds](/api/notifications#sounds).                                                     |

## Clicks and buttons

```ts
const off = core.island.onAction((event) => {
  // event = { id, tag?, clicked?: true, action?: 'snooze' }
})
```

## Queue

- One activity is on screen at a time.
- A higher `priority` interrupts the current activity, which comes back later with its full duration. Equal priority lets the newest win; a lower priority waits.
- While the dot's monitor is fullscreen nothing is shown; queued activities appear when fullscreen ends.
- Clicking anywhere outside the island, or the panel dot, closes it.

## Status rows (the overview)

Clicking the panel dot while nothing is open shows the **overview**: one row per extension with a live countdown, or a clock when no extension has a status. Clicking a row opens that extension's tool. Keep your row current with `setStatus`, and clear it with `null`:

```ts
await core.island.setStatus({
  title: nextReminder.text,
  body: core.i18n.t('island.more', { count: others }),
  icon: 'alarm',
  endsAt: nextReminder.dueAt, // epoch ms → live countdown
  openTool: `reminder/${nextReminder.id}`,
})

await core.island.setStatus(null)
```

Each extension has one status. Wrap the call in `try/catch` if your extension must also load on older Nuxy versions without the island.

## Testing

`createMockCore()` from `@nuxyorg/extension-sdk/testing` includes an `island` mock whose `show` resolves to `{ id: 'island-1', available: false }`, so the notification fallback runs by default. Override it per test:

```ts
const { core } = createMockCore()
vi.mocked(core.island.show).mockResolvedValue({ id: 'i1', available: true })
```

## Related

- [Notifications API](/api/notifications)
- [Manifest permissions](/extensions/manifest#permissions)
- [Linux Desktop Integration](/guide/linux-desktop-integration#dynamic-island-panel-dot)
