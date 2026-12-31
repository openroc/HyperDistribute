# HyperDistribute 深度代码评审

| 项目 | 内容 |
| --- | --- |
| 评审对象 | 当前工作树（基于 `master` @ `9c36106` `feat: 暴露 DHT 发现状态并为 0 peer 频道加看门狗`，含 7 个未提交文件的改动，如 `setChannelName` 重命名功能）；行号均对应当前工作树文件 |
| 评审日期 | 2026-12-29 |
| 评审范围 | 生产源码：`hyperdistribute/backend/src/**`、`hyperdistribute/shared/**`、`hyperdistribute/desktop/src/**`、`hyperdistribute/desktop/scripts/**`、各 `package.json`、README/现有架构文档交叉核对。排除 `node_modules/`、`dist/`、`dist-electron/`、`dist_release/`、`desktop/vendor/`（生成物）。 |
| 评审方法 | 逐行静态审阅；对 `hypercore` / `localdrive` / `mirror-drive` / `hyperswarm` 的关键依赖行为做了源码核对；对 JS/CJS 文件执行 `node --check`。 |
| 未执行 | 真实 P2P 网络联调、Electron GUI 实机测试、自动化测试（仓库当前没有测试套件）。 |

---

## 1. 总体结论

这是一个架构边界清晰、注释充分的项目：`ChannelService` 作为 TUI 与 Electron 共用的唯一业务引擎，IPC 通道名由 `shared/channels.json` 单点定义，配置写入采用临时文件 + 重命名，Electron 侧启用了 `contextIsolation`、发送方可信校验与路径边界检查，运行态也设计了 `runToken` 取消、启动/同步串行链、看门狗重发现等并发保护。

但深度审阅发现若干**会真实造成数据丢失或状态损坏的问题**，集中在「数据目录 / 本地目录 / 删除传播」这条主链路，以及启动失败与退出竞态上。现有 `docs/ARCHITECTURE.md` 第 8 节列出的 9 条已知问题之外，本次新增了多项 P0/P1 级发现。

### 严重级别统计

| 级别 | 数量 | 含义 |
| --- | ---: | --- |
| **P0** | 5 | 数据丢失、配置与存储不一致、破坏性操作竞态 |
| **P1** | 7 | 功能错误、资源泄漏、进程挂起、主进程阻塞 |
| **P2** | 8 | 安全边界不够严谨、前后端状态/校验不一致 |
| **P3** | 5 | 测试缺失、文档漂移、依赖与构建可维护性 |

### 最优先修复的 5 项

1. **F-01**：`setDataPath()` 不迁移既有频道路径，且 reader manifest 跟随 `dataPath` 漂移，导致删除传播失效。
2. **F-02**：`deleteChannel()` / `clearChannelData()` / `leaveChannelNow()` 不尊重“锁定存储绝不删除”的不变量，且吞掉 `rmSync` 错误。
3. **F-03**：本地目录允许指向 `dataPath` 或另一频道目录，`clearDirectoryContents()` 会连带删除其他频道的存储与 manifest。
4. **F-04**：`createChannel()` 同名静默替换 + 大小写敏感的重复检查，在 Windows 上可造成频道目录碰撞与配置丢失。
5. **F-05**：`_propagateRemoteDeletions()` 对 drive 中的显式目录条目执行递归删除，会删掉用户在该目录下自行放入的文件。

---

## 2. 架构与值得保留的设计

