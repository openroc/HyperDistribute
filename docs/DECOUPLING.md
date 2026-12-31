# HyperDistribute — 核心模块依赖关系与解耦设计

> 本文记录 2026-12-31 一次「梳理依赖关系 + 分层解耦」的重构结果。
> 文中每条依赖都来自源文件的实际 `require` / `import` 扫描，行数为重构后实测值。

---

## 1. 总体分层

HyperDistribute 由三块组成，通过 `shared/` 这一个契约层连接：

```
┌────────────────────────── 桌面端 (Electron) ──────────────────────────┐
│                                                                      │
│  渲染层 (renderer/)                  主进程 (electron/main/)           │
│  ┌────────────────────┐              ┌──────────────────────────┐    │
│  │ views/Channels.vue │              │ electron.js  生命周期    │    │
│  │   ├ ChannelCard    │              │   ├ app-paths.js  路径   │    │
│  │   ├ ChannelInfo…   │              │   ├ trust.js     信任    │    │
│  │   ├ ChannelHistory…│              │   └ ipc-handlers.js IPC  │    │
│  │   ├ ChannelEdit…   │              │        └ ipc-validation  │    │
│  │   └ ChannelForm…   │              │              │            │    │
│  │        ↓ store     │              │       ┌──────▼──────┐     │    │
│  │  store/channel.ts  │              │       │ChannelService│     │    │
│  │        ↓ lib/api   │              │       └──────┬──────┘     │    │
│  └────────┬───────────┘              └──────────────┼────────────┘    │
└───────────┼──────────────────────────────────────────┼───────────────┘
            │                                          │
┌───────────▼──────────────────────────────────────────▼───────────────┐
│  shared/channels.json  +  shared/index.js   ← 唯一跨端契约            │
└───────────┬───────────────────────────────────────────────────────────┘
            │
┌───────────▼───────────────────────────────────────────────────────────┐
│  后端 (backend/src/)                                                 │
│  main.cjs ──▶ lib/screen.js ──▶ lib/format.js                        │
│      │                                                               │
│      └──▶ lib/channel.js ──▶ lib/paths.js                             │
│               │            ├─▶ lib/validate.js                        │
│               │            └─▶ lib/history.js                         │
│               └────────▶ lib/config.js                               │
└───────────────────────────────────────────────────────────────────────┘
```

依赖方向始终是**上层 → 下层**，同层之间没有环。唯一的跨端耦合点是 `shared/channels.json`（IPC 通道名白名单）与 `shared/index.js`（角色/状态枚举）。

---

## 2. 解耦前的问题

| 文件 | 解耦前 | 症状 |
|---|---|---|
| `backend/src/lib/channel.js` | 3031 行 | 路径安全、频道名校验、版本历史、格式化、drive 生命周期、事件发射全塞在一个类里；改一条历史逻辑要通读 3000 行 |
| `backend/src/lib/screen.js` | 973 行 | 27 个纯格式化函数混在 TUI 渲染代码中，`main.cjs` 一 require 就连带拉起 blessed |
| `desktop/src/electron/main/electron.js` | 589 行 | 生命周期、窗口、信任判定、IPC 注册、路径解析、参数校验全部内联 |
| `desktop/src/renderer/views/Channels.vue` | 2280 行 | 5 个弹窗 + 卡片列表 + 全局状态挤在单文件，模板与脚本互相踩 |

---

## 3. 解耦原则

1. **纯函数优先**——能变成无副作用纯函数的，一律搬到独立模块（format / validate / paths）。
2. **门面签名不变**——`ChannelService` 的公开方法签名一字不改，拆分后仍由类上的同名方法转发，调用方零感知。
3. **拆分后模块内相互调用必须仍经由 `svc._method()`**——直接直调模块函数会破坏「实例级方法替换」语义（探针 probe27 覆盖这条）。
4. **主进程拆分用参数注入**——新模块不自己 `require('electron')` 取全局状态，依赖由调用方传入。
5. **渲染层状态跟着组件走**——每个子组件自持状态，对外只暴露 `open()` / `openRename()`，父视图只做编排。

---

## 4. 已落地的四个阶段

### Stage 1 — `backend/src/lib/format.js`（401 行，LF）

