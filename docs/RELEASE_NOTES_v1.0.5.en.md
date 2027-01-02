# HyperDistribute v1.0.5

**This release fixes the remaining 20 findings of the code review (7 × P1, 8 × P2, 5 × P3): the CLI no longer pretends to succeed and no longer hangs forever, Electron no longer quits before the storage lock is released, the trust domain of the dev mode is narrowed to a fixed port, the configuration is written with a cross-process lock and an fsync, and the repository has a test suite of its own for the first time — and it runs in CI.**

- Tag: `v1.0.5`
- License: Apache-2.0
- Previous release: v1.0.4 (the five P0 data-loss findings)

---

## Highlights

### P1 — Reliability (F-06 … F-12)

#### F-06: A failing CLI no longer pretends to succeed and no longer hangs forever

**The problem**: `--start-channel` and `--join-channel` return `false` when the storage is locked or the key is invalid, but the CLI printed "Channel ... is running. Press Ctrl+C to stop." and waited forever; `--create-channel`, `--delete-channel` and `--set-data-path` ignored the return value as well and always ended with the exit code 0.

**The fix**: every command checks its return value. A failure prints an error and ends with the exit code **1** — `runUntilInterrupted()` is never entered.

#### F-07: The writer releases the peer counter on the success path as well

`doneFindingPeers()` moved into a `try/finally` and is called exactly once on every exit path, so the replicator no longer stays in the "still looking for peers" state.

#### F-08: The TUI `start` checks the return value, and the exit waits longer

A failed `start` no longer prints "started". The close timeout grew from 2 seconds to 10 seconds; if the close did not finish in time, the user gets a clear warning that the storage may still be locked and that the next start may fail with a lock error.

#### F-09: Closing and starting no longer race

`close()` awaits the start chain of every channel before stopping them; the entries that `joinChannel` writes into `startChains` are deleted once they are settled, so the Map no longer grows without bound.

#### F-10: The watchdog refreshes in parallel

The refresh runs with `Promise.allSettled`, every channel with its own 20 second timeout. One slow query no longer blocks the other channels, and a single failing channel no longer ends the whole round.

#### F-11: The exit and the startup failure of Electron

- A failing startup (the initialization of `ChannelService` or a failing require) now shows an error box and exits with the exit code 1 instead of "nothing happened".
- `before-quit` always calls `preventDefault()` while the service is not really closed and waits for the close to finish, so the storage lock is not released too late.
- `setLogger` moved in front of `initialize()`, so the log of the auto-start phase carries its source prefix as well.

#### F-12: The info dialog no longer blocks the main process

`_listChannelFiles` became an asynchronous bounded walk (depth limit 24, entry limit 20 000, 8 concurrent readers, symlinks are not followed); the size scan of one channel is no longer started twice.

### P2 — Security boundary and consistency (F-13 … F-20)

#### F-13: The trust domain of the dev mode is narrowed

In development mode **every** localhost port was treated as a trusted source, so a page served by any local process could use the preload to call `channel:*` (create and delete channels, delete files). Now only the fixed origins `http://localhost:5173` and `http://127.0.0.1:5173` are trusted, and the renderer runs in a **sandbox**.

#### F-14: The file names written into the local folder are hardened

The file name is normalized segment by segment and every level is checked for symlinks; Windows device names (`CON`, `NUL`, `COM1`, …), control characters and NUL are refused.

#### F-15: Clearing the data of a channel needs a confirmation

`channel:clear` now validates the `clearType` whitelist (`all` / `storage` / `local`) and asks for a second confirmation in the main process; a cancel ends the operation without deleting anything.

#### F-16: The channel info panel is no longer overwritten by old responses

Every refresh gets a request number; only the result of the newest request may reach the interface, a slow response is dropped.

#### F-17: The edges of the file tree merge

When the same path appears first as a file and later as a directory, the directory wins in a stable way; `..`, `.` and empty segments of a path are filtered, so an entry cannot leave the root of the channel.

#### F-18: The IPC channels are grouped by direction

The channel table is split into the groups invoke / send / on, the preload validates them per group and reports a drift when the table has a gap or a duplicate. The whitelist now has the granularity of the least privilege.

#### F-19: The entries of the configuration are validated one by one

The `key` / `storage` / `role` / `localDataFolder` of every channel are validated: a bad entry is skipped, the original file is backed up as `config.json.invalid-<timestamp>` and the cleaned result is written back; the storage path must be an absolute path, so no storage is created in the current working directory any more.

#### F-20: The edges of the text and the argument parsing of the TUI

The hint of a truncated drive list got the real number of entries; `set-name` parses the raw arguments now, so a channel name **with a space or one that starts with `--` is no longer cut off**.

### P3 — Engineering, tests and documentation (F-21 … F-25)

#### F-21: The repository has a test suite for the first time, and it runs in CI

- 6 new test files in the backend (**55 cases**): path handling, configuration read/write and locking, validation, formatting, command parsing, reading the package manifest;
- 3 new test files in the desktop (**24 cases**): the IPC trust decision, the validation of the IPC payloads, the file tree;
- `npm test` in the root runs both suites; the new `.github/workflows/test.yml` runs them on Ubuntu and Windows with Node 24 on every push and pull request. The tests only load the files of the repository — **no dependency is installed on purpose**.

