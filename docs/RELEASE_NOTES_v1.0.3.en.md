# HyperDistribute v1.0.3

**This release gives the desktop app a single colour palette and a real
language switch, makes the terminal UI match the desktop feature set, and
turns the peer-discovery problem into something you can see and something that
heals itself.** The core engine is split into layers along its dependency
direction, and a rollback to an earlier version of a channel is available from
the interface.

- Tag: `v1.0.3`
- License: Apache-2.0
- Previous release: v1.0.2

---

## Highlights

### One palette, one accent

- The interface used to mix blue, teal, green, amber, yellow and red on one
  screen. A new `styles/theme.css` collects every colour of the app in one
  place and reduces it to **one neutral gray scale**, **one accent colour**
  (a calm blue) for the things that lead somewhere — the primary button, the
  current navigation entry, the logo — and **three muted semantic colours**
  (green = running, amber = attention, red = error).
- Everything that is only a label, a counter or a badge uses the gray scale,
  so the colours that remain actually mean something. The `info` hue was
  folded into the neutral gray on purpose: the app has no area that would
  need a second blue, and the accent already covers it.
- The scattered colour overrides in `index.html` are gone, and the components
  no longer hard-code colour values — they read tokens.

### English and 简体中文

- A small own i18n base (`lib/i18n.ts`) with two flat dictionaries —
  `en` and `zh-CN`, 255 keys each — instead of a new dependency. A key that is
  missing in the current language falls back to English and then to the key
  itself, so a missing text is visible but never breaks a page.
- A new **Settings** page (`/settings`) with a language selector. The choice
  is remembered in the local storage of the renderer; the first start follows
  the language of the system.
- Every string of the renderer and of the shared modules now goes through
  `t()`. The difference between the two languages in the punctuation between
  sentences is handled by `joinSentences()`, so the callers do not have to
  know about it.

### Channels can be renamed, and rolled back

- **Rename** — the channel card gets a pencil button and a rename dialog; the
  TUI gets a `set-name` command. A rename changes the **display label only**:
  the channel ID, the storage and the local data folder stay exactly where
  they are, and no data is moved. The duplicate check ignores case, and a
  failure to write the configuration rolls the name back in both the instance
  and the configuration. The default folder of a new channel avoids a folder
  that another channel already occupies.
- **Version history and rollback** — every change of the file list of a
  channel is a version of its drive, and a version can be rolled back. A
  rollback is a truncate: everything that was written after the target version
  is removed, it applies to **all peers**, and it cannot be undone.
  The order is fixed — pause the writer sync, wait for the syncs in flight,
  roll the local folder back, truncate the drive, stop and start the channel
  to release the disk, restore the peers — the local rollback has to happen
  before the truncation, and the only accepted proof that the truncation
  succeeded is `drive.version === target`.

### Peer discovery you can see, and that heals itself

- A channel that stays on `Peers 0` after a cross-machine join was neither
  visible nor self-healing. Both are fixed:
  - the status snapshot gained `peersDiscovered`, `discovery`,
    `discoveryError` and `discoveryRefreshes`; the startup uses one uniform
    30 s timeout (a DHT that does not answer still leaves the channel
    `running`, the query is recorded as `timeout`, and a late answer is
    checked against the `runToken` before it is used);
  - a running channel with no connection is re-queried against the DHT every
    60 s, with the backoff growing from 60 s to 10 min;
  - the channel card shows a discovery hint while the channel runs without a
    peer, and the info dialog shows the **Discovered** and **Discovery**
    metrics.
- Measured on two physical machines (Windows ↔ macOS, same subnet): the
  watchdog shortened the wait for "the other side is found again" from
  **11 min 26 s to 2 min 00 s**.

### A daemon mode for the backend

- `node src/main.cjs --daemon` (equivalently `npm run daemon`) starts a
  resident process **without a screen**: it restores the channels that were
  running when the device was left (`wasRunning` in the configuration) and
  keeps them running. Channels that were stopped are not started.
- The restore is left to `ChannelService.initialize()`, so the daemon does not
  start them a second time.
- Every log line — including the messages of the service itself — carries a
  `[YYYY-MM-DD HH:mm:ss]` prefix; a banner at the start reports the number of
  channels, running and stopped, and the status summary is only written when
  it changes.
- `SIGINT` / `SIGTERM` close the service first (`wasRunning` is recorded, the
  storage lock is released), the output is flushed and the process ends with
  the exit code 0. The handler is registered before `initialize()`, so a
  daemon that is stopped during its own start still exits cleanly; the close
  has a 15 s timeout. `--screen` and `--daemon` are mutually exclusive and
  are rejected before the service starts.