- **单一业务引擎**：`backend/src/lib/channel.js` 的 `ChannelService` 被 TUI/CLI 与 Electron 直接复用；`prepare-backend.js` 通过保持目录深度的 vendor 布局让 `require('../../../shared/index.js')` 在 asar 内继续成立。
- **IPC 契约单点化**：`shared/channels.json` 同时被主进程、preload、renderer 引入，避免通道名漂移；preload 使用 `contextBridge` 显式白名单，`trust.js` 校验 `event.sender` + `mainFrame` + 应用自身 URL。
- **配置安全**：损坏的 JSON 被重命名为 `config.json.broken-<ts>` 而非直接覆盖；`saveConfig()` 使用 `tmp + rename` 原子写入，且向调用方返回布尔值以区分“内存已改但磁盘未保存”。
- **并发保护**：`startChains` 串行化单频道启动，`writerChain` / `readerChain` 串行化同步，`runToken` 让启动中途的 stop 能中止旧 run。
- **Reader 删除传播**：通过 `<dataPath>/manifests/<channelId>.json` 记录“由 drive 镜像下来的文件”，避免把用户自己放进 reader 文件夹的文件误删（但实现有 F-05 的边界问题）。
- **TUI 健壮性**：`MainScreen` 单次创建 blessed screen、按终端尺寸自适应列宽与面板高度、退出时销毁 screen 归还终端、`Ctrl-C` 在确认弹窗期间仍可退出。

---

## 3. 详细发现

### P0 — 数据丢失 / 配置与存储不一致

#### F-01 `setDataPath()` 不改变既有频道的存储路径，却改变了 manifest 路径

- **位置**：`hyperdistribute/backend/src/lib/channel.js:352-358`、`1650-1652`；`hyperdistribute/backend/src/main.cjs:907-915`；`hyperdistribute/backend/src/lib/config.js:87-92`。
- **现象**：
  - `setDataPath()` 只更新 `this.cfg.data_path` 与 `this.dataPath`，并 `ensureDir(this.dataPath)`；`initialize()` 构造实例时直接使用 `info.storage` / `info.localDataFolder`（来自 `config.json` 的旧路径），因此**既有频道仍使用旧存储运行**。
  - 但 `_manifestPath(id)` 使用 `join(this.dataPath, 'manifests', ...)`，读取/写入的是**新数据目录**。
  - `main.cjs:907-915` 的注释声称 `--set-data-path` 在 `initialize()` 之前应用，可让“自动启动的频道使用命令给出的数据路径”；实际既有频道的 `storage` / `localDataFolder` 来自 config，不会随 `dataPath` 改变，因此该预期不成立。
- **影响**：切换数据路径后，已有 reader 的 manifest 变为空集，`_propagateRemoteDeletions()` 不再传播 drive 中的删除；同时在 `data_path` 下的 `manifests/` 生成与新存储不匹配的幽灵 manifest。配置文件显示新路径，实际存储仍在旧路径，排查成本很高。
- **建议**：manifest 改为存放在频道 `storage` 目录内（与核心存储同生命周期），或 `setDataPath()` 显式拒绝在存在频道时热切换 / 提供迁移流程；同步修正 `main.cjs` 与 README 的描述。

#### F-02 删除存储时忽略锁与错误，违反 README 的“locked storage never deleted”不变量

- **位置**：`hyperdistribute/backend/src/lib/channel.js:902-927`（`deleteChannel`）、`1708-1758`（`leaveChannelNow`）、`1762-1787`（`clearChannelData`）；`isStorageLockError()` 在 `270-273` 已存在但只用于启动失败分支；`README.md` Security notes。
- **现象**：
  - `deleteChannel()` 调用 `_stopChannelSafely(id)` 后没有 `_awaitStartChain(id)`，也没有检查 `isStorageLockError`；`fs.rmSync(storageFolder, ...)` 的错误被 `catch (_) {}` 完全吞掉，随后仍然 `delete this.cfg.channels[id]` 并 `saveConfig()`。
  - `leaveChannelNow(id, true)` 与 `clearChannelData()` 同样吞掉 `rmSync` 失败并日志化后继续，后者还在失败后 `ensureDir(inst.storage)` 并打印 `"Cleared storage"`，给用户成功假象。
  - `clearChannelData()` 甚至没有 `_stopChannelSafely()` 或 `_awaitStartChain()`，IPC `channel:clear` 可在频道运行期间直接删除正在被 Corestore 使用的目录。
