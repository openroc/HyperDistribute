# HyperDistribute 架构说明

> 最后更新：2026-12-26
> 代码位置：`H:\code\hyperdistribute\hyperdistribute`（仓库根目录 `H:\code\hyperdistribute`）
> 分析依据：全部 **14 个源文件**（backend 4 / desktop 9 / shared 1）
> 文档状态：**已按 2026-12-26 的修复结果校准**（Critical C1–C6、High H1–H9、Medium M1–M8、Low 全部处理完毕，见 §12）
> 配套文档：**[`DECOUPLING.md`](./DECOUPLING.md)** —— 2026-12-31 的核心模块依赖关系梳理与四阶段解耦记录（本文档描述重构后的现状，拆分过程见该文）

---

## 1. 项目定位

HyperDistribute 是一个基于 **Hypercore / Hyperdrive / Hyperswarm** 的 **P2P 分布式文件同步系统**，提供两种前端形态、共享同一套后端核心：

- **TUI（终端界面）**：`backend`，基于 blessed / blessed-contrib，可在终端中管理频道。
- **桌面 GUI（Electron）**：`desktop`，基于 Vue 3 + Pinia + Bootstrap，图形化管理频道。

核心模型是 **Channel（频道）**：

| 角色 | 含义 | 权限 |
|------|------|------|
| `writer` | 写入者 / 拥有者。创建频道时生成 Hyperdrive 密钥，拥有该密钥即可写。 | 可写文件；本地目录 → 频道单向同步 |
| `reader` | 读取者 / 加入者。用频道 ID（Hex 密钥）加入，只读。 | 不可写；频道 → 本地目录单向镜像 |

数据同步依托 Hyperdrive（可版本化的文件系统）与 MirrorDrive（本地目录 ↔ drive diff 引擎）。

---

## 2. 技术栈

| 层 | 技术 |
|----|------|
| P2P 存储 | `hypercore` 11.x、`hyperdrive` 13.x、`corestore` 7.x、`hyperbee`（经 hyperdrive） |
| 组网发现 | `hyperswarm` 4.x（基于 DHT + relay 的 NAT 穿透发现） |
| 目录镜像 | `mirror-drive` 1.x、`localdrive` 2.x |
| 文件监听 | `chokidar` 4.x |
| 日志 | `console.log` + TUI 日志面板（无第三方日志库依赖） |
| 后端 CLI | `commander` 14.x |
| TUI | `blessed` 0.1.x、`blessed-contrib` 4.x |
| 桌面端 | `electron` 35.7.5、`vue` 3.5、`pinia` 2.x、`vue-router` 4.x |
| 构建 | `vite` 5、`vite-plugin-electron`、`vite-plugin-electron-renderer`、`electron-builder` 24.13.3 |
| UI 样式 | `bootstrap` 5.3.6 + `bootstrap-icons`（**已本地化打包**，不再走 CDN） |

> Bootstrap 现在由 `desktop/src/renderer/main.ts` 本地 `import`，字体文件随 Vite 产物进入 `dist/assets/`。断网、内网环境可正常显示样式与 Modal/Toast。

---

## 3. 目录结构

```
H:\code\hyperdistribute
├── docs/                         ← 本文档所在目录
├── README.md                     ← 英文项目说明
└── hyperdistribute/              ← 应用代码（npm workspaces 根）
    ├── package.json              ← workspaces: backend / desktop / shared
    ├── package-lock.json         ← 锁文件（打包时需暂存到 desktop/，见 §10）
    ├── backend/                  ← Node.js 后端核心 + TUI
    │   ├── package.json
    │   ├── src/
    │   │   ├── main.cjs          ← CLI 入口（commander）+ TUI 启动
    │   │   └── lib/
    │   │       ├── channel.js     ← ChannelService：全部业务逻辑（核心）
    │   │       ├── config.js      ← ~/.hyperdistribute/config.json 读写（加锁 + 原子写）
    │   │       ├── command-args.js← TUI 命令解析（纯函数，可单测）
    │   │       ├── manifest.js    ← 后端包信息读取（多候选回退）
    │   │       └── screen.js      ← blessed TUI 界面
    │   └── test/                 ← node:test 用例（纯函数）
    ├── desktop/                  ← Electron + Vue 桌面端
    │   ├── index.html            ← 渲染进程 HTML（本地引入 bootstrap）
    │   ├── vite.config.ts        ← Vite + electron 插件配置
    │   ├── scripts/
    │   │   ├── prepare-backend.js ← 把 backend/shared 源码 vendor 进包
    │   │   └── generate-icons.js  ← 生成 build/icon.png|.ico|.icns
    │   ├── src/
    │   │   ├── electron/
    │   │   │   ├── main/
    │   │   │   │   ├── index.ts  ← 主进程入口（仅 import './electron.js'）
    │   │   │   │   └── electron.js← 窗口创建 + IPC handler 注册
    │   │   │   └── preload/
    │   │   │       └── index.js  ← contextBridge 白名单暴露 window.electron
    │   │   └── renderer/
    │   │       ├── main.ts       ← Vue 应用装配（Pinia + Router + 本地 bootstrap）
    │   │       ├── App.vue       ← 顶栏（无边框窗口拖拽区 + 窗口按钮）
    │   │       ├── router/index.ts
    │   │       ├── lib/api.ts    ← IPC 常量 + 类型声明 + invoke 封装
    │   │       ├── store/channel.ts ← Pinia store：频道状态与操作
    │   │       └── views/Channels.vue ← 唯一页面：频道表格 + 3 个 Modal
    │   ├── vendor/               ← **构建期生成**：backend/src + shared 源码（≈43 KB）
    │   ├── build/                ← **构建期生成**：icon.png / icon.ico / icon.icns
    │   └── test/                 ← node:test 用例（trust / IPC 校验 / 文件树）
    └── shared/
        └── index.js              ← IPC 频道名、角色/状态枚举、默认路径常量
```

> ⚠️ `shared/` **没有 `package.json`**，因此 npm workspaces 会静默跳过它（不是报错）。代码通过相对路径 `require('../../../shared/index.js')` 引用它，因此功能不受影响；vendor 布局刻意保持了同样的层级深度，使该相对路径在打包后依然成立。

---

## 4. 模块职责

### 4.1 `shared/` — 共享常量

- `shared/channels.json`：**IPC 频道名的唯一来源**。
  - `IPC_CHANNELS`：Channel CRUD、`peer:connected`、`app:quit`、`app:version`、`dialog:selectFolder`、`file:delete`。
  - `WINDOW_CHANNELS`：`close-window` / `minimize-window` / `maximize-window`。
  - `LOG_CHANNEL`：`renderer:log`。
- `shared/index.js`：`CHANNEL_ROLE`（`writer` / `reader`）、`CHANNEL_STATUS`（`stopped` / `starting` / `running` / `stopping`）、`DEFAULT_CONFIG_PATH` / `DEFAULT_DATA_PATH`，并从 `channels.json` 再导出上面三组频道名。

> IPC 频道名现在**只有一处定义**：`shared/channels.json`。`desktop/src/electron/preload/index.js`、`desktop/src/renderer/lib/api.ts`、`shared/index.js` 与后端的 peer 事件全部 import 它（渲染进程是浏览器上下文，但可以直接 import JSON），改频道名不再需要多处同步。
>
> 早期版本在 `shared/index.js` 与 preload 里各自保留了一份名单，其中 `config:get` / `config:set` / `peer:list` / `peer:disconnected` 是**死频道**——主进程从来没有对应的 handler。它们已在 P3 轮（白名单收敛）删除；`peer:connected` 保留（后端会推送），只是渲染进程目前还没消费它。

### 4.2 `backend/src/lib/config.js` — 配置与路径

