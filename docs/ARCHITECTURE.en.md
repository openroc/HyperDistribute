# HyperDistribute Architecture

> Last updated: 2026-12-26
> Code location: `H:\code\hyperdistribute\hyperdistribute` (repository root `H:\code\hyperdistribute`)
> Basis: all **14 source files** (backend 4 / desktop 9 / shared 1)
> Status: **calibrated against the 2026-12-26 fixes** — Critical C1–C6, High H1–H9, Medium M1–M8 and Low are all addressed (see §12).

---

## 1. What it is

HyperDistribute is a **P2P distributed file synchronization system** built on **Hypercore / Hyperdrive / Hyperswarm**. It ships two front ends over one shared core:

- **TUI**: `backend`, based on blessed / blessed-contrib.
- **Desktop GUI**: `desktop`, based on Vue 3 + Pinia + Bootstrap.

The core model is the **channel**:

| Role | Meaning | Permissions |
|------|---------|-------------|
| `writer` | Owner. The channel ID is a Hyperdrive key; whoever holds it may write. | May write files; one-way sync from the local folder into the channel. |
| `reader` | Subscriber. Joins with the 64-hex channel ID, read-only. | Cannot write; one-way mirror from the channel into the local folder. |

Synchronization relies on Hyperdrive (versioned filesystem) and MirrorDrive (diff engine between a local folder and a drive).

---

## 2. Technology stack

| Layer | Technology |
|-------|------------|
| P2P storage | `hypercore` 11.x, `hyperdrive` 13.x, `corestore` 7.x, `hyperbee` (via hyperdrive) |
| Discovery | `hyperswarm` 4.x (DHT + relay, NAT traversal) |
| Folder mirroring | `mirror-drive` 1.x, `localdrive` 2.x |
| File watching | `chokidar` 4.x |
| Logging | `console.log` + TUI log panel (no third-party logging library) |
| Backend CLI | `commander` 14.x |
| TUI | `blessed` 0.1.x, `blessed-contrib` 4.x |
| Desktop | `electron` 35.7.5, `vue` 3.5, `pinia` 2.x, `vue-router` 4.x |
| Build | `vite` 5, `vite-plugin-electron`, `vite-plugin-electron-renderer`, `electron-builder` 24.13.3 |
| UI styling | `bootstrap` 5.3.6 + `bootstrap-icons` (**bundled locally**, no CDN) |

> Bootstrap is now imported locally in `desktop/src/renderer/main.ts`; the font files end up in `dist/assets/`. The UI works offline and behind firewalls.

---

## 3. Directory layout

```
H:\code\hyperdistribute
├── docs/                         ← this document
├── README.md                     ← English project overview
└── hyperdistribute/              ← application code (npm workspaces root)
    ├── package.json              ← workspaces: backend / desktop / shared
    ├── package-lock.json         ← lockfile (staged into desktop/ during packaging, §10)
    ├── backend/                  ← Node.js core + TUI
    │   ├── package.json
    │   ├── src/
    │   │   ├── main.cjs          ← CLI entry (commander) + TUI bootstrap
    │   │   └── lib/
    │   │       ├── channel.js     ← ChannelService — all business logic
    │   │       ├── config.js      ← ~/.hyperdistribute/config.json access (lock + atomic write)
    │   │       ├── command-args.js← TUI command parsing (pure, unit-testable)
    │   │       ├── manifest.js    ← reads the backend package manifest (candidate fallback)
    │   │       └── screen.js      ← blessed TUI
    │   └── test/                 ← node:test cases (pure functions)
    ├── desktop/                  ← Electron + Vue desktop app
    │   ├── index.html            ← renderer HTML (bootstrap imported locally)
    │   ├── vite.config.ts
    │   ├── scripts/
    │   │   ├── prepare-backend.js ← vendors backend/shared sources into the package
    │   │   └── generate-icons.js  ← writes build/icon.png|.ico|.icns
    │   ├── src/
    │   │   ├── electron/
    │   │   │   ├── main/
    │   │   │   │   ├── index.ts  ← main-process entry (imports './electron.js')
    │   │   │   │   └── electron.js← window creation + IPC handlers
    │   │   │   └── preload/
    │   │   │       └── index.js  ← contextBridge whitelist → window.electron
    │   │   └── renderer/
    │   │       ├── main.ts       ← Vue bootstrap (Pinia + Router + local bootstrap)
    │   │       ├── App.vue       ← frameless title bar
    │   │       ├── router/index.ts
    │   │       ├── lib/api.ts    ← IPC constants + global types + invoke wrappers
    │   │       ├── store/channel.ts ← Pinia store
    │   │       └── views/Channels.vue ← the single page
    │   ├── vendor/               ← generated at build time: backend/src + shared (≈43 KB)
    │   ├── build/                ← generated at build time: icon.png / icon.ico / icon.icns
    │   └── test/                 ← node:test cases (trust / IPC validation / file tree)
    └── shared/
        └── index.js              ← IPC channel names, roles/states, default paths
```

> ⚠️ `shared/` has **no `package.json`**, so npm silently skips it as a workspace (no error). The code imports it by relative path (`require('../../../shared/index.js')`), and the `vendor/` layout deliberately keeps the same directory depth so that path still resolves inside the packaged app.

---

## 4. Modules

### 4.1 `shared/` — shared constants

`shared/channels.json` is the **single source of truth** for the IPC channel
names: `IPC_CHANNELS` (channel CRUD, `peer:connected`, `app:quit`,
`app:version`, `dialog:selectFolder`, `file:delete`), `WINDOW_CHANNELS`
(`close-window`/`minimize-window`/`maximize-window`) and `LOG_CHANNEL`
(`renderer:log`).

`shared/index.js` holds `CHANNEL_ROLE` (`writer`/`reader`), `CHANNEL_STATUS`
(`stopped`/`starting`/`running`/`stopping`), `DEFAULT_CONFIG_PATH`,
`DEFAULT_DATA_PATH`, and re-exports the three channel groups above.

> The channel names are now defined **in one place only**. The preload bridge,
> the renderer's `api.ts`, `shared/index.js` and the backend peer event all
> import `shared/channels.json`, so a channel name can no longer drift apart.
>
> Older versions kept a second copy of the list and included the dead channels
> `config:get` / `config:set` / `peer:list` / `peer:disconnected` — they
> never had a main-process handler and were removed when the whitelist was
> consolidated. `peer:connected` is kept (the backend pushes it), although the
> renderer does not consume it yet.

### 4.2 `backend/src/lib/config.js` — configuration