- **影响**：在 Windows 上存储被锁定时 `rmSync` 会失败，但配置条目已删除 → **用户数据成为无法从 UI 访问的孤儿目录**；与 README 明确承诺的“锁定存储绝不删除、报错并保留配置”直接冲突。与启动中的 `startChannel` 并发时还会出现删除与打开存储交错的竞态窗口。
- **建议**：抽取统一的 `safeRemoveStorage(inst, { confirmUnlocked: true })`：先 `_awaitStartChain` → `_stopChannelSafely` → 检查 `isStorageLockError` / 锁文件 → `rmSync` 失败即向上返回错误并中止配置删除；`clearChannelData` 必须先停频道或拒绝运行中清理。

#### F-03 本地目录缺少重叠与独占校验，清理时可误删其他频道的数据

- **位置**：`hyperdistribute/backend/src/lib/channel.js:275-280`（`clearDirectoryContents`）、`817-835`（`createChannel`）、`1375-1390`（`_joinChannelNow`）、`1730`、`1782`。
- **现象**：
  - `createChannel` 与 `_joinChannelNow` 对**绝对** `localDataFolder` 不做任何边界检查（注释说是“用户显式选择”），也不检查是否与 `dataPath`、其他频道的 `storage` / `localDataFolder` 重叠。
  - `leaveChannelNow(id, true)` 与 `clearChannelData('local')` 直接调用 `clearDirectoryContents(inst.localDataFolder)` 删除其下全部内容。
- **复现场景**：把某频道本地目录设为 `~/.hyperdistribute/data`（或另一频道的本地目录），然后执行 Leave →「删除本地副本」或 `channel:clear`；`clearDirectoryContents` 会递归删除 `data/` 下所有 `storage_*` 与 `manifests/`，即**其他所有频道的存储与 manifest 一起被清空**。两个频道共用同一本地目录时也会互相清文件。
- **建议**：为所有频道维护“路径占用表”，拒绝本地目录等于/包含/被包含于 `dataPath`、任何其他频道 `storage` 或 `localDataFolder` 的设置；`clearDirectoryContents` 增加“根目录不得是 dataPath 或其祖先/自身”的硬断言。

#### F-04 `createChannel()` 同名替换静默且大小写敏感，Windows 下可碰撞

- **位置**：`hyperdistribute/backend/src/lib/channel.js:771-810`（`createChannel`）、`1856-1890`（`setChannelName` / `_findChannelByName`）。
- **现象**：
  - `setChannelName` 用 `_findChannelByName()` 做**不区分大小写**的重复检查；而 `createChannel` 用 `inst.name === channelName` 做**区分大小写**的比较。
  - 因此 Windows 上可以先建 `MyFiles` 再建 `myfiles`：两者在本地默认目录下分别得到 `data/MyFiles` 与 `data/myfiles`，实际是同一个文件夹；两个频道共享/互相覆盖本地文件。
  - 另外，同名 `createChannel` 会静默停止旧频道、从 `config.json` 删除旧条目并把旧 storage 重命名为 `<storage>.replaced-<ts>`；若重命名失败只打日志仍删除旧配置，旧数据变成无主孤儿。整个过程在 GUI 创建弹窗中没有任何二次确认。
- **建议**：统一用 `_findChannelByName` 做大小写不敏感检查；同名场景改为明确拒绝或在 GUI/TUI 增加强确认；重命名失败时中止创建，不要先删配置。

#### F-05 Reader 删除传播会递归删除 drive 中显式目录条目对应的整个本地目录

- **位置**：`hyperdistribute/backend/src/lib/channel.js:1597-1630`（`_propagateRemoteDeletions`）、`1637-1650`（`_listDrivePaths`）、`1665-1670`（`_writeManifest`）；依赖侧 `mirror-drive/index.js:338` 会为目录写入 `putEntry(key, { blob: null })`。
- **现象**：
  - `_listDrivePaths()` 收集 drive 的**所有 key**，不区分文件与目录；`_writeManifest()` 把这些 key（包括显式目录条目，如 `sub`）一并写入 manifest。
  - 当 writer 删除 `sub` 目录时，`sub` 目录条目与 `sub/a.txt` 等文件条目都从 drive 消失。`_propagateRemoteDeletions()` 遍历 `known`，命中 `sub` 后执行 `fs.rmSync(target, { recursive: true, force: true })`。
  - 结果：`sub/` 下用户自己放入、从未同步自 drive 的文件被一并删除，直接违背注释与 README 的“只删除镜像文件，绝不删除用户放入的无关内容”。
  - 同一函数对 `target` 只做词法 `isPathInside(localDataFolder, target)` 检查，未像 `deleteLocalFile()`（`2210-2250`）那样做 `realpathSync` 校验；若父目录是用户创建的指向外部的符号链接，`join(localFolder, 'link/outside.txt')` 能通过词法检查并被 `rmSync` 删除。
