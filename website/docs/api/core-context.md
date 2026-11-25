---
title: CoreContext
---

# CoreContext

`CoreContext` is the backend API injected into every extension worker via `register(core)`. Extensions cannot import Node built-ins directly — all system access goes through this proxy.

## Clipboard

```ts
core.clipboard.readText() // → Promise<string>
core.clipboard.writeText(text) // → Promise<void>
core.clipboard.readImage() // → Promise<string | null>  (data URL)
core.clipboard.writeImage(dataURL) // → Promise<void>
core.clipboard.writeFiles(paths) // → Promise<void>
core.clipboard.readFiles() // → Promise<string[]> (file-manager copy; macOS/Windows: first file only)
```

Requires `clipboard` permission in `manifest.json`.

## File system

```ts
core.fs.fileExists(path)              // → Promise<boolean>
core.fs.readDir(path)                 // → Promise<DirEntry[]>
core.fs.readFile(path, encoding?)     // → Promise<string>
core.fs.readFileBinary(path)          // → Promise<Uint8Array>
core.fs.readMany(paths, { maxBytes }?) // → Promise<ReadManyEntry[]> (per-path error, max 4096 paths)
core.fs.writeFile(path, data)         // → Promise<void>
core.fs.mkdir(path, opts?)            // → Promise<void>
core.fs.rename(old, new)              // → Promise<void>
core.fs.rm(path)                      // → Promise<void>
core.fs.stat(path)                    // → Promise<FileStat>
core.fs.homedir()                     // → string
core.fs.tmpdir()                      // → string
```

Requires `fs` permission.

## Storage (sandboxed JSON)

```ts
core.storage.read<T>(file) // → Promise<T | null>
core.storage.write<T>(file, data) // → Promise<void>
```

Data is namespaced under `~/.nuxy/data/<extension-id>/`. Requires `storage` permission.

## Database

```ts
const db = await core.db.open('my-data')
await db.exec('CREATE TABLE ...')
const stmt = db.prepare('SELECT * FROM items WHERE id = ?')
stmt.run(id)
db.close()
```

Requires `db` permission.

## Shell

```ts
core.shell.open(pathOrUrl) // open file/folder or URL in OS default app/browser
core.shell.exec(cmd, args, opts?) // run an executable with args, returning stdout/code
core.shell.spawn(cmd, args) // spawn a long-running process, returning a handle
```

Requires `shell` permission.

## Notifications & island

```ts
await core.notifications.show({ title, body, actions, tag, openTool, sound })
await core.island.show({ title, body, priority, duration, actions, tag, openTool, sound })
await core.island.setStatus({ title, endsAt }) // dot-click overview row
```

Require the `notifications` and `island` permissions. See [Notifications](/api/notifications) and [Island](/api/island).

## Media

```ts
const track = await core.media.getNowPlaying() // → NowPlaying | null
```

Requires `media` permission. Linux uses MPRIS via D-Bus.

## Settings

```ts
await core.settings.read<T>(key)
await core.settings.write(key, value)
await core.settings.readExtension?.(extId, key)
await core.settings.writeExtension?.(extId, key, value)
await core.settings.readAllExtension?.(extId)
await core.settings.writeAllExtension?.(extId, values)
```

Extension settings are managed by the Settings tool. Use `core.settings`, not `core.storage`, for user-facing config.

## Config & logging

```ts
core.config.get()                     // → Promise<NuxyConfig>
core.logger.silly/info/warn/error(msg, meta?)
```

## Internationalisation

```ts
core.i18n.locale // resolved BCP 47 locale (e.g. "tr", "ja-JP")
core.i18n.dir // 'ltr' | 'rtl'
core.i18n.t(key) // → translated string
core.i18n.t(key, vars) // → interpolated ("Hello, {name}!")
core.i18n.t(key, vars, n) // → plural form
```

## Extensions

```ts
const res = await core.extensions.invoke(targetId, channel, payload?)
```

Used to invoke other extensions' IPC handlers directly from backend. Requires `caller` capability.

## Registry

```ts
core.registry.registerTool(config)
core.registry.registerProvider(config)
core.registry.registerOrchestrator(fn)
core.registry.registerTheme(def)
core.registry.registerIconPack(def)
core.registry.getCallableTools()
```

Allows manual/dynamic registration of extensions and features.

## Related

- [Registry API](/api/registry)
- [IPC API](/api/ipc)
- [Extension Access & Permissions](/extensions/extension-access)