| 项 | 值 |
|----|-----|
| 配置文件 | `~/.hyperdistribute/config.json` |
| 默认数据根目录 | `~/.hyperdistribute/data`（可在配置中 `data_path` 覆盖，支持 `~` 展开） |

配置结构：

```jsonc
{
  "default_channel_id": "<64位hex>",     // 第一个创建的频道自动成为默认
  "data_path": "~/.hyperdistribute/data",
  "channels": {
    "<channelId>": {
      "name": "my-channel",
      "key": "<channelId>",              // = Hyperdrive key 的 hex
      "role": "writer" | "reader",
      "storage": "<dataPath>/storage_<timestamp>",  // corestore 数据库目录
      "localDataFolder": "<本地目录>",     // 镜像落地目录
      "description": "<频道描述>",        // 可选备注（≤500 字），writer / reader 都有
      "wasRunning": true                // 上次退出时是否在运行 → 下次自动启动
    }
  }
}
```

**健壮性**（H1/H2）：

- `loadConfig()` 解析失败 → 把损坏文件**改名**为 `config.json.broken-<timestamp>` 保留取证，然后返回默认配置；绝不静默覆盖用户配置。
- JSON 合法但结构异常 → 与默认配置合并（`channels` 非法则置空，`data_path` / `default_channel_id` 做类型校验）。
- `saveConfig()` → 先写 `config.json.tmp-<pid>`，成功后 `rename` 原子替换；失败则清理 tmp，**不会出现写坏的配置文件**。

### 4.3 `backend/src/lib/channel.js` — 核心业务（`ChannelService`）

继承 `EventEmitter`，是整个系统的唯一业务入口，同时被 TUI 与 Electron 复用。

**内部状态** `this.instances: Map<channelId, instance>`，每个 instance 持有：

```
status, id, name, role, key, storage, localDataFolder,
drive(Hyperdrive), swarm(Hyperswarm), discovery,
corestore, mirror, driveWatcher, local(LocalDrive),
startTime, writerChain / readerChain（同步串行链）
```

**定时与缓存**：

| 机制 | 参数 | 说明 |
|------|------|------|
| 状态轮询 | `STATUS_INTERVAL = 5000ms` | 收集所有频道状态快照 |
| 脏标记去抖 | JSON 字符串比对 | 快照无变化则**不** emit `status` |
| 目录大小缓存 | `SIZE_CACHE_TTL = 15000ms` | 目录大小**异步**测量（M5），过期后在后台重算，不阻塞事件循环 |

**公开方法**：

| 方法 | 说明 |
|------|------|
| `initialize()` | 读配置重建 instance；对 `wasRunning=true` 的频道并发自动启动 |
| `close()` | 标记运行中频道 `wasRunning=true` → 保存配置 → 关闭全部 watcher → 安全停机所有频道 |
| `createChannel(name, localDataFolder?)` | 见 §5.1 |
| `startChannel(id)` | 按角色分派到 writer / reader 路径，见 §5.2 |
| `stopChannel(id)` | 停机 + `wasRunning=false` |
| `joinChannel(id, localDataFolder?)` | 以 reader 身份加入，**未知 id 也会按 drive key 注册**，见 §5.3 |
| `leaveChannel(id)` | 仅 reader 可用；**仅发出 `leave:confirm` 事件**，由前端决定清理策略（桌面端走这条） |
| `leaveChannelNow(id, deleteLocalData?)` | 仅 reader 可用；**立即执行离开**：停机 → 取消本机订阅 → `deleteLocalData=true` 时删除本地目录内容与本机 storage 目录。TUI 的 `leave` 命令走这条（两段确认后调用），与桌面端 `leaveChannelNow(id, !!deleteLocalData)` 口径一致 |
| `deleteChannel(id)` | 停机 + 删除 storage 目录 + 移除配置 + 清除 manifest + 修正 `default_channel_id` |
| `clearChannelData(id, type)` | `storage` 删存储；`local` **真删本地目录内容（保留目录本身）**；`all` 两者都删 |
| `setDataPath(path)` | 写入 `cfg.data_path`、刷新 `this.dataPath` 并落盘（M4） |
| `listChannels()` / `getChannelInfo(id)` | 查询接口；`getChannelInfo` 额外返回本地文件清单与计数、drive 清单，以及 `running` 标记 |
| `getStatusSnapshot()` | TUI 与 Electron 共用的状态快照（频道列表 + 运行状态） |
| `getRuntimeInfo()` | 构建与运行时信息（版本、许可证、作者、Node/平台），供 TUI 的 `about` 使用 |
| `restoreFromDrive(id)` | 从频道 drive 恢复本地缺失文件，返回 `{restored, missing, files}` |
| `deleteLocalFile(id, path)` | 删除本地目录中的单个文件；路径必须落在该频道的本地目录内 |
| `getLocalPath(id)` / `getStoragePath(id)` | 返回本地目录 / 存储目录，供打开目录与文件操作使用 |
| `addFile(id, fileName, content)` | writer 写入文件并立即触发同步；仅接受文本 / 二进制负载（M8） |

**事件**：`status`（周期状态快照）、`peer:connected`（新 peer 上线）、`leave:confirm`（由 `leaveChannel()` 发出，请求前端确认离开策略；**TUI 不再订阅该事件**，它直接调用 `leaveChannelNow`）。

### 4.4 `backend/src/lib/screen.js` — TUI

界面按**终端实际尺寸**排布（不再使用 128×128 虚拟网格；`_layout()` 在启动与 `resize` 时重新计算）：

- 顶部 3 行：`blessed.box` 统计条（Overview），显示频道数、运行中数量、Writer / Reader 数量 —— 与桌面端同源（都从状态快照统计）。
- 中部：`contrib.table` 频道表格，按角色分组（Writers 在前、Readers 在后，未知角色归入 Other 而不是丢失）；列宽随终端宽度收缩，描述列先让步。
  > 表格列：Name / Role / Status / Size / Ver / Peers / Uptime / Description。原来的 "DHT" 列恒为 0（快照里从来没有 `dhtPort` 字段），已删除。