- **建议**：`_listDrivePaths()` 区分目录条目与文件条目：对文件条目仅 `lstat` 确认为普通文件后 `unlink`；对目录条目只尝试删除**空目录**（`rmdir`），绝不递归；删除前复用 `deleteLocalFile()` 的 `realpathSync` 边界校验和 symlink 拒绝逻辑。

---

### P1 — 功能错误 / 可靠性

#### F-06 CLI 启动/加入频道不检查返回值，失败后打印“is running”并永久挂起

- **位置**：`hyperdistribute/backend/src/main.cjs:937-965`。
- **现象**：`startChannel()` / `joinChannel()` 在存储锁定、key 无效等情况下返回 `false`，但 CLI 直接打印 `Channel ... is running. Press Ctrl+C to stop.` 并进入 `runUntilInterrupted()` 无限等待；`--create-channel` / `--delete-channel` / `--set-data-path` 也忽略 `{ ok: false, error }` 或 `false` 返回值，始终以退出码 0 结束。
- **影响**：脚本化/服务化使用场景下，启动失败被误报为成功，进程挂死且监控看不到错误。
- **建议**：检查每个命令的返回值；失败时输出错误并以非 0 退出码结束，不进入 `runUntilInterrupted()`。

#### F-07 `_runWriter()` 成功路径未释放 `findingPeers()` 计数

- **位置**：`hyperdistribute/backend/src/lib/channel.js:1099-1115`；对照 reader 的 `1211-1232`（`finally` 中调用 `doneFindingPeers()`）；依赖 `hypercore/index.js:706-720`。
- **现象**：`const doneFindingPeers = drive.findingPeers()` 递增 `corestore`/hypercore 的 `replicator.findingPeers`；writer 仅在 `swarm.flush()` 超时或抛错时调用 `doneFindingPeers()`，正常成功路径没有调用。
- **影响**：replicator 长期处于“仍在寻找 peers”状态；Hypercore 的默认 `wait` 读/更新会对远程块无限等待，且 `updateAll()` 不会被触发。writer 的 GUI 文件列表（`_scanDrive`）或 `drive.watch` 在需要等待peer的场景下可能挂住。
- **建议**：与 reader 对齐，把 `doneFindingPeers()` 放进 `try/finally`，确保任何退出路径都恰好调用一次。

#### F-08 TUI `start` 命令忽略失败结果；`runExit` 超时后强制退出可能未落盘

- **位置**：`hyperdistribute/backend/src/main.cjs:112-130`、`434-447`。
- **现象**：`await channelService.startChannel(id)` 返回 `false` 时仍打印 `Started the channel ...`；`runExit` 在 `close()` 超过 2 秒后 `process.exit(0)`，此时 corestore/mirror 可能尚未关闭。
- **影响**：用户误以为频道已运行；强退可能丢失 Hypercore 最后一批写入或留下锁文件，下次启动触发 `isStorageLockError`。
- **建议**：`start` 检查返回值；退出超时前先同步保存 `wasRunning` 并给出明确警告，或延长超时/等待核心资源关闭。

#### F-09 `close()` 与进行中的 `startChannel` 存在竞态；`joinChannel` 的 `startChains` 条目不清理