| Item | Value |
|------|-------|
| Config file | `~/.hyperdistribute/config.json` |
| Default data root | `~/.hyperdistribute/data` (overridable via `data_path`, `~` expanded) |

```jsonc
{
  "default_channel_id": "<64-hex-id>",
  "data_path": "~/.hyperdistribute/data",
  "channels": {
    "<channelId>": {
      "name": "my-channel",
      "key": "<channelId>",
      "role": "writer" | "reader",
      "storage": "<dataPath>/storage_<timestamp>",
      "localDataFolder": "<local folder>",
      "description": "<note>",
      "wasRunning": true
    }
  }
}
```

**Robustness (H1/H2)**

- `loadConfig()` on a parse error **renames** the broken file to
  `config.json.broken-<timestamp>` for forensics and returns defaults; the user's
  configuration is never silently overwritten.
- A structurally invalid but parseable config is merged with the defaults
  (`channels` reset when invalid, `data_path` / `default_channel_id` type-checked).
- `saveConfig()` writes `config.json.tmp-<pid>` and then renames it into place —
  an atomic replace. A failed write never leaves a corrupted config.

### 4.3 `backend/src/lib/channel.js` — the core (`ChannelService`)

Extends `EventEmitter`; the single business entry point shared by the TUI and Electron.

**State**: `this.instances: Map<channelId, instance>`, each holding

```
status, id, name, role, key, storage, localDataFolder,
drive(Hyperdrive), swarm(Hyperswarm), discovery, corestore, mirror,
driveWatcher, local(LocalDrive), startTime, writerChain / readerChain
```

**Timers and caches**

| Mechanism | Parameter | Notes |
|-----------|-----------|-------|
| Status poll | `STATUS_INTERVAL = 5000ms` | Builds the status snapshot for all channels |
| Dirty-flag debounce | JSON string compare | No `status` event when nothing changed |
| Folder-size cache | `SIZE_CACHE_TTL = 15000ms` | Size is measured **asynchronously** (M5) and refreshed in the background, so polling never blocks the event loop |

**Public API**

| Method | Description |
|--------|-------------|
| `initialize()` | Rebuilds instances from the config, auto-starts channels with `wasRunning=true` |
| `close()` | Marks running channels `wasRunning=true` → saves the config → closes watchers → stops every channel safely |
| `createChannel(name, localDataFolder?)` | §5.1 |
| `startChannel(id)` | Dispatches to the writer or reader path, §5.2 |
| `stopChannel(id)` | Stops the channel and clears `wasRunning` |
| `joinChannel(id, localDataFolder?)` | Joins as reader; **unknown IDs are registered automatically**, §5.4 |
| `leaveChannel(id)` | Reader only; emits `leave:confirm` and lets the front end decide the cleanup (the desktop app takes this path) |
| `leaveChannelNow(id, deleteLocalData?)` | Reader only; **leaves immediately**: stops the channel → drops the local subscription → with `deleteLocalData=true` deletes the contents of the local folder and the storage folder of this device. The TUI `leave` command calls it after two confirmations, exactly like the desktop app (`leaveChannelNow(id, !!deleteLocalData)`) |
| `deleteChannel(id)` | Stops → deletes the storage folder → removes the config entry → drops the manifest → fixes `default_channel_id` |
| `clearChannelData(id, type)` | `storage` deletes the storage; `local` **really deletes the contents of the local folder** (the folder itself is kept); `all` does both |
| `setDataPath(path)` | Writes `cfg.data_path`, refreshes `this.dataPath` and persists it (M4) |
| `listChannels()` / `getChannelInfo(id)` | Queries; `getChannelInfo` also returns the local file listing and counts, the drive listing and the `running` flag |
| `getStatusSnapshot()` | The status snapshot used by the TUI and by Electron (the channels with their state) |
| `getRuntimeInfo()` | Build and runtime information (version, license, author, Node/platform) for the TUI `about` command |
| `restoreFromDrive(id)` | Restores the missing local files from the channel drive, returns `{restored, missing, files}` |
| `deleteLocalFile(id, path)` | Deletes a single file of the local folder; the path has to stay inside the local folder of the channel |
| `getLocalPath(id)` / `getStoragePath(id)` | The path of the local folder / of the storage, used to open them and to work with the files |
| `addFile(id, fileName, content)` | Writer-only; accepts text/binary payloads only (M8) |

**Events**: `status` (periodic snapshot), `peer:connected`, `leave:confirm` (emitted by `leaveChannel()` to ask the front end for a cleanup strategy; **the TUI does not subscribe to it any more**, it calls `leaveChannelNow` directly).

### 4.4 `backend/src/lib/screen.js` — TUI

The panels are placed by the **real size of the terminal** (no 128×128 virtual
grid any more; `_layout()` recomputes them on startup and on every `resize`):

- Top, three rows: a `blessed.box` statistics bar (Overview) with the number of the
  channels, the running ones and the writers/readers — counted from the same status
  snapshot the desktop application uses.
- Middle: the `contrib.table` channel table, grouped by role (writers first, readers
  second, an unknown role is listed as "Other" instead of being lost); the widths of
  the columns follow the width of the terminal, the description gives way first.
  > Columns: Name / Role / Status / Size / Ver / Peers / Uptime / Description. The old
  > **DHT column was removed** — it always showed 0 because the status snapshot never
  > contained `dhtPort`.
- Bottom: the `contrib.log` log panel; in a terminal that is too short the log is
  hidden — the channels come first.
- **The log panel scrolls with the mouse wheel**: `contrib.log` is a list with
  `interactive: false`, so the wheel handling that blessed ships (it drives
  `select()`, which returns early when the list is not interactive) does nothing at
  all. `screen.js` therefore listens to `'element wheeldown'` / `'element wheelup'`
  itself (blessed bubbles the mouse events up as `element <action>`) and moves
  `LOG_SCROLL_STEP = 3` lines per notch by calling `panel.scrollTo(base)`, which
  sets `childBase` exactly; the result is clamped to `[0, max]`. The panel shows a
  the visible range in its border title (e.g. `Logs 10-18/21`) instead of a scrollbar: blessed only draws a scrollbar for scrollable widgets that own content lines (`_clines`), and `contrib.log` is a list whose entries are child elements, so a scrollbar would never be painted.
  **Sticky bottom**: once the user has scrolled up (`_logFollow = false`) new log
  lines no longer pull the view back to the bottom; scrolling back to the bottom
  resumes the follow. A wheel over the log panel does not affect the channel table
  nor the command input (the table has its own wheel, see below).