- 下部：`contrib.log` 日志面板；终端太矮时隐藏日志面板，表格优先。
- **日志面板支持鼠标滚轮**：`contrib.log` 内部是 `interactive: false` 的 List，
blessed 自带的滚轮处理（走 `select()`，在 `!interactive` 时直接 return）对它完全无效。
因此 `screen.js` 自己监听 `'element wheeldown'` / `'element wheelup'`
（blessed 会把鼠标事件冒泡成 `element <action>`），每滚一格移动 `LOG_SCROLL_STEP = 3` 行，
调用 `panel.scrollTo(base)` 精确设置 `childBase`，并夹在 `[0, max]` 之间。
面板的边框标题显示当前可见行范围（如 `Logs 10-18/21`），让用户看得出还有多少内容可滚：blessed 只给「自身有内容行 `_clines`」的可滚动控件绘制滚动条，而 `contrib.log` 是 List（条目是子元素、面板自身 `_clines.length === 1`），滚动条不会被画出来，所以改用边框标题作为位置指示器。
**粘底语义**：用户向上滚动后（`_logFollow = false`），新日志行不再把视图拽回底部；
滚回底部后自动恢复跟随。鼠标在日志面板里滚动时，不影响频道表格与命令输入框（表格自己的滚轮见下一条）。
- **频道表格支持鼠标滚轮**：频道数超过面板高度时，超出的行此前被直接截断，没有任何提示。
`contrib.table` 内层同样是 `interactive: false` 的 List，blessed 自带的滚轮对它无效，
因此 `screen.js` 在**屏幕级**监听 `'wheeldown'` / `'wheelup'`，再用面板的 `lpos` 判断鼠标落在哪个面板上
（表格不监听鼠标自身：那样会让表格抢走焦点，用户就无法再输入命令）。
鼠标落在表格面板内时，`_scrollTable()` 每滚一格移动 `TABLE_SCROLL_STEP = 3` 行；
表格只写入当前可见的那些行（可见行数 = 面板高度 - 4：上下边框 2 行 + 表头 1 行 + 余 1），视图位置存在 `_tableOffset` 里。
边框标题显示当前可见的**频道**范围（如 `Channels 10-30/30`）——计的是频道而不是表格行：
分组标题行（`Writers (3)`）不是频道，所以 `buildChannelRowsWithKinds()` 会同时给出每一行的种类。
状态刷新不会把用户拽回顶部：视图停在原处，只有当用户已经滚到一份「装不下」的列表底部时，新出现的频道才会被跟到底部。
终端尺寸变化后可见行数随之改变，视图位置会被夹回合法范围。
- 底部：`blessed.textbox` 命令输入框（回车执行命令）。`_createScreen()` 在 `append()` 之后**显式 `inputPanel.focus()`** —— 否则输入框永远拿不到焦点，TUI 根本无法输入任何命令。
- 退出：输入 `exit`（或 `quit`）命令，或按 `Ctrl-C`。`Ctrl-C` 注册在 **program 级**（`screen.program.key('C-c')`）—— 屏幕级 `screen.key()` 在 `grabKeys` 为真（命令输入框正在读键）时收不到按键，命令行读键期间 `Ctrl-C` 会完全失效。`exit` **不进入命令队列**，立即退出，不会被排队中的命令或打开的确认框挡住。
- 确认框：自建 `askYesNo(message, defaultAnswer)`（`blessed.box` + 屏幕级 keypress），**不再使用 `blessed.question`** —— 后者回调给的是布尔值、且 Enter 默认返回 `true`，对删除本地副本这类破坏性操作是危险的默认值。`y` = 是，`n` / `Esc` = 否，`Enter` = 默认值（**破坏性操作一律默认否**）。确认框打开时输入框停止读键（`screen.grabKeys = false` + 临时移出 focus 监听），关闭时 `box.destroy()` 并从 `screen.history` 移除，输入框恢复读键。
- 极小终端兜底：终端高度不足 10 行时隐藏统计条；表格至少保留 5 行（`MIN_TABLE_HEIGHT`），放不下就整体隐藏并由日志面板接管；日志至少 3 行（`MIN_LOG_HEIGHT`）。

未运行的频道，其 Ver / Peers 显示 `—`；运行中但没有 peer 时显示 `0` —— 与桌面端口径一致。

**发现状态可见性**：`Peers` 那一列的口径不变（只表示**当前已连接**的 peer 数）。另外三个量随状态快照一起下发：

| 字段 | 含义 |
|------|------|
| `peersDiscovered` | DHT 至今宣布过的 peer 数（**高水位**：peer 被 GC 掉也不缩水）—— 回答「DHT 到底有没有找到人」 |
| `discovery` | DHT 查询状态：`idle` / `searching` / `ready` / `failed` / `timeout` |
| `discoveryError` | 最近一次失败的原因（没有则为 `null`） |
| `discoveryRefreshes` | 因为 0 peer 而被强制重查 DHT 的次数 |

TUI 的 `info` 面板在 `peers:` 之后多出 `discovered:` / `discovery:` 两行（有错误时再加 `discovery error:`），**表格一列没动**；桌面端在频道卡片上加一行提示（只在运行中却没人时出现），详情弹窗里加 `Discovered` / `Discovery` 两个指标。

格式化逻辑都是纯函数并单独导出（`formatSize` / `formatUptime` / `buildChannelRows` / `formatChannelInfo` / `formatRuntimeInfo` / `fitTableLayout` 等），因此可以在没有终端的环境里测试。

### 4.5 `desktop/src/electron/main/electron.js` — Electron 主进程

- **启动前置**：`ensureHomeSkeleton()` 在模块加载时创建 `$HOME\AppData\Roaming` 与 `$HOME\AppData\Local`（见 §11）。
- **窗口**：1200×800，`frame:false`（自绘标题栏），`contextIsolation:true`、`nodeIntegration:false`。
  - 开发模式加载 `http://localhost:5173` 并自动打开 DevTools；
  - 生产模式加载 `join(__dirname, '../dist/index.html')`（C3）。
- **后端桥接**：`resolveChannelServicePath()` 多候选探测后用 `require()` 加载 `channel.js`（同一进程内，非子进程），创建单例 `ChannelService` 并 `initialize()`：
  - 开发：`<repo>/desktop/../backend/src/lib/channel.js`；
  - 生产：`app.asar/vendor/backend/src/lib/channel.js` → `resources/vendor/...` → `<app>/../backend/...` 兜底（C1/H9）。
- **事件转发**：`status` → `channel:status`，`peer:connected` → `peer:connected`。
- **IPC handler**（invoke 型）：`channel:list/create/join/leave/delete/start/stop/info/clear/addFile/getLocalPath/setDescription`、`dialog:selectFolder`、`file:rename`、`file:delete`、`app:quit`。
- **单向 IPC（send 型）**：`renderer:log`、`minimize-window`、`maximize-window`、`close-window`。
- **注册幂等**：`handle()` / `listen()` 先移除同名旧 handler / listener，因此 `setupIpcHandlers()` 可重复执行（macOS 复活路径需要）。
- **入参校验** `validateChannelPayload`：必填字段非空 + 任意字符串字段长度 ≤ 10000；`channel:addFile` 额外用 `isValidFileContent()` 校验负载类型与体积（≤ 10 MB）。
- **macOS 生命周期**：`window-all-closed` 在 darwin 上**不**关闭服务（频道继续运行），`activate` 时若服务缺失则重建（M1）。

### 4.6 `desktop/src/electron/preload/index.js` — 预加载桥

`contextBridge.exposeInMainWorld('electron', …)` 暴露：

```js
window.electron.ipcRenderer.send / on / removeListener / invoke   // 仅白名单频道
window.electron.log.info / warn / error          // → 'renderer:log'
window.electron.window.close / minimize / maximize
```

白名单外的频道名直接忽略（send/on）或 `Promise.reject`（invoke）。
`on()` 会把回调登记到 `listenerRegistry`，`removeListener()` 用同一登记表精确摘除（组件卸载不再抛 `TypeError`）。

### 4.7 `desktop/src/renderer` — 渲染进程

| 文件 | 职责 |
|------|------|
| `main.ts` | 创建 Vue app，装配 Pinia、Router，**本地引入 bootstrap CSS/JS**，挂载 `#app` |
| `App.vue` | 无边框顶栏（`-webkit-app-region: drag`）+ 最小化/最大化/关闭按钮；**固定框架**：顶栏固定，页面内容在自己的框里滚动；顶栏右侧是 `Channels` 与 `About` 两个入口（当前页高亮） |
| `router/index.ts` | hash 路由：`/` → `Channels`，`/about` → `About` |
| `lib/api.ts` | `IPC_CHANNELS` 常量副本、`window.electron` 全局类型声明、`api.channel.*` 与 `api.app.version` 封装 |
| `store/channel.ts` | Pinia store：`channels` / `currentChannelId` 与操作方法；`listenStatus()` 订阅主进程推送的状态 |
| `views/Channels.vue` | 首页频道卡片（按角色分组：writer 组在前、reader 组在后）+ 每个频道的描述行与描述编辑器 + Create/Join/Info 三个 Modal + Toast + 自定义确认弹窗 + 文件重命名/删除 |
| `views/About.vue` | About 页面：本次构建的版本号、许可证、作者、运行时（Electron/Chromium/Node.js/平台/架构）与本次更新内容 |

---

## 5. 核心流程

### 5.1 创建频道 `createChannel(name, localDataFolder?, description?)`