- **位置**：`hyperdistribute/backend/src/lib/channel.js:420-455`（`close`）、`930-950`（`startChannel` / `_awaitStartChain`）、`1348-1356`（`joinChannel`）。
- **现象**：
  - `close()` 直接遍历实例调用 `_stopChannelSafely()`，没有对每个 id `_awaitStartChain(id)`；daemon 的 stop handler 在 `initialize()`（含 `Promise.all(auto-start)`）期间就可能触发 shutdown。
  - `runToken` 能在大多数情况下中止旧 start，但 `close()` 末尾的 `this.instances.clear()` 与 `_startChannelNow` catch 分支里再次 `_stopChannelSafely(id)` 交错，清理与日志状态都不可靠。
  - `joinChannel` 写入 `startChains` 后没有像 `startChannel` 那样在 settled 后删除 Map 条目，每次 join 都会留下一个已完成的 Promise。
- **建议**：`close()` 先对全部 id 执行 `_awaitStartChain` 再统一 `_stopChannelSafely`；`joinChannel` 复用 `startChannel` 的 tracked-chain 清理逻辑。

#### F-10 看门狗串行刷新，单个慢查询阻塞其他频道

- **位置**：`hyperdistribute/backend/src/lib/channel.js:640-692`。
- **现象**：`_watchdogTick()` 在 `for (const [id, inst] of this.instances)` 中直接 `await this._refreshDiscovery(id, inst)`；一次 `session.refresh()` 慢或挂起会阻止后续所有频道被检查，且 `_refreshDiscovery` 抛错时外层 `catch` 直接结束本轮循环。
- **建议**：对每频道刷新加独立超时，并用 `Promise.allSettled` 并发执行；单频道异常不影响其他频道。

#### F-11 Electron 退出路径与启动失败处理不完备

- **位置**：`hyperdistribute/desktop/src/electron/main/electron.js:234-245`、`503-507`、`531-535`。
- **现象**：
  - `before-quit`：当 `closingPromise` 已存在时直接 `return`，未 `event.preventDefault()`；若此时 close 尚未完成（例如另一个退出路径并发触发），进程会提前退出而存储锁未释放。
  - `app.whenReady().then(async () => { await setupIpcHandlers(); createWindow(); ... })` 没有 catch：`ChannelService` 初始化或 require 失败时既不建窗口也不报错，用户看到“什么都没发生”。
  - `setLogger()` 在 `initialize()` 之后才调用，自动启动阶段的日志没有 `[ChannelService]` 前缀（daemon 路径则在之前）。
- **建议**：`before-quit` 始终在 `closingPromise` 未完成前 `preventDefault()`；`setupIpcHandlers` 失败时弹错误对话框或至少输出可诊断日志并退出；`setLogger` 提前到 `initialize()` 之前。

#### F-12 GUI 信息弹窗的同步目录遍历与重复大小扫描会阻塞主进程

- **位置**：`hyperdistribute/backend/src/lib/channel.js:2003-2050`（`_listChannelFiles`）、`540-580`（`_getCachedFolderSize` / `_measureFolderSize` / `_refreshFolderSize`）；`hyperdistribute/desktop/src/renderer/views/Channels.vue:1221-1230`（每 5 秒刷新）。
- **现象**：`_listChannelFiles()` 使用 `fs.readdirSync` + `fs.lstatSync` 同步递归遍历**整个**本地目录，先收集全部条目再 `slice(0, limit)`；info 弹窗每 5 秒调用一次。另一方面 `_measureFolderSize()` 不检查 `sizeRefreshInFlight`，与 `_refreshFolderSize()` 可能同时对同一目录发起重复全量扫描。
- **影响**：几万文件或深层目录时，Electron 主进程和 TUI 的事件循环被同步 I/O 阻塞，界面卡顿；`getChannelInfo` 的并发调用放大 I/O。
- **建议**：将 `_listChannelFiles` 改为异步迭代或复用缓存，并给遍历深度/条目上限加保护；`_measureFolderSize` 复用 `sizeRefreshInFlight` / `sizeCache` 去抖。

---

### P2 — 安全边界 / 前后端一致性

#### F-13 开发模式下 `isAppUrl()` 放行任意 localhost 端口

