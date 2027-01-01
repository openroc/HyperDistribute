# HyperDistribute v1.0.4

**This release fixes the five P0 data-loss findings of the code review: the
reader no longer deletes files that the user put into the folder themselves, a
failed channel deletion no longer silently drops the configuration, a local
folder can no longer overlap the data directory, switching the data directory
now really moves the channels with it, and a channel with an existing name is
no longer replaced behind the user's back.**

- Tag: `v1.0.4`
- License: Apache-2.0
- Previous release: v1.0.3

---

## Highlights

Only the data safety behaviour changed; the interface and the protocol are the
same.

### F-05 — the reader keeps the files of the user

**The problem**: a reader mirrors the drive into a local folder and wrote the
**directory entries** of the drive into its manifest as well. When the writer
deleted a directory, the matching directory entry in the manifest caused the
whole local directory to be removed recursively — including files that the user
had put there and that were never mirrored from the drive.

**The fix**:

- The manifest now records **only the files that came from the drive**;
- A directory entry only ever tries to remove an **empty** directory
  (`rmdir`). A non-empty directory is kept and logged — **no directory is
  ever deleted recursively**;
- File removal is a non-recursive `unlink`;
- Manifests written by older versions still load.

### F-02 — a failed deletion is no longer swallowed

**The problem**: `deleteChannel` / `clearChannelData` / `leaveChannelNow`
caught and dropped the error of `rmSync` when a storage was locked on Windows,
and then deleted the configuration entry anyway — the data of the user became an
orphan directory that the interface could not reach any more. `clearChannelData`
did not even stop the channel first and could remove a directory that Corestore
was using.

**The fix**:

- One shared entry point removes the storage: wait for the start chain, stop
  the channel safely, and only then delete;
- A locked storage is recognised — **on failure the configuration and the
  instance are kept and the error is returned to the caller**, there is no
  silent success any more;
- `clearChannelData` stops the channel before it cleans anything;
- The TUI, the CLI and the desktop app all check the return value: a failure
  prints the error and ends with a non-zero exit code instead of reporting
  success.

### F-03 — a local folder can no longer overlap the data directory

**The problem**: the local folder could point at the data directory itself or
at the folder of another channel. A "delete the local copy" then emptied
**the storage and the manifest of every channel** under `data/`.

**The fix**: a table of occupied paths is kept. A local folder that is equal to
or contains the data directory, that is a drive root, or that overlaps the
storage or the local folder of another channel is refused. The cleanup function
got the same boundary assertions and refuses to remove the data directory or
one of its ancestors.

### F-01 — switching the data directory moves the channels

**The problem**: `setDataPath` only changed one field of the configuration, so
**the existing channels kept running in the old directory** while the manifest
was read from and written to the new one — the deletion propagation stopped
working silently and a pile of manifests that matched no storage was left
behind.

**The fix**: `setDataPath` is a real migration now — stop every running
channel, move the storage, the local folder and the manifest directory of each
channel, update the configuration and the instances, write the configuration.
If any step fails the whole migration is rolled back and the configuration
stays as it was. A move across volumes falls back to copy and delete.

### F-04 — a channel with an existing name is no longer replaced silently

**The problem**: creating a channel with an existing name silently stopped the
old channel, deleted its configuration entry and renamed its storage; when the
rename failed, a log line was written and the old configuration was deleted
anyway, which orphaned the old data. The duplicate check was also
**case-sensitive**, so on Windows `MyFiles` and `myfiles` landed in the same
folder.

**The fix**:

- The duplicate check ignores case now, so it matches the rule of the rename
  command;
- An existing name is **refused** by default and the conflict is reported; a
  replacement needs an explicit `replaceExisting`;
- When the replacement cannot rename the old storage, the entries that were
  already renamed are **rolled back and the operation stops** — the old
  configuration is kept;
- The default local folder of the new channel avoids the old folder of the
  channel it replaces.

### The layers above

- **TUI**: `create` supports `--replace`, asks before replacing a channel with
  the same name and defaults to "no"; `delete` and `set-data-path` check the
  return value.
- **CLI**: a new `--replace`; `--create-channel` refuses an existing name
  (ignoring case).
- **Desktop app**: the create dialog asks for a confirmation when the name is
  already taken; a conflict reported by the backend is retried once with
  `replaceExisting`.
- **README**: the command table and the security notes describe `--replace`,
  the migration of the data directory, "a local folder must not overlap the
  data directory" and "the reader only deletes files that came from the drive".