```
用户输入名称
  └─ 同名校验：内存实例查重（命中即拒绝）
  └─ 旧配置同名条目：移除配置项，但 **旧 storage 目录改名保留**（storage_xxx.replaced-<ts>），
     不再直接 rmSync —— 同名创建不得不可逆地销毁旧频道数据
  └─ 解析 localDataFolder：
        未提供        → <dataPath>/<name>
        相对路径      → 解析到 <dataPath> 内，越界（../）则拒绝
        绝对路径      → 直接采用（用户显式指定）
  └─ 创建 storage 目录 <dataPath>/storage_<timestamp>
  └─ new Corestore(storage) → new Hyperdrive(corestore) → await drive.ready()
  └─ channelId = drive.key.toString('hex')
  └─ 关闭 corestore（此时只需密钥，不需要保持连接）
  └─ 写入配置：role = writer；若是首个频道则设为 default_channel_id
  └─ 建立内存 instance（状态 = stopped），落盘配置
```

要点：**创建阶段不联网、不加入 swarm**，仅生成密钥并落盘；真正联网发生在 `startChannel`。

> 注：`initialize()` 会为配置里的每个频道预建占位 instance，因此"同名覆盖"分支在常规流程中不可达；保留它是防御性加固。

### 5.2 启动频道 `startChannel(id)`

```
校验 instance 存在、当前非 running
  └─ 若处于中间态 → 先 _stopChannelSafely + 等 500ms 释放文件锁
  └─ 按 role 分派：
       writer → _runWriter(id)
       reader → _runReader(id, localDataFolder)      ← reader 也能用 startChannel 启动
  └─ 失败时只释放资源，**绝不删除 storage / 配置**（C5）
```

**锁语义（C5）**：storage 的互斥是 `<storage>/CORESTORE` 上的 fd 锁（hypercore-storage → device-file → fd-lock）。旧代码会去删 `<storage>/db/LOCK`（根本不是争用对象），并且在报错分支里 `rmSync` 整个 storage —— 那是把"另一个进程正在用"当成"数据损坏"来销毁。现在：

- 不再删除任何锁文件；
- 错误判定收紧为 `err.code === 'LOCKED' | 'ELOCKED'` 或消息精确包含 `File descriptor could not be locked`；
- 命中锁冲突 → 停止启动、如实报错、**保留 storage 与配置**。

**writer 路径 `_runWriter(id)`**：

```
new Corestore(storage) → new Hyperdrive(corestore, key) → await drive.ready()
new Hyperswarm()，监听 'connection' → drive.replicate(conn) + emit 'peer:connected'
swarm.join(drive.discoveryKey, { server: true, client: true })   ← writer 同时做服务端
await discovery.flushed() → drive.findingPeers() → await swarm.flush()
置 status = running，startTime = now，配置写 wasRunning = true
【writer 专属】建立本地目录联动：
    new LocalDrive(localDataFolder)
    chokidar.watch(localDataFolder, { ignoreInitial: true })
      → 任何变更 → 300ms 防抖 → _syncWriter(id)
    立即执行一次 _syncWriter(id) 处理存量文件
```

**启动超时（30s）与 0 peer 看门狗**：

- **启动超时**：`discovery.flushed()` 与 `swarm.flush()` 共用同一个截止时间（`START_TIMEOUT = 30000`）。DHT 不应答时不再无限等待 —— 超时后频道**照样置为 `running`**，查询状态记为 `timeout`，原因写进 `discoveryError`。迟到的应答仍会更新状态，但会先校验 `runToken`：被停止、或已被新一轮启动取代的旧运行不会覆盖新状态。
- **看门狗**：hyperswarm 的 DHT 周期约 10 分钟，而且某个 peer 连挂 3 次之后**不再重试**（`retry-timer` 在 `attempts > 3` 时直接返回 `null`，该 peer 随后还会被 GC 出 `swarm.peers`）。于是「join 之后长期 Peers 0」自己不会恢复。`ChannelService` 每 60 秒扫一遍**运行中且 0 连接**的频道，主动调用 `session.refresh()` 强制一次 DHT 重查：重新发现的 peer 会以新的 `PeerInfo`（attempts 归零）重新入队拨号，从而绕开「不再重试」的限制。等待时间按 60s → 10min 指数退避，合作伙伴真的离线时不会反复打 DHT。

### 5.3 同步引擎

| 角色 | MirrorDrive 方向 | prune | 触发机制 |
|------|-----------------|-------|----------|
| writer | `MirrorDrive(local, drive)` 本地 → drive | **true** | chokidar 文件监听（300ms 防抖）+ 启动时一次全量 |
| reader | `MirrorDrive(drive, local)` drive → 本地 | false | `drive.watch('/')` 版本变更事件 |

三条关键约束：

1. **每次同步都新建 MirrorDrive**（C4）：`mirror-drive@1.14.2` 的 `[Symbol.asyncIterator]` 返回同一个 generator，首轮遍历后即耗尽；复用实例等于"同步了个寂寞"。
2. **同一频道的同步串行化**（H3）：`inst.writerChain` / `inst.readerChain` 串联执行，避免两个 mirror 同时写同一个 drive。
3. **本地目录缺失时不做 prune**（H3）：writer 同步前检查 `fs.existsSync(localDataFolder)`，目录被卸载/删除时跳过，绝不因此清空频道内容。

**删除如何传到 reader（H6）**：writer 用 `prune:true`，本地删除会从 drive 里移除；reader 侧**不开 prune**（避免误删用户自己放在目录里的文件），而是用 manifest 精确比对：

```
manifest: <dataPath>/manifests/<channelId>.json   ← 记录"已同步到本地"的路径集合
每次 reader 同步后：_propagateRemoteDeletions(id)
    列出 drive 当前路径 → 与 manifest 求差 → 只删除"曾经同步过、如今 drive 里没有"的本地文件
    → 更新 manifest
```

### 5.4 加入频道 `joinChannel(id, localDataFolder?, description?)`（reader 路径）

```
id 必须匹配 /^[0-9a-f]{64}$/i，否则拒绝并提示"需要 64 位 hex drive key"
  └─ 若 id 已在 instances 中 → 用其配置继续
  └─ 若 id 未知 → **按 drive key 注册为 reader 频道**（name = reader_<id前8位>），
     生成新的 storage 目录，写入配置（role = reader）        ← H5：GUI 可直接加入陌生频道
  └─ 解析 localDataFolder：未提供 → <dataPath>/reader_<id前8位>；相对路径做越界校验
  └─ new Corestore(storage) → new Hyperdrive(corestore, key) → await drive.ready()
  └─ new Hyperswarm() → swarm.join(discoveryKey, { server: false, client: true })  ← reader 仅客户端
  └─ new LocalDrive(folder)
  └─ drive.watch('/') 常驻监听：version 变化 → _syncReader(id) 增量同步
  └─ 失败路径释放 corestore / swarm / watcher 等全部资源（C6），不残留半开实例
```

### 5.5 停机 `stopChannel(id)` / `_stopChannelSafely(id)`

严格按依赖倒序释放资源，每一步独立 try/catch 吞掉异常：

```
关闭 chokidar watcher
  → discovery.destroy()
  → swarm.leave(drive.discoveryKey) + swarm.clear()
  → mirror.close()（仅当确实存在 close 方法；mirror-drive@1.14.2 没有）
  → driveWatcher.return()
  → local.close()
  → drive.close()
  → corestore.close()
  → 置空引用、status = stopped、清除目录大小缓存
```

停机后配置写 `wasRunning = false`；而 `close()`（应用退出）则把仍在运行的频道标记为 `wasRunning = true` 后再停机，以实现**下次启动自动恢复**。

### 5.6 删除频道 `deleteChannel(id)`

停机 → 递归删除 `<dataPath>/storage_<timestamp>` → 移除内存 instance 与配置项 → 删除该频道的 manifest → 若删除的是默认频道则把 `default_channel_id` 指向剩余第一个（无剩余则置 null）→ 保存配置。

