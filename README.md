# Record My Learning

[简体中文](README.zh-CN.md) | English · [使用手册](docs/guide.md)（中文） · [设计说明](docs/DESIGN.md)（中文）

Record My Learning is a free, open-source (MIT) Obsidian plugin that tracks what you change in your notes. It computes git-style character diffs locally, keeps pending changes in a private per-device folder, and writes confirmed records as compressed monthly JSON stores (`YYYY-MM.ncl.json.gz`) inside your vault. Records stay out of Obsidian's link graph, and you can read them in a dedicated **Review** view, optionally summarize them with an AI endpoint you configure, or export them as Markdown on both desktop and mobile.

## Features

- **Local, git-style diffs**: repeated edits collapse into one net change; reverting a note creates no record.
- **Compressed monthly stores**: one gzip-compressed JSON file per month (`<record root>/YYYY-MM.ncl.json.gz`). Source references are stored as fields, so records never create backlinks, outgoing links, or graph edges.
- **Record panel**: pending change counts, target path, automatic recording state, conflict banner, line-level diff preview, and a manual **Record all** action.
- **Review view**: week / month / year / all activity views plus a searchable timeline grouped by day; records can be deleted individually from the timeline after confirmation.
- **Record scope selector**: extension pills (included/excluded) and a folder tree (exclusions inherit down; no re-inclusion below an excluded parent). Compound extensions such as `.mtn.md` and `.excalidraw.md` are listed separately.
- **Markdown export**: export one month or all records as `## YYYY-MM-DD` headings and single-line records into the vault folder `Record My Learning Export`. Works on desktop and mobile through the Vault API. Square brackets in the exported Markdown are escaped, so exported files do not create Obsidian links, and the export folder is automatically excluded from recording.
- **Optional AI summaries and weekly review mottoes**: off by default. Uses an OpenAI-compatible Chat Completions endpoint that you configure; if AI is disabled, unconfigured, or fails, the plugin clearly labels local fallback text.
- **Configurable auto-recording**: off by default; choose 30 minutes, 1 hour, 2 hours, or a custom interval.
- **Reading-view enhancement** for exported or legacy Markdown records.

## Requirements and compatibility

- **Obsidian 1.11.5 or later** on **desktop and mobile** (`isDesktopOnly: false`). The plugin uses Obsidian's SecretStorage API (introduced in 1.11.4 and encrypted on disk since 1.11.5) for API keys.
- No Node.js, Electron, or child-process APIs are used; all file access goes through Obsidian's Vault / Adapter API, and HTTP uses Obsidian's `requestUrl`.

## Installation

### From Obsidian Community plugins

Once the plugin is listed in the community directory:

1. Open **Settings → Community plugins → Browse**.
2. Search for **Record My Learning**, select it, and install.
3. Enable the plugin and open its settings to confirm the record root and scope.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the GitHub release whose tag matches the `version` in `manifest.json` (for v2.0.0 the tag is `2.0.0`).
2. Copy them into `<your vault>/.obsidian/plugins/record-my-learning/`.
3. Reload Obsidian and enable **Record My Learning** under **Settings → Community plugins**.
4. Existing `YYYY-MM.md` record files in the record root are migrated to compressed stores on startup and archived to `<record root>/legacy/YYYY-MM.md.bak`.

## How it works

- Note edits are captured into `.obsidian/plugins/record-my-learning/local/` (pending diffs, target hashes, runtime state, rename retry queue, review motto cache). This folder is local to each device and is not synced.
- When you confirm a record (or auto-recording fires), the plugin writes the record to `<destinationRoot>/YYYY-MM.ncl.json.gz`. The store is plain gzip-compressed JSON: it is not encrypted, so treat it with the same care as the notes it summarizes.
- Settings are stored in the plugin's top-level `data.json` (12 fields: `destinationRoot`, `autoCommitHours`, `excludedFolders`, `includedExtensions`, `excludedExtensions`, `showWordCount`, `showRatioBar`, `showAiSummary`, `aiBaseUrl`, `aiModel`, `aiTimeoutSec`, `onboardingDismissed`).
- The plugin registers 7 commands: record all pending changes, record changes of the current note, resolve a sync conflict, discard local pending changes, export records to Markdown, open the record panel, and open the Review view.

