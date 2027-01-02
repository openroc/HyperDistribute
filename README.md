# HyperDistribute

**Peer-to-peer file distribution over Hypercore.**

HyperDistribute turns any folder into a versioned, shareable **channel**. One machine
publishes (the *writer*), other machines subscribe (the *readers*), and files
propagate automatically over a NAT-traversing peer-to-peer network — no central
server, no cloud account, no manual uploads.

The same core engine powers two front ends: a **terminal UI** for scripting and
headless machines, and an **Electron desktop GUI** for day-to-day use.

---

## Screenshots

The channel list of a device that runs both roles — three **writer** channels and
three **reader** channels, grouped by role:

![HyperDistribute desktop app — the channel list with a summary bar (channels / running / writers / readers) and channels grouped by role, showing three WRITER channels and three READER channels with mirrored size, drive version, peer count, uptime, local folder path and per-channel actions](screenshots/hd-main-multi-channels.jpg)

*Writer channels publish a local folder into the shared drive; reader channels
mirror the drive down into their own local folder.*

---

## Features

- **P2P channels** — each channel is a Hyperdrive with its own encryption key.
  The channel ID *is* the key, so sharing a channel is as simple as sharing a string.
- **Two roles** — `writer` pushes a local folder into the channel; `reader` mirrors
  the channel down into a local folder.
- **Automatic sync per role** — writers watch their folder with `chokidar` and push
  changes; readers watch the drive version and pull updates, including deletions.
- **Versioned storage** — every change is an immutable Hypercore append, so history
  is preserved and readers can catch up incrementally.
- **Folder mirroring, not single files** — whole directory trees, including
  subdirectories, are replicated.
- **Join any channel by ID** — a reader only needs the 64-character hex key; the
  backend registers unknown keys as reader channels automatically.
- **Resumable sessions** — channels that were running when the app closed are
  automatically restarted on the next launch, writers *and* readers.
- **Two interfaces, one engine** — `ChannelService` is shared verbatim by the TUI
  and the Electron app.
- **Live status** — role, state, size, drive version, peer count and uptime refresh
  every 5 seconds and are pushed to the UI. Folder sizes are measured in the
  background, so a large folder never blocks the UI.
- **Offline-friendly UI** — Bootstrap is bundled locally, no CDN involved.
- **No accounts, no central infrastructure** — peers find each other over
  Hyperswarm (DHT + relay).

---

## How it works

```
        WRITER MACHINE                              READER MACHINES
 ┌───────────────────────────┐            ┌───────────────────────────┐
 │  local folder             │            │                           │
 │      │  chokidar (300ms)  │            │                           │
 │      ▼                    │            │                           │
 │  LocalDrive ──────────────┼── drive ───┼─▶ MirrorDrive             │
 │      │                    │   version  │      │                    │
 │      ▼                    │            │      ▼                    │
 │  MirrorDrive ─────────────┤            │  local folder             │
 │      │                    │            │                           │
 │      ▼                    │            │  drive.watch('/')         │
 │  Hyperdrive ──────────────┴── Hyperswarm/DHT ──────────────────────┘
 │  (Corestore storage)          (peer discovery)
 └───────────────────────────┘            └───────────────────────────┘
```

- The **writer** opens the drive as both server and client, and continuously
  mirrors its watched folder *into* the drive. Deletions are pruned from the
  drive, so they reach the readers as well.
- The **reader** opens the same drive key as a client only, mirrors the drive *out*
  into a local folder, and keeps a `drive.watch('/')` handle open so that incoming
  updates are pulled in as they arrive. A per-channel manifest records which files
  were mirrored, so a file deleted in the drive is deleted locally too — and only
  that file, never unrelated content the user dropped into the folder.
- Peers locate each other through the Hyperswarm DHT (and relays when a direct
  connection is not possible).

---

## Quick start

### Prerequisites

- Node.js 20 or newer
- npm 10+
- For the desktop app: a desktop environment (Windows / macOS / Linux)

### Install

The repository is an npm workspace. Install everything from the repository root:

```bash
cd hyperdistribute
npm install
```

> npm 11 does not run install scripts by default. If the Electron binary or the
> esbuild/vue-demi postinstall steps are missing, run them manually:
> `node node_modules/electron/install.js`, `node node_modules/esbuild/install.js`,
> `node node_modules/vue-demi/scripts/postinstall.js`.

### Run the terminal UI

```bash
cd hyperdistribute/backend
npm start
```

This launches the blessed-based TUI:

![HyperDistribute terminal UI — an overview bar (channels / running / writers / readers) on top, the channel table below it grouped by role with three running writer channels and one running reader channel (name, role, status, size, drive version, peer count, uptime, description), the live log panel underneath, and the command input at the bottom](screenshots/hd-tui.jpg)