- **The channel table scrolls with the mouse wheel**: channels that did not fit into
  the panel were cut off without a word before. The inner list of `contrib.table` is
  a list with `interactive: false` as well, so the wheel handling that blessed ships
  does nothing on it. `screen.js` therefore listens to `'wheeldown'` / `'wheelup'`
  on the **screen** and uses the `lpos` of the panel to find out which panel the
  mouse is over (the table does not listen to the mouse itself: that would take the
  focus away from the command line and no further command could be typed).
  While the mouse is over the table, `_scrollTable()` moves `TABLE_SCROLL_STEP = 3`
  rows per notch. Only the rows that fit into the panel are written into the table
  (visible rows = height of the panel - 4: two border rows, the header and one
  more), and the place of the view is kept in `_tableOffset`.
  The border title shows the range of the visible **channels** (e.g.
  `Channels 10-30/30`) - it counts the channels and not the lines of the table: a
  group head (`Writers (3)`) is not a channel, so `buildChannelRowsWithKinds()`
  returns the kind of every row next to the rows themselves.
  A new status does not throw the view back to the top: the view keeps its place,
  and only a user who already scrolled to the bottom of a list that does not fit
  sees the new channels. After a resize the number of visible rows changes and the
  place of the view is clamped into the valid range.
- The `blessed.textbox` command input at the very bottom (enter runs the command).
  `_createScreen()` calls `inputPanel.focus()` explicitly after the `append()` —
  without it the input never gets the focus and not a single command can be typed.
- Leaving the TUI: the `exit` (or `quit`) command, or `Ctrl-C`. `Ctrl-C` is
  registered on the **program** (`screen.program.key('C-c')`) — a screen level
  `screen.key()` gets no keys while `grabKeys` is true (that is while the command
  input reads the keys), so `Ctrl-C` was completely dead while typing. `exit`
  does **not** enter the command queue: it leaves at once and is not blocked by a
  queued command or by an open confirmation box.
- The confirmation box is a self built `askYesNo(message, defaultAnswer)`
  (`blessed.box` + a screen level keypress); `blessed.question` is not used any
  more — its callback gets a boolean and `enter` answers `true`, which is a
  dangerous default for something that deletes the local copy. `y` = yes,
  `n` / `Esc` = no, `Enter` = the default (**every destructive operation defaults
  to no**). While the box is open the input stops reading the keys
  (`screen.grabKeys = false` + the focus listeners are removed temporarily);
  afterwards the box is destroyed, taken out of `screen.history` and the input
  reads the keys again.
- Very small terminals: the statistics bar is hidden below 10 rows, the table keeps
  at least 5 rows (`MIN_TABLE_HEIGHT`) or is hidden completely so that the log
  takes over, and the log keeps at least 3 rows (`MIN_LOG_HEIGHT`).

A channel that is not running shows `—` for its version and its peers; a running
channel without peers shows `0` — the same wording as the desktop application.

**Visibility of the discovery**: the `Peers` column keeps its meaning (the peers that
are **connected** right now). Three more values travel with the status snapshot:

| Field | Meaning |
|-------|---------|
| `peersDiscovered` | The peers the DHT announced so far (a **high water mark** — it does not shrink when a peer is garbage collected): the answer to "did the DHT find anybody at all?" |
| `discovery` | The state of the DHT lookup: `idle` / `searching` / `ready` / `failed` / `timeout` |
| `discoveryError` | The reason of the last failure (`null` when there was none) |
| `discoveryRefreshes` | How often the lookup was forced because the channel had no peers |

The TUI report of a channel (`info`) adds `discovered:` and `discovery:` after the
`peers:` line (and `discovery error:` when there was a failure) — **the table itself is
not touched at all**. The desktop application shows a hint on the channel card (only
when the channel runs without peers) and adds the metrics `Discovered` and `Discovery`
to the info dialog.

Every formatting helper is a pure function and is exported on its own
(`formatSize` / `formatUptime` / `buildChannelRows` / `formatChannelInfo` /
`formatRuntimeInfo` / `fitTableLayout`), so they can be checked without a terminal.

### 4.5 `desktop/src/electron/main/electron.js` — Electron main process

- **Startup**: `ensureHomeSkeleton()` creates `$HOME\AppData\Roaming` and
  `$HOME\AppData\Local` at module load (see §9).
- **Window**: 1200×800, `frame:false`, `contextIsolation:true`,
  `nodeIntegration:false`. Dev loads `http://localhost:5173`; production loads
  `join(__dirname, '../dist/index.html')` (C3).
- **Backend bridge**: `resolveChannelServicePath()` probes several candidates and
  `require()`s the service in-process:
  - dev: `<repo>/desktop/../backend/src/lib/channel.js`
  - production: `app.asar/vendor/backend/...` → `resources/vendor/...` → `<app>/../backend/...` (C1/H9).
- **Events**: `status` → `channel:status`, `peer:connected` → `peer:connected`.
- **IPC handlers** (invoke): `channel:list/create/join/leave/delete/start/stop/info/clear/addFile/getLocalPath/setDescription`,
  `dialog:selectFolder`, `file:rename`, `file:delete`, `app:quit`.
- **One-way IPC**: `renderer:log`, `minimize-window`, `maximize-window`, `close-window`.
- **Idempotent registration**: `handle()` / `listen()` remove an existing handler
  or listener first, so `setupIpcHandlers()` can run again (needed on macOS revive).
- **Validation**: `validateChannelPayload` (required fields, string length ≤ 10000)
  plus `isValidFileContent()` for `channel:addFile` (type + ≤ 10 MB).
- **macOS lifecycle**: `window-all-closed` does **not** destroy the service on
  darwin (channels keep running); `activate` re-creates the service if it is
  missing (M1).

### 4.6 `desktop/src/electron/preload/index.js` — preload bridge

Exposes `window.electron.ipcRenderer.send / on / removeListener / invoke` for
whitelisted channels only, plus `log.*` and `window.*` helpers. `on()` records
the wrapper in a `listenerRegistry` so `removeListener()` removes exactly the
listener that was registered (no more `TypeError` on unmount).

### 4.7 `desktop/src/renderer` — renderer

`main.ts` (Vue + Pinia + Router + local bootstrap), `App.vue` (frameless bar, fixed frame),
`router/index.ts`, `lib/api.ts` (IPC constants and typed wrappers),
`store/channel.ts` (Pinia store), `views/Channels.vue` (the channel overview),
`views/About.vue` (the About page).

