# HyperDistribute v1.0.2

**This release completes the About page and the package metadata, and aligns the
declared license with the LICENSE file at the repository root.** It also ships
the interface changes, the defect fixes and the license correction accumulated
since v1.0.0 (v1.0.1 was tagged, but never had its own Release).

- Tag: `v1.0.2`
- License: Apache-2.0
- Previous release: v1.0.0

---

## Highlights

### About page

- A new `About` entry sits to the right of `Channels` in the top bar, showing the
  version, license and author of **the build that is actually running**.
- The version is not hard-coded in the renderer: the main process gained an
  `app:version` channel (the whitelist still lives in the single source
  `shared/channels.json`), returning `app.getVersion()` plus the description,
  license and author from the manifest; the renderer reads it via
  `api.app.version()`.
- The same page lists the runtime: Electron, Chromium, Node.js, platform and
  architecture.
- "What is new" follows the version number, so a release shows what that build
  changed.

### Package metadata corrections

- **The author is now `openroc`** (the manifest previously said `xtrader`).
- **The license is now Apache-2.0.** The `LICENSE` file at the repository root
  has been Apache License 2.0 since the initial commit, but the three
  first-party manifests, the lockfile's own entries, the README and the v1.0.0
  release notes all said MIT — all of them are aligned now.
- **The full license text ships with the installer and the portable zip**
  (`resources/LICENSE`, byte-for-byte identical to the repository root file),
  as required by Apache-2.0 §4(a) for redistributed copies; the licenses
  shipped by dependencies are still packed into the asar as before.

### Desktop interface

- **The window is a fixed frame**: the navigation bar stays put, only the
  content area scrolls independently, and the document itself no longer scrolls.
- **The content-area scrollbar is hidden**; while scrolling, a thin 4px
  indicator appears and fades out 800ms after scrolling stops.
- **Channels are grouped by role**, and each channel can carry a one-line
  description that is persisted to the configuration and survives a restart.
- **A running channel shows the number of connected peers.**

### Defect fixes since v1.0.0

- **P0 / P1**: path escape on write, the startup race, and residual state after
  leaving a channel.
- **M2 / M4 / M7 / M11**: the IPC sender is validated, a failing shutdown no
  longer crashes, the double confirmation on delete is gone, and the real path
  is resolved before a delete.
- **P2 / P3**: UI freeze, the swarm leak, an inaccurate peer count, and the IPC
  contract converged onto a single source.
- **Restore**: a "restore from drive" button was added to the channel info; when
  the drive cannot be read the error is reported truthfully instead of being
  treated as an empty folder.
- Channel descriptions are written, cleaned up and restored after a restart.

---

## Validation

| Item | Result |
| --- | --- |
| Unit tests | 50 / 50 |
| Description persistence | 24 / 24 |
| P2 / P3 contract | 27 / 27 |
| M2 / M4 / M7 / M11 | 35 / 35 |
| End to end | 19 / 19 |
| Contract (source / asar) | 50 / 50, 74 / 74 |
| Packaged UI (scroll / description / scrollbar) | 22 / 22, 24 / 24, 18 / 18 |
| About page | 17 / 17 |
| License (manifest / resources/LICENSE / zip) | 7 / 7 |

> The interface results come from DOM and computed-style reads, DevTools protocol
> measurements and pixel-level analysis of screenshots — not human eyeballing.

---

## Installation

- **Windows x64 installer**: `HyperDistribute Setup 1.0.2.exe`
- **Portable zip**: `HyperDistribute-1.0.2-win.zip`

You can also build from source:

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
> `node node_modules/electron/install.js`, `node node_modules/esbuild/install.js`,
> `node node_modules/vue-demi/scripts/postinstall.js`.

---

## Known limitations

- The installer is **unsigned**, so Windows reports an "unknown publisher".
- Only the Windows x64 build has been verified; the macOS DMG is configured but
  unverified.
- The copyright line in the repository root `LICENSE` is still the template
  placeholder `Copyright [yyyy] [name of copyright owner]`, pending the
  identification of the copyright holder.
- The license name shown in the interface is the SPDX identifier `Apache-2.0`;
  the full text is in `resources/LICENSE` inside the installation directory.

---

## Sponsor

HyperDistribute is free and open source. If it saved you time or bandwidth, a
small donation helps keep it maintained.

**Ethereum (ETH)**

![Ethereum donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.2/donations/eth.jpg)

```
0x613ec1cF6988f6B7Cb358C5D8B17ee65316a7DF5
```

**Bitcoin (BTC)**

![Bitcoin donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.2/donations/btc.jpg)

```
bc1qsw8t3a9qccnelhgs58m7wl2zntxc2fy8haw5fz
```

---

## Commits in this release

Short hash, then the commit subject exactly as recorded in the repository:

```
ddb2941 release(v1.0.2): 版本号升到 1.0.2，更新 About 页的本次更新说明
be3cdf0 fix(license): 许可与仓库根 LICENSE 对齐为 Apache-2.0
8f0021f fix(about): 作者名改为 openroc
ebbc6e8 feat(v1.0.1): 固定框架窗口、频道描述与分组、About 页面与滚动条美化
420e9cb docs(sync): 把 config:get/config:set 的说明改成与现状一致
bf133fa fix(m2,m7,m11): close the three gaps the review found
fd5d869 fix(m2,m4,m7,m11): check the ipc sender, survive a failing shutdown, stop the double confirmation and resolve the real path before a delete
93f94c8 refactor(ipc): use the shared channel constant for the peer event
7963ae5 fix(p2,p3): stop the UI freeze, close the swarm leak, fix the peer count and converge the IPC contract
848e272 fix(p0,p1): close path escape, prune, delete, start race and leave defects
6a5efb6 fix(restore): check the channel state again when the restore starts
175208b fix(restore): report a drive that cannot be read
12e71ed feat(reader): add a restore-from-drive button to the channel info
cc3c2ab docs(release): soften installer wording in v1.0.0 notes
88b91e5 docs(release): add v1.0.0 release notes
```

---

Apache-2.0