> 本地数据目录 `localDataFolder` **不会**被删除（除非用户主动清理）。

### 5.7 状态流转

```
        createChannel                startChannel / joinChannel
idle ────────────────────► stopped ────────────────────────────► starting
                            ▲                                        │
                            │                              成功 ──────┴──────► running
                            │                                        │
                            └──────────── stopChannel / 出错回滚 ◄───┘
```

- `starting` 期间任何异常都会回落到 `stopped`。
- 锁冲突（`LOCKED`）只回落到 `stopped` 并报错，**不会**删除该频道的 storage 或配置。

### 5.8 IPC 通信链路（桌面端）

```
渲染进程 (Vue)
  │  store/channel.ts → api.ts → window.electron.ipcRenderer.invoke(channel, payload)
  ▼
preload (contextBridge 白名单过滤，白名单来自 shared/channels.json)
  ▼
主进程 ipcMain.handle → 参数校验 → channelService.<方法>()
  ▼
ChannelService → 写盘 / 组网 / 同步
  ▼
主进程 webContents.send('channel:status', snapshot)
  ▼
preload ipcRenderer.on → store.listenStatus() → 表格实时刷新
```

频道 CRUD 与状态类 handler（`channel:create/join/leave/delete/start/stop/list/info`）执行完成后**直接返回最新状态快照**，前端无需额外拉取。

例外：`channel:clear` 无返回值、`channel:addFile` 返回布尔值、`file:rename` / `file:delete` 返回布尔值 —— 这几个 handler 不返回快照，前端需依赖 `channel:status` 推送或自行重新拉取。

白名单只有一份：`shared/channels.json` 同时被主进程、preload、渲染层 import；不在其中的频道（如已删除的 `config:get` / `config:set`）在 preload 侧直接被忽略或 `Promise.reject`。


### 5.9 频道描述与角色分组（首页）

- **描述**：频道的一项元数据，最多 500 字，writer 与 reader 都有。它是本机视角的备注，**不写入 Hyperdrive**（drive 只承载共享内容），而是存在 `~/.hyperdistribute/config.json` 的 `channels[id].description`。
  - 创建（`channel:create`）与加入（`channel:join`）都能带上描述，都是可选参数。
  - 修改走独立 IPC 频道 `channel:setDescription`，空字符串表示清除。
  - 校验分两层：主进程 `validateChannelDescription()`（类型 / 长度）与后端 `normalizeChannelDescription()`（trim / 类型 / 长度）。
  - **写盘失败会回滚**：内存值与配置值一起恢复旧值，主进程把错误抛给渲染层（toast），不会出现"界面显示已保存、重启后却消失"。
- **分组**：首页按角色分成两组——writer 组在前、reader 组在后；分组来自渲染层的 `channelGroups` 计算属性，不改动后端数据。
- **两个列表负载必须一致**：状态快照（`channel:list` 的返回）与每 5 秒的状态广播（`channel:status`）由后端同一个 `_statusEntry()` 构造。早期版本里广播负载漏了 `description`，描述会在几秒后从界面上消失——这两个负载不允许各写一份。

### 5.11 About 页面与版本号

- 顶栏在 `Channels` 右侧多了一个 `About` 入口，点击进入 hash 路由 `/about`（`views/About.vue`）；当前所在页面的入口会高亮。
- 页面上的版本号**不是写死在渲染层里的**：主进程新增 `app:version` 频道（白名单仍在 `shared/channels.json` 这一个来源里），返回 `app.getVersion()` 以及 `package.json` 里的 description / license / author，渲染层通过 `api.app.version()` 读取。因此显示的永远是**正在运行的那个构建**的版本，改版本号只需要改 `package.json`。
- 同一个频道顺带返回运行时信息（Electron / Chromium / Node.js / 平台 / 架构），主进程读的是 `app.getAppPath()` 下的 `package.json`——打包后它在 asar 里，Electron 的文件系统会透明地读出来。
- 当前版本：**1.0.2**（`package.json`、`backend/package.json` 与工作区 lockfile 同步）。

### 5.10 窗口是固定框架（顶栏不随页面滚动）

- `#app`（`.app-shell`）是 `height: 100vh` 的 flex 列：顶栏 `flex: 0 0 auto` 固定在顶部，`<main class="app-main">` 占据剩余高度并**自己滚动**（`overflow-y: auto`）。`index.html` 同时把 `html, body` 设为 `height: 100%` + `overflow: hidden`，文档本身永不滚动。
- 早期版本里 `#app` 用的是 `min-vh-100`，顶栏是普通流式元素：页面一旦超过窗口高度，整页滚动，顶栏被一起卷走。现在顶栏在任何频道数量下都不会移位。
- 首页的竖向间距（padding / gap）经过收紧：默认窗口 1200×800 下「一个 writer + 一个 reader」的内容高度落在可视区之内，不出现滚动条；频道更多时只滚动内容区。
- 内容区的原生滚动条是**隐藏**的（`.app-main { scrollbar-width: none }` + `::-webkit-scrollbar { width: 0 }`）：频道多到需要滚动时，右侧只出现一条**细的、无边框的指示条**（`.app-scrollbar`，4px 宽、圆角、半透明白），由 `App.vue` 监听 `scroll` 事件计算长度与位置，**只有页面真正发生位移时才会亮起**，停止滚动 0.8 秒后淡出；频道在后台到齐导致内容变高时，指示条的长度也会自动跟着 `ResizeObserver` / `MutationObserver` 更新。弹窗内部的滚动区（文件树等）用 `::-webkit-scrollbar` 统一成 6px 的细滚动条（全局不使用 `scrollbar-width`，否则 Chrome 会改用它自带的 11px 细滚动条并让 `::-webkit-scrollbar` 失效）。

---

## 6. 数据与目录布局

```
~/.hyperdistribute/
├── config.json                 ← 频道元数据、默认频道、数据路径
└── data/
    ├── storage_<timestamp>/     ← 每频道一个 corestore/hyperdrive 数据库
    │   └── db/                 ← corestore 内部数据库目录（结构为示意，未在运行时核对）
    │       └── oplog / core / index/   ← 未在运行时核对
    ├── manifests/
    │   └── <channelId>.json     ← reader 端"已同步文件"清单，用于传播删除（H6）
    ├── <channelName>/           ← writer 默认本地目录
    └── reader_<id8>/            ← reader 默认本地目录
```

- 频道 ID = Hyperdrive 公钥的 Hex 字符串（64 个十六进制字符），即加入频道所需的唯一凭据。
- `storage_*` 是加密/版本化的内容存储，`localDataFolder` 是明文落地目录，二者通过 MirrorDrive 保持一致。

---

## 7. 安全措施

| 位置 | 措施 |
|------|------|
| `channel.js: createChannel/joinChannel` | 相对路径必须落在 `dataPath` 内（`isPathInside` 边界校验），拒绝 `../` 穿越 |
| `channel.js: addFile` | 文件名去除前导斜杠与 `..`，且要求净化结果与原名完全一致，否则拒绝；再校验最终路径在目录内 |
| `channel.js: addFile`（M8） | 负载必须是文本 / Buffer / ArrayBuffer / TypedArray；其它类型直接拒绝，不再把对象写成字面量 `"{}"` |
| `electron.js: validateChannelPayload` | 必填字段校验 + 字符串长度上限 10000 |
| `electron.js: isValidFileContent` | `channel:addFile` 的负载类型与体积校验（≤ 10 MB） |
| `electron.js: file:rename / file:delete` | `resolve()` 归一后用 `isPathInside()` 做**带分隔符的边界判断**，同前缀目录无法绕过（C3 轮修复，M7） |
| `electron.js: file:rename`（M7） | 只给文件名（不含目录分隔符）时，重命名保留原所在子目录，不会把文件挪到频道根目录 |
| `preload/index.js` | IPC 频道白名单（来源 `shared/channels.json`），渲染进程无法调用未列出的频道 |
| `electron.js` | `contextIsolation: true`、`nodeIntegration: false` |