The home page groups the channels by role - the writer group first, the reader group second -
and every card carries a description that can be edited at any time.

The window is a fixed frame: `#app` is a `height: 100vh` flex column, the navbar is a
fixed row (`flex: 0 0 auto`) and the routed view scrolls inside its own box
(`overflow-y: auto`); `index.html` keeps the document itself from scrolling
(`html, body { height: 100%; overflow: hidden }`). The navbar therefore stays in
place no matter how long the page becomes, and the vertical rhythm of the home
page is tight enough that one writer plus one reader still fits into the default
window without a scrollbar.

The native scrollbar of the content area is hidden
(`.app-main { scrollbar-width: none }` and `::-webkit-scrollbar { width: 0 }`).
Once the page is too long to fit, a thin scrollbar without a border appears on
the right edge instead: `.app-scrollbar` is 4px wide, round and translucent.
`App.vue` listens to the `scroll` event of the content area and keeps the
length and the position of the indicator in sync - it shows up while the page
is scrolled and fades away 0.8 seconds after the scrolling stopped. It only
lights up when the page really moved; a scroll event without a change of the
position (the content grows in the background) leaves it invisible. A
`ResizeObserver` and a `MutationObserver` keep the length of the indicator
in sync when the content grows.

The navbar carries a second entry next to `Channels`: `About`. It opens the hash
route `/about` (`views/About.vue`); the entry of the page that is open is
highlighted.

The version on that page is **not** a number that is written into the bundle:
the main process exposes the new `app:version` channel (the whitelist is still
the single `shared/channels.json`), which returns `app.getVersion()` together
with the description, the license and the author of the manifest, and the
renderer reads it through `api.app.version()`. The page therefore always shows
the version of the build that is actually running. The same call reports the
runtime (Electron / Chromium / Node.js / platform / architecture); the manifest
is read from `app.getAppPath()`, which is inside the asar in a packaged build
and read transparently by the file system of Electron. Current version: **1.0.2**.

The scrollable areas inside the dialogs (the file trees) use a 6px thin
scrollbar of the same look, built with `::-webkit-scrollbar`. The global
`scrollbar-width` is deliberately not used: a value other than auto switches
off the `::-webkit-scrollbar` rules and Chrome would use its own thin
scrollbar, which is 11px wide.

---

## 5. Core flows

### 5.1 `createChannel(name, localDataFolder?, description?)`

```
name required
  └─ in-memory duplicate check (reject)
  └─ stale config entry with the same name: the entry is dropped, but the old
     storage folder is **renamed aside** (storage_xxx.replaced-<ts>) instead of
     being deleted — creating a same-name channel must never destroy data
  └─ localDataFolder: unset → <dataPath>/<name>; relative → resolved inside
     dataPath (../ rejected); absolute → taken as given
  └─ <dataPath>/storage_<timestamp> created
  └─ Corestore → Hyperdrive → await drive.ready()
  └─ channelId = drive.key.toString('hex')
  └─ corestore closed (only the key is needed here)
  └─ config written (role = writer, first channel becomes default)
```

Creating a channel does **not** touch the network; that happens in `startChannel`.

> `initialize()` pre-creates a placeholder instance for every channel in the
> config, so the same-name branch is unreachable in normal flows — it is kept as
> defence in depth.

### 5.2 `startChannel(id)`

```
instance must exist and not be running
  └─ transitional state → stop safely and wait 500 ms for the file lock
  └─ dispatch by role: writer → _runWriter(id), reader → _runReader(id, folder)
  └─ on failure: release resources only — **never delete storage or config** (C5)
```

**Lock semantics (C5)** — the storage mutex is an fd lock on `<storage>/CORESTORE`
(hypercore-storage → device-file → fd-lock). The old code deleted
`<storage>/db/LOCK` (not the contended object at all) and then `rmSync`-ed the
whole storage on an error, treating "another process is using it" as "the data is
corrupt". Now:

- no lock file is ever deleted;
- the error is matched strictly: `err.code === 'LOCKED' | 'ELOCKED'` or a message
  containing exactly `File descriptor could not be locked`;
- a lock conflict stops the start, reports the error and **keeps storage and config**.

**Writer path `_runWriter(id)`**

```
Corestore → Hyperdrive(key) → ready
Hyperswarm; on 'connection' → drive.replicate(conn) + emit 'peer:connected'
swarm.join(discoveryKey, { server: true, client: true })
await discovery.flushed() → drive.findingPeers() → await swarm.flush()
status = running, wasRunning = true
LocalDrive(localDataFolder) + chokidar.watch(ignoreInitial)
  → 300 ms debounce → _syncWriter(id); one full pass at startup
```

**Start timeout (30 s) and the watchdog for channels without peers**:

- **Start timeout**: `discovery.flushed()` and `swarm.flush()` share one deadline
  (`START_TIMEOUT = 30000`). A DHT that does not answer no longer blocks the start
  forever — after the timeout the channel **is set to `running` anyway**, the lookup
  state becomes `timeout` and the reason is written to `discoveryError`. A late
  answer still updates the state, but it checks the `runToken` first: a run that was
  stopped, or that was replaced by a newer one, cannot overwrite the newer state.
- **Watchdog**: the DHT of hyperswarm refreshes roughly every 10 minutes, and a peer
  that failed to connect three times is **not retried any more** (`retry-timer`
  returns `null` when `attempts > 3`, and the peer is garbage collected out of
  `swarm.peers` afterwards). A channel that joined and stays at 0 peers therefore
  never recovers on its own. Every 60 seconds `ChannelService` walks the channels
  that are **running without a connection** and calls `session.refresh()` to force a
  new DHT query: a peer that is found again enters the connect queue as a new
  `PeerInfo` (the attempt counter starts at zero), which lifts the "no retry any
  more" limit. The wait grows from 60 s to 10 min, so a channel whose partner is
  really offline does not hammer the DHT.

### 5.3 Synchronization engine

| Role | Mirror direction | prune | Trigger |
|------|------------------|-------|---------|
| writer | `MirrorDrive(local, drive)` | **true** | chokidar (300 ms debounce) + one full pass at startup |
| reader | `MirrorDrive(drive, local)` | false | `drive.watch('/')` version changes |

Three invariants:

1. **A fresh MirrorDrive per sync** (C4) — `mirror-drive@1.14.2` returns the same
   generator from `[Symbol.asyncIterator]`, which is exhausted after the first
   pass; reusing the instance means "syncs nothing".