- 迁出 27 个纯格式化符号（`formatChannelInfo` / `formatRuntimeInfo` / 体积、时间等）。
- `screen.js` 973 → **641 行**，保留全部导出名的重导出，旧 import 路径照常可用。
- `main.cjs` 改为**惰性 require** `screen.js`：`require(main.cjs)` 后 blessed 加载数为 **0**（CLI 不进 TUI 时不加载 blessed）。

### Stage 2 — `backend/src/lib/paths.js`（166 行）+ `validate.js`（67 行）

- `paths.js`：`isPathInside` / `splitKeySegments` / `resolveKeyInside` / `resolveLinkInside` / `realPathOrSelf` / `guardLocalDrive`。路径安全规则从此只有一个出处。
- `validate.js`：`MAX_CHANNEL_DESCRIPTION_LENGTH`(500) / `RESERVED_CHANNEL_NAMES` / `validateChannelName` / `normalizeChannelDescription`。
- `channel.js` 3031 → **2839 行**。

### Stage 3 — `backend/src/lib/history.js`（594 行，LF）

- 迁出 13 个函数：`versionFileMap` / `safeBlobsLength` / `restoreLocalFolder` / `repairMarkerPath` / `hasRepairMarker` / `writeRepairMarker` / `setRepairState` / `localFileNames` / `normalizeVersionLimit` / `normalizeVersion` / `getChannelVersions` / `previewChannelTruncate` / `truncateChannel`。
- `DEFAULT_VERSION_HISTORY_LIMIT` / `MAX_VERSION_HISTORY_LIMIT` 随之搬走。
- `channel.js` 保留 **12 个同名门面方法**（`channel.js:1909-1920`），每个一行转发：

  ```js
  async getChannelVersions(id, options = {}) { return getChannelVersions(this, id, options); }
  async truncateChannel(id, version) { return truncateChannel(this, id, version); }
  _setRepairState(id, needsRepair) { return setRepairState(this, id, needsRepair); }
  ```

- `channel.js` 2839 → **2296 行**。

### Stage 4a — 桌面端主进程模块化

| 新文件 | 行数 | 职责 |
|---|---|---|
| `electron/main/app-paths.js` | 97 | `ensureHomeSkeleton` / `resolveAppIconPath` / `readAppManifest` / `resolveChannelServicePath`，无副作用 |
| `electron/main/ipc-validation.js` | 67 | `MAX_FILE_CONTENT_BYTES` / `MAX_CHANNEL_DESCRIPTION_LENGTH` / `isValidFileContent` / `validateChannelDescription` / `validateChannelVersion` / `validateChannelPayload` |
| `electron/main/ipc-handlers.js` | 368 | `setupIpcHandlers({ getMainWindow, isTrustedIpcSender, channelServicePath })`，持有 ChannelService 与 `closeService` |
| `electron/main/electron.js` | 139（原 589） | 只剩应用生命周期、窗口创建、信任判定与装配 |

关键点：`mainWindow` 改为通过 `getMainWindow()` 取用（避免模块间直接持有窗口引用）；`channelServicePath` 走动态 `require(c)`，保留打包后按运行时路径加载后端的能力。

### Stage 4b — 渲染层组件化

| 文件 | 行数 | 职责 |
|---|---|---|
| `renderer/lib/format.ts` | 39 | `formatSize` / `formatBytes` / `formatUptime` / `MAX_DESCRIPTION_LENGTH` |
| `renderer/lib/channelStatus.ts` | 89 | `statusClass` / `statusPillClass` / `discoveredCount` / `discoveryLabel` / `discoveryNote` |
| `renderer/lib/feedback.ts` | 191 | `showToast` / `errorText` / `escapeHtml` / `copyToClipboard` / `confirmAction` / `showModalWhenReady` + **模块级 `openConfirmDialogs` ref** |
| `components/ChannelCard.vue` | 366 | 单张频道卡片，9 个 emit |
| `components/ChannelHistoryModal.vue` | 347 | 版本历史 + 回滚，`defineExpose({ open })` |
| `components/ChannelInfoModal.vue` | 744 | 信息弹窗 + 两棵文件树 + 恢复/删除 |
| `components/ChannelFormModals.vue` | 157 | 创建 / 加入两个弹窗 |
| `components/ChannelEditModals.vue` | 193 | 描述与改名编辑器，`defineExpose({ openDescription, openRename })` |
| `views/Channels.vue` | 422（原 2280） | 页面骨架、统计、分组、四个弹窗的编排 |

