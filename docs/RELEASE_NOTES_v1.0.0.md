# HyperDistribute v1.0.0

**First stable release.** HyperDistribute turns any folder into a versioned,
shareable **channel**. One machine publishes (the *writer*), other machines
subscribe (the *readers*), and files propagate automatically over a
NAT-traversing peer-to-peer network — no central server, no cloud account, no
manual uploads.

- Tag: `v1.0.0`
- License: Apache-2.0

---

## Highlights

- **One engine, two front ends** — the terminal UI and the Electron desktop app
  share `ChannelService` verbatim, so both drive the exact same channel logic.
- **P2P channels with no infrastructure** — every channel is a Hyperdrive with
  its own encryption key; the channel ID *is* the key, so sharing a channel is
  as simple as sharing a string. Peers find each other over the Hyperswarm DHT
  and relays.
- **New application icon** — a custom icon is now generated programmatically
  and applied to the window, the taskbar, the favicon and the in-app header.
- **Redesigned desktop UI** — statistics strip, channel card grid, full-screen
  channel info view with a tree control, and a working dark theme.
- **Resumable sessions** — channels that were running when the app closed are
  restarted automatically on the next launch, writers *and* readers.

---

## Screenshots

**Writer** — the machine that publishes the channel:

![HyperDistribute desktop app in writer mode — a running channel with the WRITER role, mirrored size, drive version, peer count and per-channel actions](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.0/screenshots/hd-main-writer.jpg)

**Reader** — a machine subscribed to the same channel:

![HyperDistribute desktop app in reader mode — a running channel with the READER role, the same mirrored size and drive version, and its own local sync folder](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.0/screenshots/hd-main-reader.jpg)

---

## What is in this release

### Core engine (`hyperdistribute/backend`)

- **Folder mirroring, not single files** — whole directory trees, including
  subdirectories, are replicated. A writer watches its folder with `chokidar`
  and mirrors changes *into* the drive; deletions are pruned from the drive so
  they reach readers too.
- **Manifest-based deletion on the reader side** — a per-channel manifest
  records which files were mirrored, so a file deleted in the drive is deleted
  locally as well, and only that file — never unrelated content the user
  dropped into the folder.
- **Join any channel by ID** — a reader only needs the 64-character hex drive
  key; unknown keys are registered as reader channels automatically.
- **Versioned storage** — every change is an immutable Hypercore append, so
  history is preserved and readers can catch up incrementally.
- **Live status** — role, state, size, drive version, peer count and uptime
  refresh every 5 seconds and are pushed to the UI. Folder sizes are measured
  in the background, so a large folder never blocks the UI.
- **Correct lifecycle and resource handling** — the storage lock is no longer
  mistaken for data corruption (the lock file and the data are preserved and
  the error is reported truthfully), failed joins release the corestore and
  swarm handles, and the mirror iterator is re-created per sync instead of
  reusing an exhausted one.
- **Atomic, non-destructive configuration** — a corrupted `config.json` is
  renamed to `config.json.broken-<timestamp>` instead of being overwritten, and
  writes go through a temp file plus rename.

### Desktop app (`hyperdistribute/desktop`)

- **Redesigned home screen** — a statistics strip (channels / running / writers /
  readers) above a grid of channel cards.
- **Full-screen channel info** — file counts are shown in a tree control,
  counts are cached per drive version, and the drive scan distinguishes local
  files from drive entries. Unknown ownership is reported as `unknown`.
- **Working dark theme** — Bootstrap dark variables are enabled, so badges and
  outline buttons keep sufficient contrast on the dark background.
- **Clearer destructive actions** — deleting a channel explains that folder
  contents are removed as well, and distinguishes "contents cleared" from an
  empty leftover directory.
- **Offline-friendly** — Bootstrap is bundled locally, no CDN involved.

### Application icon and packaging

- **Programmatic icon pipeline** — `scripts/generate-icons.js` writes
  `build/icon.png` (512×512), `icon.ico` (16–256 px) and `icon.icns` from a
  single source of truth; no binary assets are checked in.
- **Icon applied everywhere** — the Electron window, the Windows taskbar
  (`AppUserModelID`), the HTML favicon and the in-app header brand mark.
- **Reproducible builds** — `predev`, `predev:electron` and `prebuild:electron`
  regenerate the icons automatically, so a fresh clone always builds.