- **top** — overview bar (channels / running / writers / readers)
- **middle** — channel table (name, role, status, size, version, peers, uptime,
  description), grouped by role
- **below** — live log panel
- **bottom** — command input (`Enter` to run, `q` or `Ctrl-C` to quit)

TUI commands:

| Command | Description |
|---------|-------------|
| `create <name> [folder] [--desc <text>]` | Create a channel and become its writer |
| `create <name> --replace` | Replace a channel that already carries the name (the old storage is kept aside) |
| `join <id> [folder] [--desc <text>]` | Join an existing channel as reader |
| `start <id>` | Start a channel (join the swarm, begin syncing) |
| `stop <id>` | Stop a channel and release all resources |
| `delete <id>` | Delete a channel and its stored data |
| `leave <id>` | Leave a channel (the local copy is kept) |
| `list` | List all known channels |
| `info <id> [--filter <text>]` | Show detailed information about a channel |
| `set-desc <id> [text]` | Set the description of a channel |
| `set-name <id> <name>` | Set the name of a channel |
| `history <id> [--limit <n>]` | Show the version history of a channel |
| `truncate <id> <version> [--yes]` | Roll a channel back to an older version (everything written after it is gone) |
| `restore <id>` | Restore the local copy from the drive |
| `add-file <id> <path>` | Add a file to the channel |
| `delete-file <id> <path>` | Delete a file of the local folder |
| `open-local <id>` | Open the local folder in the file manager |
| `open-storage <id>` | Open the channel storage in the file manager |
| `set-data-path <path>` | Change the data directory (persisted; the channels move with it) |
| `about` | Show the version and the runtime |
| `help` | Show the command list |
| `exit` (or `quit`) | Quit cleanly (running channels are restored on next launch) |

One word after the name is the folder, more words are the description; a folder with
a space in its name needs the option `--folder "path"`. A channel ID may be
shortened — the beginning of it is enough when it belongs to only one channel,
otherwise the known channels are listed.

### Run the desktop app

```bash
cd hyperdistribute/desktop
npm run dev
```

Vite serves the renderer on `http://localhost:5173` and launches Electron with
DevTools open. The GUI is a table view over the same engine: channel list with
live status, Create / Join / Start / Stop / Leave / Delete buttons, a channel-info
modal with the file listing, plus in-place file rename and delete.

### Share a channel with someone

1. On the writer machine: `create my-files`, then `start <id>`.
2. Copy the **channel ID** — the 64-character hex string shown by `info <id>` (or
   in the channel info modal).
3. On the reader machine: use **Join Channel** in the GUI (or `join <id> [folder]`
   in the TUI/CLI). The channel is registered locally as a reader automatically —
   no manual editing of `config.json` required.

---

## Command-line interface

The backend is also usable without the TUI:

```bash
cd hyperdistribute/backend
node src/main.cjs --create-channel <name> [--replace]
node src/main.cjs --start-channel  <channelId>   # stays in the foreground
node src/main.cjs --join-channel   <channelId>   # stays in the foreground
node src/main.cjs --leave-channel  <channelId>
node src/main.cjs --delete-channel <channelId>
node src/main.cjs --set-data-path  <path>
node src/main.cjs --screen                # same as npm start
node src/main.cjs --daemon                # no screen: keeps the saved state running
```

`--create/--delete/--leave/--set-data-path` are one-shot commands: they close the
service and exit. `--start/--join` keep running in the foreground and shut down
gracefully on `Ctrl-C` — the channel is stopped, `wasRunning` is recorded and the
storage lock is released.

`--create-channel` refuses a name that another channel already carries — the
names are compared without the case, because on Windows `Photos` and `photos`
are the same folder. `--replace` replaces that channel: the old one is stopped,
its storage is kept aside (`.replaced-<timestamp>`) and never deleted. The TUI
asks for the same confirmation.

`--set-data-path` moves the existing channels along: their storage and their
local folder are moved into the new directory and the configuration follows
them. A migration that fails changes nothing — the data directory stays where
it was.

The same mode is available as `npm run daemon` inside `hyperdistribute/backend`.

`--daemon` runs the backend **without a screen**: it restores the channels that were
running when the device was left (`wasRunning` in the configuration) and keeps them
running until the process is stopped. Every log line carries a time stamp, so the
output can be redirected into a log file. `SIGINT`/`SIGTERM` close the service
cleanly and end the process with the exit code 0. `--screen` and `--daemon` cannot
be combined.

The daemon stays in the foreground — it does not detach itself. Run it in the
background with the service manager of your system, or redirect its output into
a log file (`npm run daemon > daemon.log`). On Windows a `SIGTERM` that is sent
by another process ends the process without running the handler (this is how
Node handles signals on Windows) — stop it with `Ctrl-C` in the console instead.

---

## Configuration and data layout

