---
title: Notifications API
---

# Notifications API

`core.notifications` shows desktop notifications through the system notification server (`notify-send`). Requires the `notifications` permission in `manifest.json`.

## Show and close

```ts
const { id } = await core.notifications.show({
  title: core.i18n.t('notification.title'),
  body: reminder.text,
  urgency: 'normal', // 'low' | 'normal' | 'critical'
  icon: 'alarm-symbolic', // file path or freedesktop icon name
  actions: [{ id: 'snooze', label: core.i18n.t('notification.snooze') }], // max 3
  tag: `reminder:${reminder.id}`, // same tag replaces the previous notification
  openTool: `reminder/${reminder.id}`, // body click → nuxy://<extId>/reminder/<id>
  sound: 'kalimba', // optional, see below
})

await core.notifications.close(id)
```

| Option     | Type                              | Notes                                                                                                                                              |
| ---------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`    | `string`                          | Required.                                                                                                                                          |
| `body`     | `string`                          | Second line.                                                                                                                                       |
| `urgency`  | `'low' \| 'normal' \| 'critical'` | Default `'normal'`.                                                                                                                                |
| `icon`     | `string`                          | Icon file path or freedesktop icon name.                                                                                                           |
| `actions`  | `{ id, label }[]`                 | Up to 3 buttons. `id` matches `[A-Za-z0-9_.:-]` and is not `default`. Pressing a button does **not** open the tool.                                |
| `tag`      | `string`                          | Replace key: a notification with the same tag from the same extension replaces the earlier one.                                                    |
| `openTool` | `boolean \| string`               | Body click. `true` (default) opens your tool, a string opens it with that deeplink path (`nuxy://<extId>/<path>`), `false` only reports the click. |
| `sound`    | `string`                          | Sound name played with the notification. See [Sounds](#sounds).                                                                                    |

## Clicks and buttons

```ts
const off = core.notifications.onAction((event) => {
  // event = { id, tag?, clicked?: true, action?: 'snooze' }
  if (event.action === 'snooze') snooze(event.tag)
})
// later: off()
```

## Sounds

`sound` is a name, never a path: lowercase letters, digits and `-` (`[a-z0-9-]`, at most 64 characters). The kernel resolves it in this order:

1. Your extension's own file `sounds/<name>.oga` (e.g. `sounds/kalimba.oga` next to `manifest.json`).
2. A GNOME Clocks alarm sound (`glass-bell`, `sparkling`, … from `/usr/share/sounds/gnome/default/alarms/`).
3. A freedesktop sound theme name such as `alarm-clock-elapsed`.

The sound plays at 20% volume and stays silent while GNOME **Do Not Disturb** is on. Make it opt-out for the user with a `select` field in your `settings.json` (the Reminders extension has a `sound` setting with a `none` option).

The same `sound` option exists on [`core.island.show`](/api/island), where it plays once, when the activity actually appears.

## Related

- [Island API](/api/island) — the panel-anchored alternative for short, glanceable moments
- [Manifest permissions](/extensions/manifest#permissions)
- [Deeplinks](/guide/deeplinks)