> 原先的死代码 `sanitizePath()` 已删除：它没有任何调用点，真正的边界判断由 `isPathInside()` 承担。

---

## 8. 已知限制与待办

**仍存在的限制**

1. **`peer:connected` 事件未被渲染进程消费**，peer 上线没有 UI 反馈。
2. **配置不经 IPC 暴露**：`config:get` / `config:set` 从未实现主进程 handler，已随白名单收敛一并删除，渲染进程无法读写 `config.json`。
3. **`channel:join` 强制要求 `localDataFolder`**（IPC 层），而后端允许省略并自动生成 `reader_*` 目录 —— 两端口径不一致。
4. **macOS 构建未实机验证**：CI 能构建 DMG 并挂到 Release，但没有在真实 Mac 上安装并启动过。
5. **NSIS 安装包未验证**：只验证了 `electron-builder --dir --win` 的免安装目录产物。
6. **安装包未签名**：Windows 上会显示"未知发布者"。
7. **macOS 专属路径未实机验证**：darwin 下的"关窗不销毁服务 / 复活重建 handler"（M1）只做了代码层改动与逻辑审查，没有在 macOS 机器上跑过。
8. **不含自动更新机制**：应用内没有更新检查与下载，新版本需从 GitHub Releases 手动安装。
9. **核心业务逻辑仍无自动化覆盖**：`channel.js` / `screen.js` 依赖 `hyperdrive`、`blessed`、`mirror-drive` 与真实网络，测试套件只覆盖纯函数部分（见 §12.1）。

**本轮已解决（不再列为限制）**

- 同名频道现在默认拒绝创建，必须显式 `--replace` 或在 GUI 中二次确认；旧 storage 改名保留而非删除。
- 删除频道时若 storage 被其它进程占用，报错并保留配置与数据，不再吞掉错误后删配置。
- 本地目录的重叠与独占校验已补齐：本地目录不得与数据目录、其它频道的 storage 或本地目录重叠。
- reader 的删除传播不再递归删除 drive 中显式目录条目对应的整个本地目录。
- `log4js` 与 `electron-updater` 两个无用依赖已从依赖树中移除。
- 桌面端可直接加入陌生频道（无需手写 config）。
- "Leave" 按钮现在有完整交互：TUI 与 Electron 都有确认弹窗，先停机再按需清理本地数据。
- `clearChannelData('local')` 真正删除本地目录内容。
- 锁冲突不再销毁数据。
- 目录大小统计不再阻塞事件循环。
- Info 弹窗的计数与列表一致，并区分"本地目录文件"与"drive 条目"。
- TUI 不再显示恒为 0 的 DHT 列。
- TUI 命令输入框现在能拿到焦点（此前完全无法输入命令）。
- `Ctrl-C` 在命令行读键期间也能退出（改为 program 级注册）。
- `leave` 命令真正调用 `leaveChannelNow`；离开与删除都需要用户确认，且默认否。
- `start` / `stop` / `delete` 不再只是帮助文本里的条目，命令分支已补齐。
- 极小终端下面板不再重叠，也不会出现负的高度。
- TUI 日志面板支持鼠标滚轮滚动（此前滚轮完全无效）。
- TUI 频道表格支持鼠标滚轮滚动，频道数超过面板高度时不再被截断。
- TUI 所有带 id 的命令都支持用频道 id 的开头快速匹配（此前必须输入完整 64 位 id，错一个字符就找不到频道；`join` 除外）。
- preload 暴露 `removeListener`。
- IPC 频道名单收敛为 `shared/channels.json` 单一来源；死频道 `config:get` / `config:set` / `peer:list` / `peer:disconnected` 已删除。

---

## 9. 已知的环境约束

### 9.1 `HOME` / `USERPROFILE` 必须指向一个"像样的"家目录

Chromium 会把 Electron 的漫游应用数据目录解析为 `$HOME\AppData\Roaming`（Windows 下 `app.getPath('appData')` 的实测结果）。如果 `HOME`/`USERPROFILE` 指向一个**空目录**，Chromium 在初始化 profile 时会命中 CHECK 失败（异常码 `0x80000003`），进程在 `app.whenReady()` **之前**就被打死，表现为"双击没反应"。

实测结论（最小 Electron 应用复现，与本项目代码无关）：

| 场景 | 结果 |
|------|------|
| 真实 HOME | 正常启动 |
| HOME 指向空目录 | 启动即崩（`0x80000003`） |
| HOME 指向空目录，但预先建好 `AppData\Roaming` | **正常启动** |
| HOME 指向空目录，只建 `AppData\Local` | 仍然崩溃 |

**本项目的处理**：`desktop/src/electron/main/electron.js` 在模块加载时调用 `ensureHomeSkeleton()`，为 `HOME` 与 `USERPROFILE` 各创建 `AppData\Roaming` 与 `AppData\Local`（**仅绝对路径**，POSIX 风格的 `HOME` 会被跳过，避免按当前盘符解析到错误位置）。该函数运行在 Chromium profile 初始化之前，因此应用在任何 HOME 下都能启动（已用打包产物实测 5/5 通过，含 HOME-only 与 USERPROFILE-only 组合）。

> 对后端 CLI（纯 Node）没有这个问题：`os.homedir()` 只是用来定位 `~/.hyperdistribute`。

---

## 10. 构建与运行

### 10.1 后端（TUI）

```bash
cd hyperdistribute/backend
npm start                      # 启动 TUI（等价于 node src/main.cjs --screen）
node src/main.cjs --create-channel <name>
node src/main.cjs --start-channel <channelId>    # 前台常驻，Ctrl+C 优雅退出
node src/main.cjs --join-channel <channelId>      # 前台常驻，Ctrl+C 优雅退出
node src/main.cjs --leave-channel <channelId>
node src/main.cjs --delete-channel <channelId>
node src/main.cjs --set-data-path <path>
node src/main.cjs --daemon                   # 无屏常驻：按保存的启动状态恢复并持续运行
```

TUI 内可用命令（与桌面端功能对齐）：

| 命令 | 说明 |
| --- | --- |
| `create <name> [folder] [--desc <text>]` | 创建频道（writer）。名称后**恰好一个词**当本地目录、**多个词**当描述；`--folder <path>` / `--desc <text>` 优先于位置参数（带空格的描述需要加引号：`--desc 'text'`） |
| `join <id> [folder] [--desc <text>]` | 以 reader 加入频道，目录 / 描述的判定规则同 `create` |
| `start <id>` / `stop <id>` | 启停频道；频道不存在时给出提示 |
| `delete <id>` | 删除频道，**需要确认**（默认否） |
| `leave <id>` | 离开频道，**两段确认**：① 是否离开；② 是否删除本机本地副本（默认否）。确认后调用 `leaveChannelNow(id, deleteLocalData)`，与桌面端一致 |
| `list` | 列出频道（含完整 id） |
| `info <id> [--filter <text>]` | 频道详情：本地目录与 drive 清单，可按文件名过滤 |
| `set-desc <id> [text]` | 设置频道描述。**id 可以只写开头**（见下方说明） |
| `restore <id>` | 从 drive 恢复本地缺失文件 |
| `add-file <id> <path>` / `delete-file <id> <path>` | 添加 / 删除本地文件 |
| `open-local <id>` / `open-storage <id>` | 在文件管理器中打开目录 |
| `set-data-path <path>` | 设置数据目录 |
| `about` | 版本与运行时信息（同桌面端 About 页） |
| `help` | 帮助 |
| `exit` / `quit` | 退出 TUI（等价于 `Ctrl-C`） |