- **位置**：`hyperdistribute/desktop/src/electron/main/trust.js:18-30`；`electron.js:200-205`（`sandbox: false`）。
- **现象**：`isDev` 时只要协议是 `http:` 且主机为 `localhost` / `127.0.0.1` 即视为可信，不限端口与路径；`will-navigate` 也使用同一判定。
- **影响**：开发环境中任何本机进程提供的页面都可以被加载进主窗口，并通过 preload 白名单完整调用 `channel:*` IPC（创建/删除频道、删文件等）。`sandbox: false` 进一步放大了风险面。
- **建议**：dev 模式限定为 Vite 的固定 `http://localhost:5173`（含精确 origin 校验），并评估开启 `sandbox: true`。

#### F-14 `addFile()` 路径净化不完整，且绕过了 `guardLocalDrive`

- **位置**：`hyperdistribute/backend/src/lib/channel.js:2263-2315`。
- **现象**：净化逻辑只去掉开头分隔符与 `../` 片段：不拒绝 Windows 保留设备名（`CON`、`NUL`、`COM1`…）、控制字符或 NUL；`fs.writeFileSync(filePath, payload)` 直接写裸路径，未经过 `guardLocalDrive()` 的 `lstat`/符号链接保护，也未确保嵌套父目录存在。
- **建议**：复用与 `validateChannelName` / `resolveKeyInside` 一致的分段规范化与安全校验；写入前用 `lstat` 拒绝符号链接，必要时 `ensureDirInside`；Windows 下拒绝保留设备名。

#### F-15 `channel:clear` IPC 无 `clearType` 校验与二次确认

- **位置**：`hyperdistribute/desktop/src/electron/main/electron.js:401-407`；`shared/channels.json`。
- **现象**：主进程只校验 `id`，`clearType` 原样透传给 `clearChannelData()`；任何非 `'all' | 'storage' | 'local'` 的值静默无操作，而有效值可在频道运行期间直接删除存储/本地文件，且 renderer 目前并没有对应 UI 入口。
- **建议**：在 IPC 层白名单化 `clearType`；若暂不提供 UI，应从 `channels.json` 和 preload 白名单移除该破坏性通道，或至少强制先停频道并要求确认。

#### F-16 Info 弹窗并发刷新无请求序号，旧响应可能覆盖新状态

- **位置**：`hyperdistribute/desktop/src/renderer/views/Channels.vue:1164-1235`、`1257-1302`。
- **现象**：`showChannelInfo` 立即启动 5 秒定时器，同时 `loadChannelInfo` / `refreshChannelInfo` / `loadMoreFiles` / 删除后刷新都写同一个 `channelInfoData`，没有单调递增的请求 id 或取消令牌；慢请求返回会覆盖后续更新的结果。此外 `confirmDeleteFile` 错误信息用 `'Delete failed: ' + err` 而非 `errorText(err)`。
- **建议**：给 `loadChannelInfo` 加请求序号，只接受最新响应；统一使用 `errorText()`。

#### F-17 `fileTree.ts` 同路径目录/文件条目合并可能丢失子树

- **位置**：`hyperdistribute/desktop/src/renderer/lib/fileTree.ts:65-110`。
- **现象**：`ensureDir()` 遇到已有节点直接返回；若同一路径先作为文件出现、后作为目录条目出现，节点被改为 `isDir = true` 但已有 `size` 残留；反之若先目录后文件，文件分支执行 `node.isDir = false` 并丢弃其 `children`。`normalizePath()` 也不剔除 `..` 段。
- **建议**：冲突时按“目录优先于文件”稳定处理，清理冲突节点的 `size`/`children`，并对 `..` 段做防御性过滤。

#### F-18 Preload 白名单未区分请求通道与推送通道

- **位置**：`hyperdistribute/desktop/src/electron/preload/index.js:13-55`。
- **现象**：`validChannels = Object.values(IPC_CHANNELS)` 同时用于 `send`、`on`、`invoke`，其中包含 `channel:status`、`peer:connected` 这类 main→renderer 推送通道，以及 `app:quit` 这类敏感 invoke 通道。虽然对推送通道调用 `invoke` 会因无 handler 而拒绝，但白名单粒度不符合最小权限。
- **建议**：在 `channels.json`（或 preload）中拆分为 `invokeChannels` / `sendChannels` / `onChannels` 三组，分别校验。