### The terminal UI matches the desktop app

- The TUI was rebuilt for the desktop feature set: `getRuntimeInfo()` and the
  status snapshot are the single source of truth, the thin `channelInfo()`
  wrapper gave way to `getChannelInfo()`, the layout is absolute by terminal
  size, there is a statistics bar on top, the table is grouped by role, the
  formatting matches the desktop (size, uptime, version and peers as an em
  dash), and the local and drive listings, the `restore`, `delete`, `open` and
  `about` commands came along. `--desc`, `--folder` and `--filter` are parsed
  by one `parseCommandArgs`.
- **The mouse wheel works** in both panels now. The channel table scrolls by
  three rows per notch and shows the visible range in its border title
  (`Channels 1-20/30`); the log panel does the same (`Logs 10-18/21`). Both
  panels are `interactive: false` lists, so blessed never handled the wheel
  for them — the screen listens for it and works out which panel the mouse is
  over. Scrolling up stops the log from pulling the view back to the bottom;
  scrolling back down resumes the follow.
- **Channel ids can be typed as a prefix.** A channel id is 64 hex
  characters, and nobody types that. Every command that takes an id matches
  the beginning of the local state snapshot: a full id matches exactly, a
  unique prefix is executed (always with the full id from the snapshot), and
  a prefix that matches nothing or more than one channel only lists the
  candidates (first 12 characters of the id, name and role) and asks for more
  characters. `join` is the exception — the channel is not known locally yet.
- **The TUI exits cleanly.** `exit`, `quit`, `q` and `Ctrl-C` used to end in a
  null-pointer crash: `runExit()` destroyed the screen synchronously while the
  submit callback of the input box was still running. The screen layer knows
  that it has been destroyed now, and a late log line, a late status or a
  late command no longer touches it.

### The core engine is split into layers

The modules were separated along their dependency direction. The public
signatures of `ChannelService` did not change — the facade methods stay on the
class — and the calls between the new modules still go through `svc._method()`,
so the semantics of replacing an instance method are preserved.

| New module | Content |
| --- | --- |
| `backend/src/lib/format.js` | 27 pure formatting functions |
| `backend/src/lib/paths.js` | `isPathInside` / `resolveKeyInside` / `resolveLinkInside` / `guardLocalDrive` — the path safety rules now have one source |
| `backend/src/lib/validate.js` | validation of the channel name and the description |
| `backend/src/lib/history.js` | version history, preview, truncation and the repair state |
| `desktop/…/main/app-paths.js` | paths and the manifest of the app |
| `desktop/…/main/ipc-handlers.js` | the IPC handlers |
| `desktop/…/main/ipc-validation.js` | validation of the IPC payloads |
| `desktop/…/renderer/lib/*` | `format.ts` / `channelStatus.ts` / `feedback.ts` |
| `desktop/…/renderer/components/*` | `ChannelCard` / `ChannelInfoModal` / `ChannelHistoryModal` / `ChannelFormModals` / `ChannelEditModals` |

The renderer view `Channels.vue` went from 2280 lines to 422, and the Electron
main process `electron.js` from 589 lines to 139. The CLI does not load
blessed any more unless the TUI is actually started.

---

## Screenshots

**Desktop** — the channel list of a device that runs both roles, three
**writer** channels and three **reader** channels, grouped by role:

![HyperDistribute desktop app — the channel list with a summary bar (channels / running / writers / readers) and channels grouped by role, showing three WRITER channels and three READER channels with mirrored size, drive version, peer count, uptime, local folder path and per-channel actions](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.3/screenshots/hd-main-multi-channels.jpg)

**Terminal** — the TUI with the statistics bar, the role-grouped channel table
and the log panel:

![HyperDistribute terminal UI — an overview bar (channels / running / writers / readers) on top, the channel table below it grouped by role with three running writer channels and one running reader channel (name, role, status, size, drive version, peer count, uptime, description), the live log panel underneath, and the command input at the bottom](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.3/screenshots/hd-tui.jpg)

---

## Validation