> **id 快速匹配**：所有**带 id 的命令**（`set-desc` / `info` / `start` / `stop` / `delete` / `leave` / `restore` / `add-file` / `delete-file` / `open-local` / `open-storage`）的 id 都不用写全 64 位 —— 开头只要能**唯一**对上某个频道就直接执行（执行的一律用完整 id）；开头对不上（0 个）或对得上多个（>1 个）都**不执行**，而是列出候选（id 前 12 位 + 名称 + 角色）并提示再多写几个字符。匹配**不区分大小写**；写全 id 时的行为与原来完全一致。`join` 是唯一的例外：要加入的频道本机还不认识，不能拿开头去匹配。若本机频道列表读取失败（而不是「没有频道」），会直接报出读取失败的原因，不伪装成「本机没有频道」。

> 参数解析：`--option value` 与 `--option=value` 都支持；`--desc` / `--folder` 不会把下一个 `--option` 当成自己的值吞掉。

> CLI 语义：`--create/--delete/--leave/--set-data-path` 是**一次性命令**，执行完关闭服务并退出（`--leave-channel` 只离开频道、不删除本地副本 —— 命令行没有交互确认，破坏性步骤默认不执行）；`--start/--join` **前台常驻**，收到 SIGINT/SIGTERM 时会先 `close()`（记录 `wasRunning`、释放 storage 锁）再退出。

> `--daemon`：**无屏常驻模式**。频道的恢复由 `ChannelService.initialize()` 完成 —— 它按配置里的 `wasRunning` 并发启动上次运行时开着的频道（停着的频道不会被启动），守护进程**自己不再重复启动**频道，只负责「恢复 + 常驻 + 日志 + 停机」：
>
> - **日志**：每行都带 `[YYYY-MM-DD HH:mm:ss]` 前缀（服务自身的日志也走同一个 writer，所以启动过程同样有时间戳）；状态摘要**只在变化时**写一行，不刷屏；启动时先打印一行横幅（频道总数、运行中的频道、停着的频道）。
> - **停机**：收到 SIGINT/SIGTERM 时先 `close()`（记录 `wasRunning`、释放 storage 锁），再以**退出码 0** 结束。停止信号在 `initialize()` **之前**就已注册 —— 启动过程中被停掉也能干净退出（此时不会打印启动横幅）。
> - **运行方式**：daemon **常驻前台**，不会自己脱离终端 —— 要放到后台就用系统自带的服务管理器，或把输出重定向到日志文件（`npm run daemon > daemon.log`）。注意 Windows 上 Node 的信号语义：别的进程发来的 `SIGTERM` 会**直接结束进程、不进 handler**（Node 在 Windows 上的既定行为），要优雅停机请在控制台按 `Ctrl-C`。
> - **互斥**：`--screen` 与 `--daemon` 不能同时给，同时给时**在启动服务之前**就报错并以退出码 1 结束（不会先把频道启动一遍）。
> - **无人应答**：daemon 模式下没有人能回答 `leave:confirm`，该事件只写日志并忽略，不会把进程挂死。

### 10.2 桌面端

```bash
cd hyperdistribute/desktop
npm install                     # 安装依赖（npm 11 不会自动执行 install scripts，需手动补 electron/esbuild/vue-demi）
npm run prepare:backend         # vendor backend/shared 源码 → vendor/
npm run generate:icons          # 生成 build/icon.png|.ico|.icns
npm run dev                     # Vite dev server (:5173) + Electron
npm run build:electron          # 仅构建渲染层与主进程 → dist/ + dist-electron/
npm run build                   # 构建 + electron-builder 打包 → dist_release/
```

> `vite build` **必须以 `desktop/` 为根**（`index.html` 在该目录）。在仓库根执行会报 `Could not resolve entry module "index.html"`。

**已验证的打包产物**：

```bash
node node_modules/electron-builder/cli.js --projectDir <desktop> --dir --win
# → desktop/dist_release/win-unpacked/HyperDistribute.exe
```

**打包链路要点**（踩过的坑，改动时务必保持）：

- `build.files` **只能写项目级字符串数组**，平台差异用宏表达；写 `win.files` / `mac.files` 会被 electron-builder 当成独立 matcher，最终把整个 app 目录打进 asar。
- `prepare-backend.js` 会把仓库根的 `package-lock.json` 暂存为 `desktop/package-lock.json`；缺了它 electron-builder 的 `node-dep-tree` 返回空数组，依赖不会进包。
- `electronVersion` 必须显式写死（monorepo 下探测不到 electron 版本会报 `Cannot compute electron version`）。
- 非目标平台的预编译用宏剪枝：`"!**/prebuilds/!(${platform}-${arch})/**"`。
- `vendor/` 只放 backend/shared **源码**（≈43 KB），运行期依赖由 electron-builder 从 desktop 的 `dependencies` 收集进 `app.asar/node_modules`。

---

## 11. 端到端示例：两台机器分发一个目录

```
机器 A（writer）                                机器 B（reader）
──────────────────────────────────────         ─────────────────────────────────────
create my-files                               拿到 channelId（64位 hex）
  └─ 生成 drive key，记入 config.json
start <id>
  └─ swarm.join(discoveryKey, server+client)
  └─ chokidar 监听本地目录
  └─ 向 DHT/relay 广播可发现
                                               直接在 GUI 里 "Join Channel"
                                               粘贴 channelId → 选本地目录
                                                 └─ 后端按 drive key 自动注册为 reader
                                                 └─ swarm.join(client only)
                                                 └─ MirrorDrive(drive→local)
                                                 └─ 自动落盘全部文件
                                                 └─ drive.watch('/') 常驻增量同步
往 my-files 里放文件
  └─ chokidar 触发 → 300ms 防抖
  └─ MirrorDrive(local→drive, prune) → drive version++
                                               drive.watch('/') 收到 version 变化
                                                 └─ _syncReader → 本地新增文件
删除 my-files 里的文件
  └─ writer prune → drive 中删除
                                               manifest 比对 → 本地对应文件被删除
```

前提：两台机器需能通过 DHT/relay 互相发现（同一局域网通常可直接发现；跨网需至少一端可达 relay）。

> 注意：reader 侧走 `joinChannel`（GUI 的 Join 按钮）即可，`startChannel` 现在也支持 reader 角色，两者都会建立镜像与 `drive.watch()`。

---

## 12. 修复记录（2026-12-26 ~ 2026-12-27）