2. **Per-channel serialization** (H3) — `inst.writerChain` / `inst.readerChain`
   chain the runs so two mirrors never write the same drive concurrently.
3. **No pruning when the local folder is gone** (H3) — the writer checks
   `fs.existsSync(localDataFolder)` first, so an unmounted or deleted folder can
   never empty the channel.

**How deletions reach readers (H6)**: the writer prunes, so the drive drops the
file; readers do **not** prune (that could delete unrelated files the user put in
the folder) but keep a manifest of what was mirrored:

```
manifest: <dataPath>/manifests/<channelId>.json
after each reader sync: _propagateRemoteDeletions(id)
    list the drive → diff against the manifest → delete only files that were
    mirrored before and are gone from the drive → update the manifest
```

### 5.4 `joinChannel(id, localDataFolder?, description?)` (reader)

```
id must match /^[0-9a-f]{64}$/i, otherwise it is rejected
  └─ known id → continue with its configuration
  └─ unknown id → **register a reader channel keyed by the drive key**
     (name = reader_<id8>), create a storage folder, write the config
  └─ localDataFolder: unset → <dataPath>/reader_<id8>; relative paths are
     boundary-checked
  └─ Corestore → Hyperdrive(key) → ready
  └─ Hyperswarm → swarm.join(discoveryKey, { server: false, client: true })
  └─ LocalDrive(folder)
  └─ drive.watch('/') → _syncReader(id) on every version change
  └─ on failure every resource is released (C6); no half-open instance is left
```

### 5.5 Stopping

`_stopChannelSafely(id)` releases everything in dependency order, each step in its
own try/catch: chokidar watcher → discovery → swarm → mirror (only when a
`close()` method actually exists) → drive watcher → local → drive → corestore →
clear references, `status = stopped`, drop the size cache.

`stopChannel()` writes `wasRunning = false`; `close()` (application exit) marks
still-running channels `wasRunning = true` before stopping them, which is what
makes the next launch restore them.

### 5.6 Deleting a channel

Stop → delete `<dataPath>/storage_<timestamp>` → remove the instance and the
config entry → delete the channel's manifest → fix `default_channel_id` → save.

The local folder (`localDataFolder`) is **not** deleted unless the user asks.

### 5.7 State machine

```
        createChannel                startChannel / joinChannel
idle ────────────────────► stopped ────────────────────────────► starting
                            ▲                                        │
                            │                              success ──┴──────► running
                            │                                        │
                            └──────────── stopChannel / error ────────┘
```

Any error during `starting` falls back to `stopped`. A lock conflict also falls
back to `stopped` **without** deleting the channel's storage or configuration.

### 5.8 IPC chain (desktop)

```
renderer (Vue) → store/channel.ts → api.ts → window.electron.ipcRenderer.invoke
  → preload (whitelist from shared/channels.json) → ipcMain.handle → validation → channelService.<method>
  → main process pushes 'channel:status' → preload → store.listenStatus() → table
```

CRUD and status handlers return the fresh snapshot, so the UI never has to poll.
Exceptions: `channel:clear` (no return value), `channel:addFile`, `file:rename`
and `file:delete` (booleans).


### 5.9 Channel descriptions and the role groups (home page)

- **Description**: metadata of a channel, at most 500 characters, for writers and readers alike. It is a note of the local view and is **not written into the Hyperdrive** (the drive only carries the shared content) - it lives in `channels[id].description` of `~/.hyperdistribute/config.json`.
  - `channel:create` and `channel:join` accept it as an optional argument.
  - Changing it uses the dedicated IPC channel `channel:setDescription`; an empty string clears it.
  - The validation has two layers: `validateChannelDescription()` in the main process (type / length) and `normalizeChannelDescription()` in the backend (trim / type / length).
  - **A failed write is rolled back**: the in-memory value and the configuration value go back to the old note and the main process throws the error to the renderer (toast) - the UI never claims a note was saved that a restart would lose.
- **Groups**: the home page splits the channels by role - the writer group first, the reader group second. The groups come from the `channelGroups` computed property of the renderer; the backend data is not touched.
- **Both list payloads must be equal**: the status snapshot (the answer of `channel:list`) and the status broadcast that arrives every five seconds (`channel:status`) are built by the same `_statusEntry()` of the backend. An earlier version left the description out of the broadcast, so the note vanished from the UI a few seconds later - the two payloads must not be written twice.

---

## 6. Data layout

```
~/.hyperdistribute/
├── config.json
└── data/
    ├── storage_<timestamp>/     # per-channel Corestore/Hyperdrive database
    │   └── db/                  # internal database layout (illustrative)
    ├── manifests/
    │   └── <channelId>.json     # reader-side "mirrored files" manifest (H6)
    ├── <channelName>/           # writer's default local folder
    └── reader_<id8>/            # reader's default local folder
```

---

## 7. Security measures

| Location | Measure |
|----------|---------|
| `channel.js: createChannel/joinChannel` | Relative paths must resolve inside `dataPath` (`isPathInside`, separator-aware) |
| `channel.js: addFile` | File name is stripped of leading slashes and `..`; the sanitized name must equal the original, and the final path is re-checked against the target folder |
| `channel.js: addFile` (M8) | Payload must be text / Buffer / ArrayBuffer / TypedArray; anything else is rejected instead of being written as the literal `"{}"` |
| `electron.js: validateChannelPayload` | Required fields + string length ≤ 10000 |
| `electron.js: isValidFileContent` | `channel:addFile` payload type and size (≤ 10 MB) |
| `electron.js: file:rename / file:delete` | `resolve()` then `isPathInside()` — separator-aware, so a sibling folder with a common prefix cannot be reached |
| `electron.js: file:rename` (M7) | A bare file name keeps the file in its current subfolder instead of moving it to the channel root |
| `preload/index.js` | IPC channel whitelist (sourced from `shared/channels.json`) |
| `electron.js` | `contextIsolation: true`, `nodeIntegration: false` |

The dead helper `sanitizePath()` was removed — it had no callers; `isPathInside()`
does the real boundary checking.

---

## 8. Known limitations

1. `peer:connected` is not consumed by the renderer, so peer arrivals have no UI feedback.
2. Configuration is not exposed over IPC: `config:get` / `config:set` never
   had a main-process handler and were removed with the whitelist consolidation,
   so the renderer cannot read or write `config.json`.