#### F-22: The unused dependencies are gone

`log4js` (zero references in the backend and the desktop) and `electron-updater` (zero references in the desktop) were removed; the range of `hyperswarm` was unified to `^4.12.1`; after the lockfile was synchronised, 14 packages less are installed.

#### F-23: The documentation follows the implementation

The TUI command table of the README now has all 21 commands that really exist (including `--desc`, `--folder`, `--filter`, `--limit`, `--yes` and the abbreviation of a channel id), the absolute wording "a locked storage is never deleted" was corrected, the atomic write of the configuration and "the application ships without an automatic update mechanism" were added, and there is a new Tests chapter. The directory layout, the known limitations and the fix log of `docs/ARCHITECTURE.md` and of its English twin `docs/ARCHITECTURE.en.md` were revised as well.

#### F-24: The configuration is written with a lock and an fsync

Writing `config.json` now works like this: an exclusive lock file (a stale lock of a dead process or of a timeout is taken over) → write a temporary file → `fsync` → `rename` → fsync the directory on a best-effort basis. Two processes that use the same data directory cannot overwrite each other's configuration; if the lock cannot be taken, the write fails with an English error instead of silently overwriting.

#### F-25: `readBackendManifest()` no longer swallows every error

It reads the package manifest by falling back over the candidates (backend → parent → desktop → grandparent) and warns with all candidate paths when none of them works, so a broken packaging layout can be located.

---

## Behaviour changes (please read before upgrading)

| Change | Before | Now |
| --- | --- | --- |
| The trusted local sources in dev mode | every localhost port | **only localhost:5173 / 127.0.0.1:5173** |
| The sandbox of the renderer | `sandbox: false` | **`sandbox: true`** |
| The exit code of a failing CLI command | 0 (and possibly a hang) | **1**, with an English error |
| Clearing the data of a channel | executed directly | **the type is validated + a confirmation in the main process** |
| Writing the configuration | temporary file + rename | **lock + fsync**, no overwriting across processes |
| The file names written into the local folder | only the leading separators were stripped | **normalized per segment + symlink check**, device names refused |
| A damaged entry of the configuration | kept as a whole, the start may fail | **validated per entry**, bad entries are skipped and the file is backed up |

---

## Validation

| Item | Result |
| --- | --- |
| Backend tests (`node --test`) | **55 / 55** |
| Desktop tests (`node --test`) | **24 / 24** |
| `node --check` (5 backend + 4 desktop files) | passed |
| Type check | `vue-tsc --noEmit` — 0 errors |
| Build | `vite build` — exit 0 |
| Consistency of the dependencies | `npm ci --dry-run` — passed, the lockfile matches the package.json |

> The tests cover the pure functions without an external dependency. **No real P2P test was made**; `channel.js` / `screen.js` need hyperdrive, blessed, mirror-drive and a real network, so they are not part of the automated coverage yet.

---

## Installation

- **Windows x64 installer**: `HyperDistribute.Setup.1.0.5.exe`
- **Portable zip**: `HyperDistribute-1.0.5-win.zip`
- **macOS**: `HyperDistribute-1.0.5-arm64.dmg` / `HyperDistribute-1.0.5-x64.dmg` (unsigned, not notarized)

Build from the sources:

```bash
cd hyperdistribute
npm install

cd desktop
npm run prepare:backend   # vendors backend/shared sources into vendor/
npm run generate:icons    # build/icon.png, build/icon.ico, build/icon.icns
npm run build             # electron-builder → dist_release/
```

> npm 11 does not run the install scripts by default. If the Electron binary or the postinstall step of esbuild / vue-demi is missing, run it by hand:
> `node node_modules/electron/install.js`, `node node_modules/esbuild/install.js`, `node node_modules/vue-demi/scripts/postinstall.js`.

---

## Known limitations

All 25 findings of the review are handled now; the following still exists:

- **The packages are not code signed**: Windows reports an "unknown publisher"; the macOS DMG is unsigned and not notarized, so the first launch needs a right click → *Open* or `xattr -cr`.
- The macOS DMG is built and published by CI but was **never run on a real Mac**.
- The renderer cannot read or write `config.json` over IPC (`config:get` / `config:set` are not implemented).
- The Join dialog of the GUI asks for a local folder while the backend would generate a `reader_*` folder.
- The `peer:connected` event is not consumed by the renderer, so peer arrivals have no UI feedback.
- The core business logic (`channel.js` / `screen.js`) is still not covered by automated tests.
- The application ships **without an automatic update mechanism**: a new version has to be downloaded and installed by hand.

**New unverified items of this release**: the actual runtime behaviour of `sandbox: true` and of the `before-quit` sequence was not run in a real Electron; the confirmation dialog of the desktop app when a name is reused was only checked at the code level and **was not clicked end to end**; the NSIS installer was **not installed for real**.

---

## Documentation

- `docs/CODE_REVIEW.md` — the complete review with its 25 findings (this release fixes the 20 findings of P1 / P2 / P3, the five of P0 are in v1.0.4).
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.en.md` — the modules, the semantics of a discovery and the fix log in §12.1.
- `README.md` — the command table, the CLI, the tests and the security notes follow this release.

---

Apache-2.0