| 级别 | 编号 | 一句话 |
|------|------|--------|
| Critical | C1 | 打包后端不可达 → vendor backend/shared 源码 + 多候选路径解析 |
| Critical | C2 | 缺图标导致打包失败 → 自写 PNG/ICO/ICNS 编码器生成图标 |
| Critical | C3 | 生产 `loadFile` 路径跳出 asar → `join(__dirname,'../dist/index.html')` |
| Critical | C4 | reader 复用过期的 MirrorDrive 迭代器 → 每次同步新建 |
| Critical | C5 | 锁冲突被当成数据损坏并删库 → 只报错、保留数据、精确判定 |
| Critical | C6 | join 失败路径泄漏 corestore/swarm → 完整释放 |
| High | H1 | 配置损坏即永久丢失 → 改名保留 `.broken-<ts>` |
| High | H2 | 配置非原子写 → tmp + rename |
| High | H3 | writer 同步并发 + 目录缺失误 prune → 串行化 + 存在性守卫 |
| High | H4 | reader 角色无法启动 → `startChannel` 支持 reader |
| High | H5 | 无法加入陌生频道 → 按 drive key 注册为 reader |
| High | H6 | 删除不传播到 reader → writer prune + reader manifest 比对 |
| High | H7 | `clearChannelData('local')` 不删数据、退出不先停机 → 真删 + 先停后清 |
| High | H8 | Bootstrap 走 CDN → 本地打包引入 |
| High | H9 | 打包链断裂（版本探测 / lockfile / 依赖裁剪）→ 全部打通并验证 |
| Medium | M1 | macOS 关窗后复活成"空服务" → darwin 不销毁服务 + handler 幂等注册（**仅代码层面，macOS 未实机验证**） |
| Medium | M2 | 锁清理打错文件 + 错误匹配过宽 → 并入 C5 |
| Medium | M3 | CLI 不退出 / TUI 退出不等清理 → 一次性命令退出 + SIGINT 优雅关闭 |
| Medium | M4 | `set-data-path` 只打印不生效 → 真正写入并落盘 |
| Medium | M5 | 状态轮询同步全目录扫描 → 异步测量 + TTL 缓存 |
| Medium | M6 | Info 弹窗列表与计数不符、实为本地扫描 → 区分本地文件与 drive 条目 |
| Medium | M7 | 重命名把子目录文件挪到频道根 → 保留原目录 |
| Medium | M8 | `addFile` 把负载写成 `"{}"` → 类型校验 + 正确编码 |
| Low | — | 删除死代码 `sanitizePath`、未使用的 `writerMirror`；修正 sizeCache 归属；TUI 去掉恒 0 的 DHT 列；preload 补 `removeListener` |
| 额外 | — | `createChannel` 同名覆盖不再 rmSync 旧 storage（改名保留） |
| 额外 | — | HOME 指向空目录时 Chromium 启动即崩 → `ensureHomeSkeleton()` 预建目录骨架 |
| 额外 | — | IPC 频道名单三处重复定义 → 收敛到 `shared/channels.json` 单一来源，删除 `config:get` / `config:set` / `peer:list` / `peer:disconnected` 死频道 |
| 额外 | — | v1.0.1：新增 About 页面（顶栏 `Channels` 右侧入口）与 `app:version` 频道，版本号由主进程上报；版本号统一升到 1.0.1 |
| 额外 | — | v1.0.2：作者名改为 openroc；许可与仓库根 LICENSE 对齐为 Apache-2.0，并把许可正文随安装包分发 |
| 额外 | — | TUI 复审：输入框拿不到焦点 / `Ctrl-C` 在读键期间失效 / `leave` 只发事件不执行 / `start`·`stop`·`delete` 缺失 / 极小终端布局越界 → 显式聚焦 + program 级 `Ctrl-C` + `leaveChannelNow` 两段确认 + 补齐命令分支 + 最小面板高度兜底 |
| 额外 | — | TUI 日志面板鼠标滚轮无效（`contrib.log` 是 `interactive: false` 的 List，blessed 自带滚轮走 `select()` 直接 return）→ 自己监听 `element wheelup` / `element wheeldown` 并用 `scrollTo()` 精确设置 `childBase`，每格 3 行，用户上滚后新日志不再抢走视图 |
| 额外 | — | TUI 频道表格超出面板高度的行被直接截断（`contrib.table` 内层同样是 `interactive: false` 的 List，blessed 自带滚轮无效）→ 屏幕级监听滚轮、按鼠标位置判定面板，`_tableOffset` 维护视图窗口，每格 3 行，边框标题显示可见的频道范围 |
| 额外 | — | CLI 新增 `--daemon`：**无屏常驻模式**，按配置里的 `wasRunning` 恢复频道并持续运行，日志带时间戳、状态摘要只在变化时写，收到 SIGINT/SIGTERM 优雅停机（退出码 0），与 `--screen` 互斥 |
| 额外 | — | 跨机器「join 后长期 Peers 0」既看不见也不会自愈 → 暴露 `peersDiscovered` / `discovery` 状态（TUI `info` 面板 + 桌面端卡片与详情弹窗）+ 0 peer 看门狗（强制 DHT 重查，60s→10min 退避）+ 启动超时（30s，超时也置 running 并记 `timeout`） |

### 12.1 代码评审修复（2026-12-30，`docs/CODE_REVIEW.md`）

一次完整的代码评审共 25 条发现，按 P0/P1/P2/P3 四批修复。原始描述与复现场景保留在 `docs/CODE_REVIEW.md`。

| 批次 | 编号 | 一句话 |
|------|------|--------|
| P0 | F-01 | `setDataPath()` 真正迁移频道存储、本地目录与 manifests，失败整体回滚 |
| P0 | F-02 | 删除链路不再吞错误：锁冲突或删除失败时保留配置与实例并向上返回错误 |
| P0 | F-03 | 新增本地目录占用表：禁止与 `dataPath`、盘符根、其它频道的 storage/localDataFolder 重叠 |
| P0 | F-04 | 同名频道改为大小写不敏感查重 + 默认拒绝，`--replace` / GUI 二次确认后才替换 |
| P0 | F-05 | reader 删除传播不再递归删除用户自放文件：目录条目只删空目录，文件用非递归 unlink |
| P1 | F-06 | CLI 各命令检查返回值，失败输出错误并以退出码 1 结束，不再永久挂起 |
| P1 | F-07 | writer 的 `doneFindingPeers()` 移入 `try/finally`，成功路径也恰好释放一次 |
| P1 | F-08 | TUI `start` 检查返回值；退出关闭超时从 2s 延长到 10s，超时明确警告存储锁 |
| P1 | F-09 | `close()` 先 await 各频道启动链再统一停止；`joinChannel` 的 `startChains` 条目及时清理 |
| P1 | F-10 | 看门狗改为 `Promise.allSettled` 并发刷新，每频道独立 20 秒超时 |
| P1 | F-11 | Electron 启动失败弹错误框并退出；`before-quit` 在服务未真正关闭时一律阻止退出 |
| P1 | F-12 | `_listChannelFiles` 改为异步有界遍历（深度 24 / 条目 20000），不再阻塞主进程 |
| P2 | F-13 | dev 模式的 IPC 信任域收紧为固定 origin（localhost:5173），渲染进程改为 sandbox 运行 |
| P2 | F-14 | 写入本地目录的文件名分段规范化并逐级检查符号链接，拒绝 Windows 保留设备名 |
| P2 | F-15 | `channel:clear` 校验 `clearType` 白名单并在主进程弹二次确认 |
| P2 | F-16 | 频道信息面板按请求序号取舍响应，旧响应不再覆盖新状态 |
| P2 | F-17 | 文件树合并目录优先于同名文件，`..` / `.` / 空段被过滤 |
| P2 | F-18 | IPC 通道按调用方向分组（invoke / send / on），preload 按组校验并报告通道表漂移 |
| P2 | F-19 | 配置的频道条目逐条校验，坏条目跳过并备份原文件；存储路径必须是绝对路径 |
| P2 | F-20 | drive 截断提示补上条目总数；`set-name` 改用原始参数解析 |
| P3 | F-21 | 新增 `node:test` 套件（backend / desktop）与 CI 工作流 `.github/workflows/test.yml` |
| P3 | F-22 | 移除无用依赖 `log4js` / `electron-updater`，统一 `hyperswarm` 版本区间，同步 lockfile |
| P3 | F-23 | README 与本文档按实现修订：TUI 命令表、限制清单、依赖与安全说明 |
| P3 | F-24 | 配置写入加锁文件 + 临时文件 + fsync + rename，跨进程不互相覆盖 |
| P3 | F-25 | `readBackendManifest()` 改为多候选回退 + 警告日志，不再吞掉所有错误 |

测试规模：backend 55 项、desktop 24 项，全部为无外部依赖的纯函数用例（paths / config / validate / format / command-args / manifest / trust / ipc-validation / fileTree）。

---

## 13. 一句话总结

HyperDistribute = **Hyperdrive 提供的版本化 P2P 文件通道** + **MirrorDrive 提供的目录镜像** + **Hyperswarm 提供的网络发现**；`ChannelService` 是唯一业务内核（被 TUI 与 Electron 共享），上层只做"配置持久化 + IPC 桥 + UI"。