#### F-19 配置对单条 channel 的字段缺乏校验

- **位置**：`hyperdistribute/backend/src/lib/config.js:25-62`；`hyperdistribute/backend/src/lib/channel.js:1035-1040`。
- **现象**：`loadConfig()` 只校验顶层 `channels` 是对象，不校验条目的 `key` / `storage` / `role` / `localDataFolder`。手工编辑或半损坏配置中若 `storage` 缺失，`new Corestore(undefined)` 会在进程 CWD 下打开/创建默认存储；`key` 非法会在 `Buffer.from(inst.key, 'hex')` 处产生不可预期行为。
- **影响**：坏配置可能导致在当前工作目录意外写入数据，或频道无法启动且错误难定位。
- **建议**：逐条校验并跳过/备份非法条目；`Corestore(inst.storage)` 前断言 `storage` 为绝对路径字符串。

#### F-20 TUI 文本与参数解析的边界问题

- **位置**：`hyperdistribute/backend/src/lib/screen.js:355`；`hyperdistribute/backend/src/main.cjs:190-220`、`614-628`。
- **现象**：`formatChannelInfo()` 在 drive 列表被截断时只输出 `only the first <已列出条数> entries are shown`，没有给出真实总数（local 分支有 `of <info.fileCount>`）；`set-name` 使用 `parseCommandArgs()` 后的 `positional.slice(1).join(' ')`，以 `--` 开头的名字会被当成选项而不是名称。
- **建议**：drive 截断提示补充 `info.driveFileCount`；`set-name` 对名称部分单独取原始 token（或支持 `--name` 形式）。

---

### P3 — 可维护性 / 测试 / 文档

#### F-21 仓库无测试，但注释宣称“covered by the unit tests”

- **位置**：`hyperdistribute/desktop/src/electron/main/trust.js:12`；`hyperdistribute/backend/src/lib/screen.js:483`（导出纯 helper 以便测试）；`git ls-files` 无任何 `test`/`spec` 文件，各 `package.json` 也无 `test` script。
- **影响**：本次发现的纯函数级问题（路径判定、参数解析、布局、信任 URL）本可由单测捕获；回归完全依赖手工操作。
- **建议**：至少为 `channel.js` 的路径/清单/删除传播逻辑、`trust.js`、`screen.js` 纯函数、`main.cjs` 参数解析建立 Node 内置 `node:test` 套件，并纳入 CI。

#### F-22 依赖重复声明且版本区间不一致，存在无用依赖

- **位置**：`hyperdistribute/backend/package.json`、`hyperdistribute/desktop/package.json`、`hyperdistribute/desktop/scripts/prepare-backend.js:100`（未使用的 `expected` 变量）。
- **现象**：`hyperswarm` 在 backend 为 `^4.11.7`、desktop 为 `^4.12.1`；两份包都声明了 P2P 依赖，vendor 代码实际使用 desktop 侧依赖，TUI 使用 backend 侧依赖，理论上可因 lockfile 变化而行为分叉。`log4js` 在两处均未使用，desktop 的 `electron-updater` 也未使用。
- **建议**：统一核心依赖版本区间或提取共享依赖清单；清理未使用依赖与 `prepare-backend.js` 死变量。

#### F-23 文档与实现漂移

- **位置**：`README.md`（TUI 命令表、CLI 说明、Security notes）；`docs/ARCHITECTURE.md` 第 8 节；`hyperdistribute/backend/src/main.cjs:907-915`。
- **现象**：
  - README 的 TUI 命令表列出 10 条命令，而 `COMMAND_HELP` 实际提供 20 条（`set-desc`、`set-name`、`restore`、`add-file`、`delete-file`、`open-local`、`open-storage`、`about` 等）。
  - `main.cjs:907-915` 的注释称 `--set-data-path` 会让自动启动的频道使用新数据路径，实际不会（F-01）。
  - README 称“锁定存储绝不删除”，实际 `deleteChannel`/`clearChannelData` 会吞错删除配置（F-02）。
  - `ARCHITECTURE.md` 第 8 节未覆盖本次 F-01 ~ F-12 中的多数 P0/P1 发现。