| Item | Result |
| --- | --- |
| Pure functions split | 62 / 62 |
| Paths and validation split | 44 / 44 |
| History split (including the facade semantics) | 97 / 97 |
| Truncate, end to end | all checks passed |
| Truncate, failure path | all checks passed |
| Truncate, repair state | all checks passed |
| Truncate, verdict (`drive.version === target`) | all checks passed |
| Truncate, delete path safety | all checks passed |
| Truncate, concurrency race | all checks passed |
| TUI truncate | 15 / 15 |
| TUI overall | 59 / 59 |
| TUI exit (exit command, `Ctrl-C`, late log / status / command) | 17 assertions |
| Daemon (isolated profile) | 23 / 23, full chain regression 24 steps, all exit 0 |
| P2 / P3 contract | 27 / 27 |
| Contract (source / artifact) | 49 / 49 |
| Type check | `vue-tsc --noEmit` — 0 errors |
| Build | `vite build` — exit 0 |

> The interface results come from DOM and computed-style reads, DevTools
> protocol measurements and pixel-level analysis of screenshots — not human
> eyeballing. The numbers above are the ones recorded in `docs/DECOUPLING.md`
> and in the commit messages of this release.

---

## Installation

- **Windows x64 installer**: `HyperDistribute Setup 1.0.3.exe`
- **Portable zip**: `HyperDistribute-1.0.3-win.zip`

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
  unverified, and the macOS-specific behaviour (keep the service alive on
  close, rebuild the handlers on revive) was reviewed at the code level only.
- The copyright line in the repository root `LICENSE` is still the template
  placeholder `Copyright [yyyy] [name of copyright owner]`, pending the
  identification of the copyright holder.
- The license name shown in the interface is the SPDX identifier `Apache-2.0`;
  the full text is in `resources/LICENSE` inside the installation directory.
- `log4js` is declared but unused; `peer:connected` is not consumed by the
  renderer, so peer arrivals have no UI feedback; the renderer cannot read or
  write `config.json` over IPC.
- **The GUI was not exercised on real hardware after the component split.**
  The five modals moved into child components, so the DOM ids and the
  Bootstrap `data-bs-target` attributes can only be confirmed by clicking
  through the app; the same applies to the timing of `showModalWhenReady()` and
  to the `hidden.bs.modal` listener of the info dialog. `contract-check.js` is
  a set of static assertions and cannot replace that.

---

## Documentation

- `docs/DECOUPLING.md` — the dependency graph before and after the split, the
  four stages, the design rules, the line-ending conventions and the full
  regression table.
- `docs/CODE_REVIEW.md` — the code review of the project.
- `docs/ARCHITECTURE.md` and `docs/ARCHITECTURE.en.md` — the module
  documentation, the discovery semantics, the startup timeout and the
  watchdog.

---

## Sponsor

HyperDistribute is free and open source. If it saved you time or bandwidth, a
small donation helps keep it maintained.

**Ethereum (ETH)**

![Ethereum donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.3/donations/eth.jpg)

```
0x613ec1cF6988f6B7Cb358C5D8B17ee65316a7DF5
```

**Bitcoin (BTC)**

![Bitcoin donation QR code](https://raw.githubusercontent.com/openroc/HyperDistribute/v1.0.3/donations/btc.jpg)

```
bc1qsw8t3a9qccnelhgs58m7wl2zntxc2fy8haw5fz
```

---

## Commits in this release

Short hash, then the commit subject exactly as recorded in the repository:

```
03788c8 docs: 用新配色版本的主窗口截图替换 README 图片
b368376 style: 收敛桌面端界面配色为灰阶加单一强调蓝
3881b14 feat: 桌面端支持中英文切换并新增设置页面
a61a11a docs: 补充核心模块依赖关系与解耦设计文档
e477642 feat: 支持频道版本历史与回滚，并拆分核心模块
01b30cb feat: 支持修改频道名称
9c36106 feat: 暴露 DHT 发现状态并为 0 peer 频道加看门狗
8115eac feat(backend): CLI 支持 --daemon 无屏常驻模式
f6eea49 feat(backend): TUI 频道表格支持鼠标滚动
ea795a4 fix(backend): 修复 TUI 退出时的空指针崩溃
ac47a14 docs: 补充 TUI 架构说明并在 README 加入 TUI 截图
8925673 feat(backend): TUI 命令支持用频道 id 的开头快速匹配
7519c69 feat(backend): TUI 日志面板支持鼠标滚动
a0bc788 fix(backend): repair the TUI after the desktop-alignment round
cf31ea1 feat(backend): align the TUI with the desktop features
576b2c2 docs: 移除过时的界面截图
2564505 docs(readme): 用多频道分组截图替换旧的 writer/reader 两张截图
f4e0449 docs(release): add the English v1.0.2 release notes
9f6d765 docs(release): add v1.0.2 release notes
```

---

Apache-2.0