3. The GUI's Join dialog requires a local folder while the backend would generate a default `reader_*` folder.
4. The macOS build is produced by CI and attached to the release, but it was never installed and started on a real Mac.
5. The NSIS installer is configured but unverified — only the unpacked Windows directory was tested.
6. The installer is unsigned (Windows reports an "unknown publisher").
7. The **macOS-specific path is not verified on hardware**: the darwin "keep the service alive on close / rebuild handlers on revive" behaviour (M1) was changed and reviewed at the code level only.
8. The application ships **without an automatic update mechanism**: there is no update check and no download of a new version — a release has to be installed by hand from the GitHub Releases page.
9. The core business logic is still not covered by automated tests: `channel.js` / `screen.js` need `hyperdrive`, `blessed`, `mirror-drive` and a real network, so the test suite only covers the pure functions (§12.1).

**Fixed in this round (no longer a limitation)**

- A channel with an existing name is now refused by default — `--replace` or a confirmation in the GUI is required; the old storage is renamed and kept, not deleted.
- A locked storage is not deleted any more: the error is reported and the configuration and the data are kept.
- The local folder is checked against overlaps: it must not be the data directory, the storage of a channel or the local folder of another channel.
- The deletion propagation of a reader no longer removes a whole local directory that was an explicit directory entry of the drive.
- The two unused dependencies `log4js` and `electron-updater` are gone from the dependency tree.
- The TUI command input really gets the focus now — before, not a single command
  could be typed.
- `Ctrl-C` leaves the TUI even while the command line reads the keys (it is
  registered on the program).
- `leave` calls `leaveChannelNow` for real; leaving and deleting ask the user
  first and the default is no.
- `start`, `stop` and `delete` are implemented commands and not only a line in the
  help text.
- The panels no longer overlap and never get a negative height in a very small
  terminal.
- The TUI log panel scrolls with the mouse wheel (before, the wheel did nothing).
- The TUI channel table scrolls with the mouse wheel - channels that do not fit into the panel are no longer cut off.
- Every command of the TUI with an id matches the beginning of the channel id (before, the whole 64 characters had to be typed and one wrong character hid the channel; `join` is the exception).

---

## 9. Environment constraint: `HOME` must look like a home directory

Chromium resolves Electron's roaming app-data directory from the user's home
directory (`app.getPath('appData')` → `$HOME\AppData\Roaming` on Windows). If
`HOME`/`USERPROFILE` points at an **empty** directory, Chromium hits a CHECK
failure (`0x80000003`) while initialising its profile and the process dies
*before* `app.whenReady()` — the app looks like it never started.

Measured with a minimal Electron application (independent of this project):

| Scenario | Result |
|----------|--------|
| real home | starts normally |
| HOME → empty directory | crashes immediately (`0x80000003`) |
| HOME → empty directory, `AppData\Roaming` pre-created | **starts normally** |
| HOME → empty directory, only `AppData\Local` created | still crashes |

**What this project does**: `desktop/src/electron/main/electron.js` calls
`ensureHomeSkeleton()` at module load, creating `AppData\Roaming` and
`AppData\Local` for both `HOME` and `USERPROFILE` (**absolute paths only** — a
POSIX-style `HOME` is skipped so it cannot be resolved against the current
drive). The function runs before Chromium initialises its profile, so the app
starts in any environment (verified 5/5 with the packaged build, including the
HOME-only and USERPROFILE-only permutations).

The backend CLI has no such requirement — `os.homedir()` is only used to locate
`~/.hyperdistribute`.

---

## 10. Building and running

### 10.1 Backend (TUI)

```bash
cd hyperdistribute/backend
npm start                      # TUI (same as node src/main.cjs --screen)
node src/main.cjs --create-channel <name>
node src/main.cjs --start-channel <channelId>    # stays in the foreground
node src/main.cjs --join-channel <channelId>      # stays in the foreground
node src/main.cjs --leave-channel <channelId>
node src/main.cjs --delete-channel <channelId>
node src/main.cjs --set-data-path <path>
node src/main.cjs --daemon                 # no screen: keeps the saved state running
```

TUI commands (aligned with the desktop application):

| Command | What it does |
| --- | --- |
| `create <name> [folder] [--desc <text>]` | Creates a channel (writer). Exactly **one** word after the name is the local folder, **several** words are the description; `--folder <path>` and `--desc <text>` win over the positional arguments (a description with spaces needs quotes: `--desc 'text'`) |
| `join <id> [folder] [--desc <text>]` | Joins a channel as reader, the folder / description rules are the ones of `create` |
| `start <id>` / `stop <id>` | Starts / stops a channel; an unknown id is reported |
| `delete <id>` | Deletes a channel, **a confirmation is required** (the default is no) |
| `leave <id>` | Leaves a channel, **two confirmations**: (1) leave at all, (2) delete the local copy on this device (the default is no). Afterwards `leaveChannelNow(id, deleteLocalData)` is called, exactly like the desktop app |
| `list` | Lists the channels (with the whole id) |
| `info <id> [--filter <text>]` | The report of a channel: local folder and drive listing, filterable by name |
| `set-desc <id> [text]` | Sets the description of a channel. **The id may be shortened** (see below) |
| `restore <id>` | Restores the missing local files from the drive |
| `add-file <id> <path>` / `delete-file <id> <path>` | Adds / deletes a local file |
| `open-local <id>` / `open-storage <id>` | Opens a folder in the file manager |
| `set-data-path <path>` | Sets the data directory |
| `about` | Version and runtime information (like the About page of the desktop app) |
| `help` | The list of the commands |
| `exit` / `quit` | Leaves the TUI (the same as `Ctrl-C`) |

Quick match of the id: every **command with an id** (`set-desc` / `info` / `start` /
`stop` / `delete` / `leave` / `restore` / `add-file` / `delete-file` / `open-local` /
`open-storage`) does not need the whole 64 characters — if the beginning of the id
belongs to **exactly one** channel, that channel is used (always with its whole id). If
it belongs to no channel (0) or to more than one channel (>1), **nothing is changed**:
the candidates are listed (the first 12 characters of the id, the name and the role) and
the user is asked to type more characters. The beginning is matched without regard to
the case; a whole id behaves exactly as before. `join` is the only exception: a channel
that is going to be joined is not known to this device yet, so it cannot be matched by
its beginning. When the list of the channels of the device cannot be read (which is
not the same as a device without any channel), the reason of the failure is reported
instead of a wrong "no channels on this device yet".

Option parsing: both `--option value` and `--option=value` are understood; `--desc`
and `--folder` never swallow the next `--option` as their value.

