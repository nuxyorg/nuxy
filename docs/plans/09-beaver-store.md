# Beaver — store release notes

Nuxy's Store reads `registry.json` from `atagulalan/nuxy-assets` (`DEFAULT_REGISTRY_URL` in
`extensions/store/backend.ts`). Publishing means uploading the packages there and adding/updating these
entries; that is an external push and is left to the owner.

## Packages

| Extension        | Version                                                              | Package                                                                    |
| ---------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Beaver           | 1.0.0                                                                | `extensions/beaver/dist/com.nuxy.beaver-1.0.0.nuxyext`                     |
| Video Downloader | 1.1.0 (adds public `getFormats`/`downloadMedia`, which Beaver needs) | `extensions/video-downloader/dist/com.nuxy.video-downloader-1.1.0.nuxyext` |

Rebuild with `node packages/nxt/bin/nxt.js package --force` in each extension folder (signed, tests excluded).

## Registry entries

```json
{
  "id": "com.nuxy.beaver",
  "name": "Beaver",
  "description": "Media found by the Beaver browser extension, downloaded with Video Downloader.",
  "version": "1.0.0",
  "type": "tool",
  "author": "Nuxy",
  "downloadUrl": "https://raw.githubusercontent.com/atagulalan/nuxy-assets/main/extensions/com.nuxy.beaver-1.0.0.nuxyext",
  "permissions": ["storage"],
  "icon": "video"
}
```

```json
{
  "id": "com.nuxy.video-downloader",
  "version": "1.1.0",
  "downloadUrl": "https://raw.githubusercontent.com/atagulalan/nuxy-assets/main/extensions/com.nuxy.video-downloader-1.1.0.nuxyext"
}
```

(Second entry: update the existing one's `version` and `downloadUrl`; adjust the path to the repo's layout.)

## Kernel requirement

Beaver needs a Nuxy build with background deeplinks (`deeplinks.background`, `core.deeplinks.onBackground`),
`core.fs.mkdtemp`/`rmdir`/file modes and the `nuxy-open` launcher (branch `feat/beaver`). On an older kernel
the manifest field is ignored and every packet would open the window, so release the kernel first.

## Browser extension

See `STORE.md` in the Beaver repository (Chrome Web Store / Firefox Add-ons listing, permission
justifications, privacy policy, zips).