All state lives under `~/.hyperdistribute/`:

```
~/.hyperdistribute/
├── config.json                  # channel registry, default channel, data path
└── data/
    ├── storage_<timestamp>/      # per-channel Corestore / Hyperdrive database
    ├── manifests/<channelId>.json # reader-side "mirrored files" manifest
    ├── <channelName>/            # writer's local folder (default)
    └── reader_<id8>/             # reader's local folder (default)
```

`config.json` holds one entry per channel:

```jsonc
{
  "default_channel_id": "<64-hex-id>",
  "data_path": "~/.hyperdistribute/data",
  "channels": {
    "<channelId>": {
      "name": "my-files",
      "key": "<channelId>",            // the Hyperdrive key, hex encoded
      "role": "writer",                // or "reader"
      "storage": "<dataPath>/storage_1700000000000",
      "localDataFolder": "<local folder>",
      "wasRunning": true               // restored automatically on next launch
    }
  }
}
```

- The channel ID is the hex-encoded Hyperdrive public key — it is the only
  credential a reader needs.
- `data_path` accepts a `~` prefix and can be pointed anywhere; relative
  `localDataFolder` values are always resolved inside it.
- If `config.json` is ever corrupted, the file is renamed to
  `config.json.broken-<timestamp>` instead of being silently overwritten, and
  configuration writes are atomic (temp file + rename).

---

## Project structure

```
docs/                       # architecture documentation
screenshots/                # images used by this README
donations/                  # donation QR codes (ETH / BTC)
hyperdistribute/            # application code (npm workspaces root)
├── backend/                  # Node.js core + terminal UI
│   ├── src/
│   │   ├── main.cjs          # CLI entry point (commander) and TUI bootstrap
│   │   └── lib/
│   │       ├── channel.js    # ChannelService — all business logic
│   │       ├── config.js     # ~/.hyperdistribute/config.json access
│   │       ├── command-args.js # parsing of the TUI commands (pure functions)
│   │       ├── manifest.js   # reads the backend package manifest with a fallback
│   │       └── screen.js     # blessed TUI
│   └── test/                 # node:test suite of the pure functions
├── desktop/                  # Electron + Vue 3 GUI
│   ├── scripts/
│   │   ├── prepare-backend.js # vendors backend/shared sources into vendor/
│   │   └── generate-icons.js  # writes build/icon.png|.ico|.icns
│   ├── test/                 # node:test suite (trust / IPC validation / file tree)
│   ├── vendor/                 # generated at build time (backend + shared sources)
│   └── src/
│       ├── electron/
│       │   ├── main/electron.js   # window + IPC handlers
│       │   └── preload/index.js    # contextBridge whitelist
│       └── renderer/
│           ├── store/channel.ts    # Pinia store
│           ├── lib/api.ts          # IPC constants and typed wrappers
│           └── views/Channels.vue  # the single page
└── shared/
    ├── channels.json         # the single source of truth for the IPC channel names
    └── index.js              # shared roles, states, default paths
```

`shared/` has no `package.json`, so npm silently skips it as a workspace; it is
imported by relative path instead, and the `vendor/` layout preserves the same
directory depth so that path keeps working inside the packaged app.

---

## Tests

Both packages ship a `node:test` suite that covers the pure parts of the
implementation — the path handling, the configuration, the validation, the
formatting, the parsing of the commands, the trust check of the IPC senders
and the file tree. Neither a network nor a channel is needed for it:

```bash
cd hyperdistribute
npm test              # backend and desktop

cd hyperdistribute/backend && npm test
cd hyperdistribute/desktop && npm test
```

The suites run on every push and pull request
(`.github/workflows/test.yml`, Ubuntu and Windows, Node 24). They need no
installed dependency.

---

## Building a distributable

```bash
cd hyperdistribute/desktop
npm run prepare:backend   # vendor backend/shared sources → vendor/
npm run generate:icons    # build/icon.png, icon.ico, icon.icns
npm run build:electron    # renderer + main process only → dist/, dist-electron/
npm run build             # full package via electron-builder → dist_release/
```

`vite build` must run with `desktop/` as its root — the `index.html` entry lives
there. Running it from the repository root fails with
`Could not resolve entry module "index.html"`.

The verified packaging command on Windows is:

```bash
node node_modules/electron-builder/cli.js --projectDir <desktop> --dir --win
# → desktop/dist_release/win-unpacked/HyperDistribute.exe
```

Packaging targets are configured in `desktop/package.json`: Windows NSIS
(installer with a selectable directory) and macOS DMG. Only the Windows
*unpacked* directory has been verified end to end; the NSIS installer, the macOS
build and code signing are not verified yet.

Release artifacts are produced by GitHub Actions (`.github/workflows/release.yml`)
whenever a `v*` tag is pushed:

| Platform | Artifact | Notes |
| --- | --- | --- |
| Windows x64 | `HyperDistribute Setup <version>.exe` | NSIS installer, unsigned |
| Windows x64 | `HyperDistribute-<version>-win.zip` | portable, unsigned |
| macOS arm64 | `HyperDistribute-<version>-arm64.dmg` | Apple Silicon, unsigned |
| macOS x64 | `HyperDistribute-<version>-x64.dmg` | Intel, unsigned |

Both macOS DMGs are **not code signed** and **not notarized**, so Gatekeeper
blocks the first launch. Open the app with a right click → *Open* → *Open* in
the dialog, or clear the quarantine flag from a terminal:

```bash
xattr -cr /Applications/HyperDistribute.app
```

---

## Environment notes

- **`HOME` / `USERPROFILE` must exist and be writable.** Chromium derives
  Electron's roaming app-data directory from the user's home directory. If it
  points at a brand-new empty directory, Chromium aborts while initialising its
  profile (`0x80000003`) before any window appears. The desktop app creates the
  required `AppData\Roaming` and `AppData\Local` skeleton itself (for absolute
  `HOME` and `USERPROFILE` paths), so it starts in any environment.
- The **backend CLI** has no such requirement; it only uses `os.homedir()` to
  locate `~/.hyperdistribute`.

---

## Security notes

- The renderer runs with `contextIsolation: true` and `nodeIntegration: false`;
  all privileged work happens in the Electron main process.
- The preload script exposes only an explicit whitelist of IPC channels. The
  list lives in `shared/channels.json` and is imported by the main process, the
  preload bridge and the renderer, so the three copies can no longer drift apart.
- All IPC payloads are validated (required fields, maximum string length) in the
  main process before reaching the backend; file payloads must be text or binary
  and are size-capped.
- Relative paths supplied by users are resolved and checked against the configured
  data directory, and file names written into a channel are sanitised and
  re-checked against the target directory. The desktop app's rename/delete
  handlers use the same separator-aware boundary check as the backend, so a
  sibling directory with a common name prefix cannot be reached.
- A storage that is locked by another process is **not** deleted: the error is
  reported, and the channel's data and configuration are kept — a folder that
  stayed on the disk without a configuration entry could never be reached again.
- `config.json` is written atomically: the new content goes to a temporary file
  that is flushed to the disk and then renamed over the old one. A write is also
  guarded by a lock file, so two processes that use the same data directory
  cannot overwrite each other's configuration.
- The local folder of a channel may not be the data directory, the storage of a
  channel or the local folder of another channel — neither in one direction nor
  in the other. Two channels that shared a folder would delete each other's
  files, and a local folder that reached into a storage would empty it.
- The reader tracks the files that came from the channel drive and only those
  are removed when they disappear from the drive. A folder of the drive is
  never deleted recursively, so the files that the user has put into it
  survive the deletion propagation.
- Channel content is stored in Hypercore and encrypted with the channel key.
  Readers are given the channel's public key only — the write key lives in the
  writer's own Corestore storage — so a reader cannot author content even at the
  storage layer, and the application additionally refuses `addFile` for the
  `reader` role.

---

## Known limitations

The current implementation has a few rough edges, documented in detail in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) § 8:

- The application ships **without an automatic update mechanism**: there is no
  update check and no download of a new version. A new release is published on
  the GitHub Releases page and has to be installed by hand.
- `peer:connected` is not consumed by the renderer, so peer arrivals have no UI
  feedback.
- The renderer cannot read or write `~/.hyperdistribute/config.json` over IPC:
  `config:get` / `config:set` were never implemented and have been removed from
  the whitelist, so no config channel reaches the main process.
- The GUI's Join dialog requires a local folder, while the backend would happily
  generate a default `reader_*` folder.
- Only the Windows unpacked build is verified locally. The NSIS installer and the macOS
  DMG are built and published by CI, but were never launched on a real Mac. All
  artifacts are unsigned: Windows reports an "unknown publisher", macOS Gatekeeper
  blocks the first launch until the user clears the quarantine flag.

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — full module-by-module analysis,
  end-to-end flow diagrams, IPC contract, data layout, packaging chain, and the
  complete list of known issues.

---

## License

Apache License 2.0 — the full text ships in [`LICENSE`](LICENSE).

---

## Sponsor

HyperDistribute is free and open source. If it saved you time or bandwidth, a
small donation helps keep it maintained.

**Ethereum (ETH)**

![Ethereum donation QR code](donations/eth.jpg)

```
0x613ec1cF6988f6B7Cb358C5D8B17ee65316a7DF5
```

**Bitcoin (BTC)**

![Bitcoin donation QR code](donations/btc.jpg)

```
bc1qsw8t3a9qccnelhgs58m7wl2zntxc2fy8haw5fz
```