- **Packaging chain works end to end** — the backend and shared sources are
  vendored into the app at build time, `loadFile` no longer escapes the ASAR
  archive, and the electron-builder configuration produces a Windows installer.

### Terminal UI (`hyperdistribute/backend`)

- Channel table (name, role, status, size, version, peers, uptime), a live log
  panel and a command input.
- Commands: `create`, `join`, `start`, `stop`, `leave`, `delete`, `info`,
  `list`, `set-data-path`, `exit`.
- One-shot commands exit immediately; foreground channels shut down gracefully
  on `SIGINT`/`SIGTERM`.

### Docs

- `docs/ARCHITECTURE.md` and `docs/ARCHITECTURE.en.md` — module-by-module
  analysis, end-to-end flow diagrams, the IPC contract, data layout, the
  packaging chain and a complete list of known issues.
- The README was rewritten for this release, with the new writer/reader
  screenshots and a sponsor section.

---

## Getting started

### Prerequisites

- Node.js 20 or newer
- npm 10+
- For the desktop app: a desktop environment (Windows / macOS / Linux)

### Install and run

```bash
cd hyperdistribute
npm install

# terminal UI
cd backend && npm start

# desktop app
cd desktop && npm run dev
```

> npm 11 does not run install scripts by default. If the Electron binary or the
> esbuild/vue-demi postinstall steps are missing, run them manually:
> `node node_modules/electron/install.js`, `node node_modules/esbuild/install.js`,
> `node node_modules/vue-demi/scripts/postinstall.js`.

### Build a distributable

```bash
cd hyperdistribute/desktop
npm run prepare:backend   # vendor backend/shared sources → vendor/
npm run generate:icons    # build/icon.png, icon.ico, icon.icns
npm run build             # full package via electron-builder → dist_release/
```

---

## Known limitations

- Only the Windows unpacked build is verified. The NSIS installer and the macOS
  DMG are configured but unverified.
- The Windows installer is unsigned, so Windows reports an "unknown publisher".
- `log4js` is declared as a dependency but unused; logging goes through
  `console.log` and the TUI log panel.
- The `peer:connected` event is not consumed by the renderer, so peer arrivals
  have no UI feedback.
- `config:get` / `config:set` are whitelisted in the preload bridge but have no
  main-process handler. (They were never implemented; after v1.0.0 the dead
  channels were removed and the whitelist was consolidated into
  `shared/channels.json`.)
- The GUI's Join dialog requires a local folder, while the backend would happily
  generate a default `reader_*` folder.

---

## Sponsor

HyperDistribute is free and open source. If it saved you time or bandwidth, a
small donation helps keep it maintained.

**Ethereum (ETH)**

![Ethereum donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.0/donations/eth.jpg)

```
0x613ec1cF6988f6B7Cb358C5D8B17ee65316a7DF5
```

**Bitcoin (BTC)**

![Bitcoin donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.0/donations/btc.jpg)

```
bc1qsw8t3a9qccnelhgs58m7wl2zntxc2fy8haw5fz
```

---

## Commits in this release

Short hash, then the commit subject exactly as recorded in the repository:

```
a0cd8a4 docs(readme): 更新界面截图并新增 ETH/BTC 赞助收款码
83b3d35 feat(desktop): 应用图标与品牌视觉（窗口/任务栏图标、favicon、导航栏品牌图）
e59f4f9 fix(desktop): 补齐暗色主题下对比度不足的徽标与描边按钮
6e88286 fix(desktop): 启用 Bootstrap 暗色主题变量，修复深色背景下深色文字
19a52d5 feat(desktop): 首页改为统计条 + 频道卡片网格
e032dab feat(desktop): Channel Info 改用主页暗色主题并重做全屏布局
637e80d fix(desktop): 目录删除提示区分“内容被清除”与空目录残留
b7545fd fix(desktop): 删除目录时说明会连带删除目录内容，并清理过时的重命名注释
2a39f63 feat(desktop): Channel Info 改为全屏并用树形控件展示文件计数，移除重命名入口
c3df90e fix(desktop): Channel Info 弹窗按 drive 版本缓存扫描，未知归属显示 unknown
5306bec feat(desktop): 重做 Channel Info 弹窗并补齐频道信息契约
21ed905 feat(hyperdistribute): 修复 C1-C6 / H1-H9 / M1-M8 / Low，打通桌面端打包链路
49a5079 Initial commit
```

---

Apache-2.0