- **建议**：以代码实现为准修订 README，并将本次 P0/P1 追加到架构文档的已知问题清单。

#### F-24 配置写入缺少跨进程保护与 fsync

- **位置**：`hyperdistribute/backend/src/lib/config.js:72-85`。
- **现象**：`tmp = CONFIG_PATH.tmp-${process.pid}`、同步写后立即 `renameSync`；没有 `fsync`，也没有跨进程文件锁。桌面端与 CLI 同时运行时，后写者会静默覆盖前写者的配置。
- **建议**：写入后 `fs.fsyncSync(fd)` 再 rename；引入简单的锁文件或单实例检查，避免多进程同时修改 `config.json`。

#### F-25 `readBackendManifest()` 吞掉所有读取错误

- **位置**：`hyperdistribute/backend/src/lib/channel.js:17-30`。
- **现象**：读取 `vendor/backend/package.json` 失败时返回 `{}`，`getRuntimeInfo()` 的 `version` 变成空字符串，TUI `about` 与 GUI About 页都显示空版本，且无任何诊断日志。
- **建议**：至少在 catch 中记录警告，并回退到 `desktop/package.json` 或内置版本常量。

---

## 4. 与现有文档的交叉核对

`docs/ARCHITECTURE.md` 第 8 节已记录：`log4js` 未使用、`peer:connected` 未被 renderer 消费、无 `config:get/set` IPC、GUI Join 强制本地目录、macOS/NSIS/签名未验证、同名替换流程、macOS 退出路径未实测。这些与本次审阅一致。

本次**新增**且未出现在已知问题中的关键风险：F-01、F-02、F-03、F-04（大小写碰撞部分）、F-05、F-06、F-07、F-08、F-09、F-10、F-11、F-12、F-13、F-15、F-16、F-17、F-18、F-19、F-21、F-23、F-24。

---

## 5. 建议修复路线图

| 阶段 | 目标 | 包含发现 | 验收标准 |
| --- | --- | --- | --- |
| **P0 紧急** | 阻断数据丢失 | F-01 ~ F-05 | 新增测试：切换 data_path 后 reader 删除仍生效；锁存储删除失败时 config 保留；本地目录重叠被拒绝；Windows 大小写同名被拒绝；drive 删除目录时用户自有文件保留。 |
| **P1 稳定性** | 启动/退出/同步可靠 | F-06 ~ F-12 | CLI 启动失败立即返回非 0；writer 不再泄漏 `findingPeers`；daemon shutdown 与 auto-start 并发无孤儿资源；大文件夹下 info 轮询不阻塞事件循环。 |
| **P2 加固** | 最小权限与前端健壮性 | F-13 ~ F-20 | dev URL 精确匹配 Vite origin；preload 分组白名单；`addFile`/manifest 删除复用统一路径安全工具；info 弹窗并发请求只接受最新响应。 |
| **P3 工程化** | 可回归、文档一致 | F-21 ~ F-25 | 建立 `npm test`（`node:test`）覆盖纯函数与关键流程；README/ARCHITECTURE 与实现同步；清理未使用依赖。 |

---

## 6. 验证记录

- `node --check` 通过：`backend/src/main.cjs`、`backend/src/lib/{channel,config,screen}.js`、`desktop/scripts/prepare-backend.js`。
- `git ls-files` 确认 `node_modules/`、`dist_release/`、`desktop/vendor/` 等生成物未被纳入版本控制，`desktop/vendor/` 当前内容与 `backend/src/lib/channel.js` 一致。
- 未运行真实 P2P 同步与 Electron GUI；上述并发与数据丢失结论均基于源码控制流与依赖实现（`hypercore`、`localdrive`、`mirror-drive`、`hyperswarm`）推导。