`confirmDialogOpen` 之所以做成模块级 `ref` 而非组件内变量：恢复按钮的禁用态需要**跨组件**感知（父视图的离开确认框 + Info 弹窗内的恢复确认框），组件隔离后实例变量互相看不见。

---

## 5. 换行符与编码约定（本项目实测）

| 文件 | 换行符 |
|---|---|
| `backend/src/lib/channel.js` | CRLF（历史文件，保持） |
| `backend/src/lib/screen.js` / `config.js` / `main.cjs` | LF |
| `desktop/src/electron/main/electron.js` / `*.ts` / `*.vue` | LF |
| 本次全部新建文件（`format.js` `paths.js` `validate.js` `history.js` `app-paths.js` `ipc-handlers.js` `ipc-validation.js` 及渲染层 `lib/` `components/` `types/`） | LF |

---

## 6. 验证方式

| 手段 | 命令 | 结果 |
|---|---|---|
| 语法 | `node --check <file>` | 11 个改动文件全部 OK |
| 纯函数拆分 | `format-split-probe25.js` | 62/62 PASS |
| 路径/校验拆分 | `pure-split-probe26.js` | 44/44 PASS |
| 历史拆分（含门面语义） | `history-split-probe27.js` | 97/97 PASS |
| 裁剪端到端 | `truncate-e2e-probe19.js` | ALL CHECKS PASSED |
| 裁剪失败路径 | `truncate-fail-probe21.js` | ALL CHECKS PASSED |
| 修复态 | `truncate-repair-probe23.js` | ALL CHECKS PASSED |
| 截断判据 | `truncate-judge-probe24.js` | ALL CHECKS PASSED |
| 删除路径安全 | `truncate-delete-probe22.js` | ALL CHECKS PASSED |
| 并发竞态 | `truncate-race-probe20.js` | ALL CHECKS PASSED |
| TUI 裁剪 | `tui-truncate-check.js` | 15/15 PASS |
| TUI 整体 | `tui-check.js` | 59/59 PASS |
| P2/P3 契约 | `p2p3-check.js` | 27/27 PASS |
| 源码/产物契约 | `contract-check.js` | 49/49 PASS |
| 类型检查 | `npx vue-tsc --noEmit -p tsconfig.json` | 0 错误 |
| 构建 | `npx vite build` | renderer 121 modules / main 7 modules / preload 2 modules，exit 0 |

> 探针脚本全部放在仓库外 `H:\MovedFolders\.minimax\tmp\hd-fix\`，不污染仓库。

### 独立复核（verifier，只读静态）

对「拆分后是否绕过门面直调模块函数」这一最高风险项做了独立复核，结论 **PASS**：

- `history.js` 的 13 个导出函数在正文里**只以 `svc.xxx` / `svc._xxx` 形式**出现，无任何裸同名直接调用（`history.js:151,161,200,223,281,291,346,360,361,387,435,446,486,513,517,528,561`）。
- 被调用的门面在 `channel.js:1909-1921` 全部存在，实例级方法替换仍可被拦截。

其余 5 项（引用完整性无重复实现、ChannelService 单实例与退出路径、模板 id 与 `data-bs-target` 对应、确认对话框共享计数、bootstrap 类型声明）由本次会话直接核对源码确认，均无问题。

---

## 7. 已知遗留

1. **GUI 实机交互未验证**。Stage4b 把 5 段模板搬进子组件，DOM id（`createModal` / `joinModal` / `descModal` / `renameModal` / `historyModal` / `infoModal`）与 Bootstrap `data-bs-target` 的对应关系只能靠实机点击确认。
2. **`showModalWhenReady` 的时序**。子组件 `modalEl` ref 尚未挂载时 `open()` 直接 return，理论上存在首帧丢失的可能，需要实机验证。
3. **`ChannelInfoModal` 的 `hidden.bs.modal` 监听**。原来在父组件 `onMounted` 里 `document.getElementById('infoModal')` 挂监听，搬进组件后改为 `watch(modalElRef, ...)`，存在事件漏挂的可能。
4. **`contract-check.js` 属于静态 grep 断言**，对新布局的断言已同步更新，但源码级断言无法替代实机行为验证。