CLI semantics: `--create/--delete/--leave/--set-data-path` are one-shot commands
that close the service and exit (`--leave-channel` leaves without deleting the
local copy — the command line has no interactive confirmation, so a destructive
step is not executed by default); `--start/--join` stay in the foreground and shut
down gracefully on SIGINT/SIGTERM — the channel is stopped, `wasRunning` is
recorded and the storage lock is released.

`--daemon` runs the backend **without a screen**. The channels are restored by
`ChannelService.initialize()`: it starts the channels that were running when the
device was left (`wasRunning` in the configuration); a channel that was stopped is
not started. The daemon itself does **not** start them a second time — it restores,
stays alive, writes the log and stops:

- **Log**: every line carries a `[YYYY-MM-DD HH:mm:ss]` prefix (the messages of the
  service go through the same writer, so the start is stamped as well); the status
  summary is written **only when it changes**; a banner names the channels of the
  device (how many, which ones run, which ones are stopped).
- **Stop**: SIGINT/SIGTERM close the service first (`wasRunning` is recorded, the
  storage lock is released) and the process ends with the **exit code 0**. The
  handlers are registered **before** `initialize()`, so a daemon that is stopped
  while it is starting still leaves cleanly (it does not print its banner then).
- **How it runs**: the daemon stays in the **foreground**, it does not detach
  itself — run it in the background with the service manager of your system, or
  redirect its output into a log file (`npm run daemon > daemon.log`). Note the
  signal semantics of Node on Windows: a `SIGTERM` that is sent by another
  process ends the process **without** running the handler, so use `Ctrl-C` in
  the console for a clean stop.
- **Exclusive**: `--screen` and `--daemon` cannot be combined; both together are
  refused **before the service is started**, with the exit code 1 (the channels of
  the saved state are not started first).
- **Nobody can answer**: in the daemon there is nobody who could answer a
  `leave:confirm`; the event is written to the log and ignored instead of hanging.

### 10.2 Desktop

```bash
cd hyperdistribute/desktop
npm run prepare:backend         # vendor backend/shared sources → vendor/
npm run generate:icons          # build/icon.png|.ico|.icns
npm run dev                     # Vite dev server (:5173) + Electron
npm run build:electron          # renderer + main process → dist/, dist-electron/
npm run build                   # full electron-builder package → dist_release/
```

`vite build` must run with `desktop/` as its root (the `index.html` entry lives
there); running it from the repository root fails with
`Could not resolve entry module "index.html"`.

Verified packaging command on Windows:

```bash
node node_modules/electron-builder/cli.js --projectDir <desktop> --dir --win
# → desktop/dist_release/win-unpacked/HyperDistribute.exe
```

Packaging gotchas (keep them in mind when changing the config):

- `build.files` must be a **project-level string array**; platform differences are
  expressed with macros. Putting `win.files` / `mac.files` there makes
  electron-builder treat them as standalone matchers and ship the whole app
  directory inside the asar.
- `prepare-backend.js` stages the repository `package-lock.json` as
  `desktop/package-lock.json`; without it electron-builder's `node-dep-tree`
  returns an empty list and no dependency ends up in the package.
- `electronVersion` must be set explicitly (in a monorepo the version cannot be
  detected: `Cannot compute electron version`).
- Prebuilds for other platforms are pruned with
  `"!**/prebuilds/!(${platform}-${arch})/**"`.
- `vendor/` holds backend/shared **sources** only (≈43 KB); runtime dependencies
  are collected by electron-builder into `app.asar/node_modules`.

---

## 11. End-to-end example

```
WRITER MACHINE                              READER MACHINE
──────────────────────────────────────      ─────────────────────────────────
create my-files                             paste the 64-hex channel ID
  └─ generate the drive key                 into "Join Channel" in the GUI
start <id>                                    └─ the backend registers it as
  └─ swarm.join(server + client)                a reader automatically
  └─ chokidar watches the folder             └─ swarm.join(client only)
  └─ announces itself on the DHT/relay       └─ MirrorDrive(drive→local)
add files                                      └─ files land in the folder
  └─ chokidar → 300 ms debounce               └─ drive.watch('/') stays open
  └─ MirrorDrive(local→drive, prune)         pull new files
delete a file                              delete a file
  └─ writer prunes it from the drive        └─ manifest diff removes the
                                               local copy of that file only
```

Both machines must be able to discover each other over DHT/relay.

---

## 12. Fix log (2026-12-26 ~ 2026-12-27)