---

## Behaviour changes

| Change | Before | Now |
| --- | --- | --- |
| Switching the data directory | only the configuration changed, the channels stayed where they were | **the channels move with it**, a failure rolls everything back |
| A channel with an existing name | the old channel was replaced silently | refused by default, `--replace` or a confirmation is required |
| A failed channel deletion | the configuration was dropped anyway | **the configuration and the instance are kept**, the error is reported and the exit code is non-zero |
| Clearing the local copy | could empty the folder of other channels | an overlapping folder **cannot be created in the first place** |
| The deletion propagation of a reader | could delete files of the user | only the files that came from the drive are deleted; a directory is never deleted recursively |

---

## Validation

| Item | Result |
| --- | --- |
| P0 behaviour probe (fixed state) | **32 / 32** |
| The same probe against the v1.0.3 baseline | 11 / 30; F-05 really reproduced the loss of a user file on the baseline |
| `node --check` (channel.js / main.cjs / ipc-handlers.js) | passed |
| Type check | `vue-tsc --noEmit` — 0 errors |
| Build | `vite build` — exit 0 |

> The probe stubs hyperdrive / corestore / hyperswarm / localdrive /
> mirror-drive / chokidar and covers the branches of the backend logic;
> **no real P2P session was run**.

---

## Installation

- **Windows x64 installer**: `HyperDistribute Setup 1.0.4.exe`
- **Portable zip**: `HyperDistribute-1.0.4-win.zip`
- **macOS**: `HyperDistribute-1.0.4-arm64.dmg` / `HyperDistribute-1.0.4-x64.dmg`
  (unsigned, not notarized)

Building from source:

```bash
cd hyperdistribute
npm install

cd desktop
npm run prepare:backend   # vendor backend/shared sources → vendor/
npm run generate:icons    # build/icon.png, icon.ico, icon.icns
npm run build             # electron-builder → dist_release/
```

> npm 11 does not run install scripts by default. If the Electron binary or the
> esbuild/vue-demi postinstall steps are missing, run them manually:
> `node node_modules/electron/install.js`,
> `node node_modules/esbuild/install.js`,
> `node node_modules/vue-demi/scripts/postinstall.js`.

---

## Known limitations

**This release fixed the P0 findings only.** The 20 remaining findings of the
review (7 P1, 8 P2, 5 P3) are all still open. The ones that matter most:

- **The CLI does not check the return value of start / join** (F-06): a failed
  start still prints "is running" and waits forever, with exit code 0.
- **The writer does not release `findingPeers()` on the success path** (F-07):
  the replicator stays in the "still looking for peers" state.
- **The TUI `start` ignores the return value and the exit path kills the
  process after a timeout** (F-08): a lock file may be left behind.
- **`close()` races with a start in flight** (F-09); the **watchdog refreshes
  serially** (F-10): one slow query blocks every channel.
- **The exit path and the start failure of Electron are incomplete** (F-11);
  **the synchronous directory walk of the info dialog blocks the main
  process** (F-12).
- **The dev mode trusts any localhost port** (F-13), **the path sanitising of
  `addFile()` is incomplete** (F-14), **`channel:clear` has no `clearType`
  whitelist** (F-15).
- **The repository still has no test suite** (F-21): the 32 probes of this
  release live outside the repository and are not part of CI.

Carried over from v1.0.3:

- **The packages are not code signed**: Windows reports an "unknown publisher";
  the macOS DMG is unsigned and not notarized, so the first start needs a
  right click on "Open" or `xattr -cr`.
- The macOS DMG is built and published by CI but **was never run on a real
  Mac**.
- The renderer cannot read or write `config.json` over IPC (`config:get` /
  `config:set` are not implemented).
- The Join dialog of the GUI asks for a local folder although the backend
  could generate a `reader_*` directory on its own.

**Newly unverified in this release**: the confirmation dialog of the desktop
app was only reviewed at the code level and **was not clicked through end to
end**; the NSIS installer was **not installed for real**.

---

## Documentation

- `docs/CODE_REVIEW.md` — the full review with its 25 findings (5 P0 of them
  are fixed in this release).
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.en.md` — the modules, the
  discovery semantics, the startup timeout and the watchdog.
- `README.md` — the command table, the CLI usage and the security notes
  describe the behaviour of this release.

---

Apache-2.0