## Disclosures and privacy

### Network access (optional, off by default)

Record My Learning makes **no network requests** unless you enable **AI summaries and review mottoes** and configure an endpoint. When AI is enabled and you record a change, generate a weekly review motto, or run the connection test, the plugin sends an HTTPS (or HTTP) request to the **OpenAI-compatible Chat Completions endpoint you supplied** (Base URL + model). The settings page offers OpenAI, DeepSeek, and a local Ollama address only as convenience presets; the plugin has no built-in service of its own and does not contact any other server.

Data sent to your configured endpoint:

- For AI summaries: note name, change statistics, and a truncated diff fragment of the changed note.
- For AI review mottoes: selected-range statistics, up to 4 note names, and up to 4 existing summary snippets. Note bodies are not sent for this request.
- Your API key, if configured, is sent in the `Authorization: Bearer` header to that endpoint.

If AI is disabled, unconfigured, or the request fails, the plugin falls back to clearly labelled local text and never blocks recording. There is no telemetry, analytics, crash reporting, advertising, or remote logging of any kind. The plugin does not install or update itself or its dependencies.

### API key storage

The API key is stored per device in Obsidian's SecretStorage (`app.secretStorage`) and is never written to `data.json`, the plugin's `local/` folder, or vault sync. Each device needs its own key. Verify the current storage state in the plugin's AI settings; the settings page describes SecretStorage.

### Files outside the vault

Record My Learning does **not** access files outside the Obsidian vault. It reads and writes only through Obsidian's Vault and Adapter APIs inside the vault, including the plugin's own `local/` folder and the `Record My Learning Export` folder. Markdown export writes inside the vault (`Record My Learning Export/YYYY-MM.md`), not to arbitrary disk paths.

### Data storage summary

| Data | Location | Synced by Obsidian Sync? |
| --- | --- | --- |
| Monthly records | `<destinationRoot>/YYYY-MM.ncl.json.gz` | Yes (as ordinary vault files) |
| Shared settings | plugin `data.json` | Only when community plugin sync is enabled |
| Pending diffs, target hashes, runtime state, rename queue, review motto cache | plugin `local/` | No |
| AI API key | Obsidian SecretStorage (per device) | No |

If you use another sync tool (Syncthing, OneDrive, iCloud, Git, etc.), ignore the plugin's `local/` folder and avoid syncing the same vault through conflicting tools. The plugin's author has not certified a particular Obsidian Sync setup; test with a copy of your vault before relying on it.

### Payments

The plugin is free and MIT-licensed. No payment is required for its core features. Optional AI features connect only to an endpoint you choose, which may be a paid third-party API (or a free/local endpoint); the plugin itself does not process or collect payments.

## Development

Requirements: Node.js 20.19+ (Node 22+ recommended) and npm.

```bash
npm ci
npm run lint      # official eslint-plugin-obsidianmd recommended config
npm test          # Vitest
npm run build     # typecheck + production bundle to main.js (CRLF, license banner)
npm run package   # build + release/record-my-learning-2.0.0.zip and SHA256SUMS.txt
```

The repository ships `.github/workflows/release.yml`. Pushing a tag that exactly matches `manifest.json`'s `version` (for v2.0.0: `2.0.0`, no `v` prefix) runs lint, tests, and the build, creates signed build-provenance attestations for `main.js`, `manifest.json`, and `styles.css`, and publishes a GitHub release with those three assets. `main.js` is a build output and is not committed.

Automated verification for this version:

- `tsc --noEmit`: 0 errors.
- Official `eslint-plugin-obsidianmd` recommended config: 0 errors, 1 advisory warning (declarative settings search on Obsidian 1.13+ is not adopted; the settings tab remains custom).
- Vitest: 20 test files, 349 tests passing.
- Real Obsidian 1.15.0 isolated-vault smoke test and remaining validation details are recorded in [CHANGELOG.md](CHANGELOG.md).

## Third-party licenses

Bundled runtime libraries: `diff` 8.0.4 (BSD-3-Clause) and `fflate` 0.8.2 (MIT). Their complete notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and embedded in the generated `main.js` banner.

## License

[MIT](LICENSE) © 2026 Meng Yi

Record My Learning is an independent community plugin and is not affiliated with or endorsed by Obsidian.