| Level | ID | One-liner |
|-------|----|-----------|
| Critical | C1 | Packaged backend unreachable → vendor backend/shared sources + multi-candidate path resolution |
| Critical | C2 | Missing icons broke packaging → self-written PNG/ICO/ICNS encoders |
| Critical | C3 | Production `loadFile` path escaped the asar → `join(__dirname,'../dist/index.html')` |
| Critical | C4 | Reader reused an exhausted MirrorDrive iterator → fresh instance per sync |
| Critical | C5 | A locked storage was treated as corruption and deleted → report only, keep the data |
| Critical | C6 | `joinChannel` leaked corestore/swarm on failure → full release |
| High | H1 | A corrupted config was lost forever → renamed to `.broken-<ts>` |
| High | H2 | Non-atomic config writes → tmp + rename |
| High | H3 | Concurrent writer syncs and pruning when the folder is missing → serialization + existence guard |
| High | H4 | Reader channels could not be started → `startChannel` supports readers |
| High | H5 | Unknown channels could not be joined → registered by drive key |
| High | H6 | Deletions did not reach readers → writer prune + reader manifest diff |
| High | H7 | `clearChannelData('local')` kept the data and exit did not stop first → really deletes, stop before clearing |
| High | H8 | Bootstrap came from a CDN → bundled locally |
| High | H9 | Packaging chain broken (version detection, lockfile, dependency pruning) → fixed and verified |
| Medium | M1 | Reviving on macOS produced an "empty service" → keep the service alive on darwin, idempotent handler registration (**code-level only, not verified on macOS hardware**) |
| Medium | M2 | Wrong lock file deleted, error matching too broad → folded into C5 |
| Medium | M3 | CLI never exited, TUI exit skipped cleanup → one-shot commands exit, graceful SIGINT shutdown |
| Medium | M4 | `set-data-path` only printed → now persisted |
| Medium | M5 | The status poll scanned whole folders synchronously → asynchronous measurement |
| Medium | M6 | The info modal mixed up counts and showed a local scan as channel content → local files and drive entries are now separate |
| Medium | M7 | Renaming moved files out of their subfolder → the folder is preserved |
| Medium | M8 | `addFile` wrote payloads as `"{}"` → type validation and correct encoding |
| Low | — | Removed dead code (`sanitizePath`, unused `writerMirror`), fixed the size-cache owner, dropped the always-zero DHT column, exposed `removeListener` |
| Extra | — | `createChannel` no longer `rmSync`s the old storage when a name is reused (it is renamed aside) |
| Extra | — | Chromium aborted when `HOME` pointed at an empty directory → `ensureHomeSkeleton()` creates the directory skeleton |
| Extra | — | The IPC channel list was duplicated in three places → consolidated into `shared/channels.json`; the dead channels `config:get` / `config:set` / `peer:list` / `peer:disconnected` were removed |
| Extra | — | v1.0.1: new About page (entry next to Channels in the top bar) and the `app:version` channel, the version is reported by the main process. v1.0.2: the author is now openroc and the license matches the root LICENSE (Apache-2.0); the license text ships with the installer |
| Extra | — | TUI review: the command input never got the focus / `Ctrl-C` was dead while the keys were read / `leave` only emitted an event / `start`, `stop` and `delete` were missing / the layout broke in very small terminals → explicit focus + a program level `Ctrl-C` + `leaveChannelNow` with two confirmations + the missing command branches + minimum panel heights |
| Extra | — | The mouse wheel did nothing in the TUI log panel (`contrib.log` is a list with `interactive: false`, so the wheel handling that blessed ships returns early through `select()`) → listen to `element wheelup` / `element wheeldown` ourselves and use `scrollTo()` to set `childBase` exactly, three lines per notch, and a new line no longer steals the view of a user who scrolled up |
| Extra | — | The channels that did not fit into the TUI table were cut off (`contrib.table` holds a list with `interactive: false` as well, so the wheel handling that blessed ships does nothing) → listen to the wheel on the screen, find the panel by the position of the mouse, keep the window of the view in `_tableOffset`, three rows per notch, and show the range of the visible channels in the border title |
| Extra | — | The CLI grew `--daemon`: a resident mode without a screen that restores the channels of the saved state (`wasRunning`), writes a log with a time stamp (the status summary only when it changes) and stops gracefully on SIGINT/SIGTERM with the exit code 0; it cannot be combined with `--screen` |
| Extra | — | A channel that joined on another machine and stayed at 0 peers was neither visible nor self-healing → the state of the discovery is exposed (`peersDiscovered` / `discovery`, in the TUI report and on the desktop card and info dialog), a watchdog forces a new DHT query for a channel without peers (60 s → 10 min backoff) and the start is protected by a timeout (30 s — the channel runs anyway and the state becomes `timeout`) |

### 12.1 Code review fixes (2026-12-30, `docs/CODE_REVIEW.md`)

A full code review produced 25 findings; they were fixed in four batches (P0/P1/P2/P3). The original description and the reproduction of every finding stay in `docs/CODE_REVIEW.md`.

| Batch | ID | In one sentence |
|-------|----|----------------|
| P0 | F-01 | `setDataPath()` really migrates the storage, the local folder and the manifests of the channels; a failure rolls everything back |
| P0 | F-02 | The deletion chain no longer swallows errors: on a lock conflict or a failed removal the configuration and the instance are kept and the error is returned |
| P0 | F-03 | New occupancy table for the local folders: they must not overlap the `dataPath`, a drive root or the storage / local folder of another channel |
| P0 | F-04 | A name that already exists is now found case-insensitively and refused by default — `--replace` or a confirmation in the GUI is required |
| P0 | F-05 | The deletion propagation of a reader no longer removes files the user put there: a directory entry only empties an empty directory, a file is unlinked without recursion |
| P1 | F-06 | The CLI checks every return value, prints an error and ends with the exit code 1 instead of hanging forever |
| P1 | F-07 | `doneFindingPeers()` moved into a `try/finally` in the writer — the success path releases it exactly once as well |
| P1 | F-08 | The TUI `start` checks the return value; the close timeout at exit grew from 2 s to 10 s and warns about a storage lock that is still held |
| P1 | F-09 | `close()` awaits the start chain of every channel before stopping them; the `startChains` entries of `joinChannel` are cleaned up |
| P1 | F-10 | The watchdog refreshes with `Promise.allSettled` in parallel, every channel with its own 20 s timeout |
| P1 | F-11 | A failing Electron start shows an error box and exits; `before-quit` always prevents the exit while the service is not really closed |
| P1 | F-12 | `_listChannelFiles` became an asynchronous bounded walk (depth 24, 20 000 entries) and no longer blocks the main process |
| P2 | F-13 | The trust domain in dev mode is narrowed to a fixed origin (localhost:5173); the renderer runs in a sandbox |
| P2 | F-14 | The file names written into the local folder are normalized segment by segment, symlinks are checked on every level, Windows device names are refused |
| P2 | F-15 | `channel:clear` validates the `clearType` whitelist and asks for a second confirmation in the main process |
| P2 | F-16 | The channel info panel numbers its requests — an old response no longer overwrites a newer state |
| P2 | F-17 | The file tree prefers a directory over a file of the same name; `..`, `.` and empty segments are filtered |
| P2 | F-18 | The IPC channels are grouped by direction (invoke / send / on); the preload validates per group and reports a drift in the channel table |
| P2 | F-19 | The entries of the configuration are validated one by one, a bad entry is skipped and the file is backed up; the storage path must be absolute |
| P2 | F-20 | The truncation hint of the drive got the real number of entries; `set-name` parses the raw arguments now |
| P3 | F-21 | New `node:test` suites (backend / desktop) and the CI workflow `.github/workflows/test.yml` |
| P3 | F-22 | The unused dependencies `log4js` / `electron-updater` were removed, the range of `hyperswarm` was unified, the lockfile was synchronised |
| P3 | F-23 | README and this document follow the implementation: TUI command table, limitations, dependencies and security notes |
| P3 | F-24 | The configuration write uses a lock file, a temporary file, `fsync` and a rename — two processes cannot overwrite each other |
| P3 | F-25 | `readBackendManifest()` falls back over several candidates and logs a warning instead of swallowing every error |

Size of the suites: 55 cases in the backend, 24 in the desktop — all of them pure functions without an external dependency (paths / config / validate / format / command-args / manifest / trust / ipc-validation / fileTree).

---

## 13. In one sentence

HyperDistribute = **versioned P2P file channels from Hyperdrive** + **folder mirroring from MirrorDrive** + **peer discovery from Hyperswarm**; `ChannelService` is the single engine shared by the TUI and Electron, and the upper layers only do "config persistence + IPC bridge + UI".
