# HyperDistribute v1.0.5

**这一版修完了代码评审剩下的全部 20 条发现（P1 七条、P2 八条、P3 五条）：CLI 失败不再假装成功也不再永久挂起，Electron 退出不再抢在存储释放之前，dev 模式的 IPC 信任域收紧到固定端口，配置文件写入加上跨进程锁与 fsync，仓库第一次有了自己的测试套件并进了 CI。**

- Tag: `v1.0.5`
- License: Apache-2.0
- 上一版：v1.0.4（已修完 P0 的五条数据丢失级问题）

---

## 亮点

### P1 —— 可靠性（F-06 ~ F-12）

#### F-06：CLI 失败不再假装成功，也不再永久挂起

**问题**：`--start-channel` / `--join-channel` 在存储被锁、key 非法时返回 `false`，CLI 却照样打印 "Channel ... is running. Press Ctrl+C to stop." 并进入无限等待；`--create-channel` / `--delete-channel` / `--set-data-path` 也忽略失败返回值，始终以退出码 0 结束。

**修复**：每个命令都检查返回值，失败时输出错误并以退出码 **1** 结束，绝不进入 `runUntilInterrupted()`。

#### F-07：writer 成功路径也会释放 peer 计数

`doneFindingPeers()` 被移入 `try/finally`，任何退出路径都恰好调用一次，replicator 不再长期停在「仍在寻找 peer」状态。

#### F-08：TUI `start` 检查返回值；退出等待变长

`start` 失败不再打印「已启动」。关闭超时从 2 秒延长到 10 秒，超时未关完时明确警告「存储可能仍被锁定，下一次启动可能报锁错误」。

#### F-09：关闭与启动不再竞态

`close()` 先对每个频道等待其启动链完成再统一停机；`joinChannel` 写入的 `startChains` 条目在 settled 后删除，Map 不再无限增长。

#### F-10：看门狗并发刷新

刷新改为 `Promise.allSettled` 并发执行，每频道独立 20 秒超时；一个频道的慢查询不再阻塞其它频道，单频道异常也不中断整轮。

#### F-11：Electron 的退出与启动失败路径

- 启动失败（`ChannelService` 初始化或 require 出错）现在弹错误框并以退出码 1 退出，不再「什么都没发生」；
- `before-quit` 在服务没有真正关闭时一律 `preventDefault()` 并等待关闭完成，存储锁不会来不及释放；
- `setLogger` 前移到 `initialize()` 之前，自动启动阶段的日志也带上了来源前缀。

#### F-12：信息弹窗不再阻塞主进程

`_listChannelFiles` 改为异步有界遍历（深度上限 24、条目上限 20000、8 路并发、不跟随符号链接）；同一频道的目录大小扫描不再重复发起。

### P2 —— 安全边界与前后端一致性（F-13 ~ F-20）

#### F-13：dev 模式的 IPC 信任域收紧

开发模式下**任意** localhost 端口都被当作可信来源，本机任意进程提供的页面都能借 preload 调用 `channel:*`（创建/删除频道、删文件）。现在只信任固定 origin `http://localhost:5173` 与 `http://127.0.0.1:5173`，渲染进程同时改为 **sandbox 运行**。

#### F-14：写入本地目录的文件名安全加固

文件名改为分段规范化并逐级检查符号链接；Windows 保留设备名（`CON`、`NUL`、`COM1` …）、控制字符与 NUL 一律拒绝。

#### F-15：清空频道数据需要确认

`channel:clear` 现在校验 `clearType` 白名单（`all` / `storage` / `local`），并在主进程弹出二次确认框；取消即终止，不删除任何数据。

#### F-16：频道信息面板不再被旧响应覆盖

每次刷新分配一个请求序号，只有最新请求的结果可以写入界面，慢请求返回会被丢弃。

#### F-17：文件树合并的边界

同一路径先作为文件、后作为目录出现时按「目录优先」稳定处理；路径中的 `..`、`.` 与空段被过滤，条目不会越出频道根目录。

#### F-18：IPC 通道按调用方向分组

通道表拆成 invoke / send / on 三组，preload 按组分别校验；通道表出现遗漏或重复时直接报告漂移。白名单粒度符合最小权限。

#### F-19：配置条目逐条校验

单条频道的 `key` / `storage` / `role` / `localDataFolder` 全部校验：坏条目被跳过、原文件备份为 `config.json.invalid-<时间戳>` 后回写净化结果；存储路径必须是绝对路径，不会再在当前工作目录意外创建存储。

#### F-20：TUI 文本与参数解析的边界

drive 列表被截断时提示里补上真实条目总数；`set-name` 改用原始参数解析，**含空格或以 `--` 开头的频道名不再被截断**。

### P3 —— 工程化、测试与文档（F-21 ~ F-25）

#### F-21：仓库第一次有了测试套件，并进了 CI

- backend 新增 6 个测试文件（**55 例**）：路径处理、配置读写与加锁、校验、格式化、命令解析、包信息读取；
- desktop 新增 3 个测试文件（**24 例**）：IPC 信任判定、IPC 载荷校验、文件树；
- 根目录 `npm test` 一键跑两套；新增 `.github/workflows/test.yml`，在 push 与 pull request 时于 Ubuntu 与 Windows 上以 Node 24 运行。测试只加载仓库里的文件，**刻意不安装任何依赖**。

#### F-22：清理无用依赖

删除 backend 与 desktop 中零引用的 `log4js`、desktop 中零引用的 `electron-updater`；`hyperswarm` 的版本区间统一为 `^4.12.1`；lockfile 同步后净减 14 个包。

#### F-23：文档与实现对齐

README 的 TUI 命令表补齐到实际 21 条命令（含 `--desc` / `--folder` / `--filter` / `--limit` / `--yes` 与 id 前缀缩写规则），修正「锁定存储绝不删除」的绝对化表述，补充配置原子写与「应用不含自动更新机制」，并新增 Tests 章节。`docs/ARCHITECTURE.md` 与英文版 `docs/ARCHITECTURE.en.md` 的目录结构、已知限制与修复记录同步修订。

#### F-24：配置文件写入加锁 + fsync

`config.json` 的写入流程改为：锁文件独占（进程已死或超时的陈旧锁自动接管）→ 写临时文件 → `fsync` → `rename` → 尽力 fsync 目录。两个进程共用同一数据目录时不会互相覆盖配置；拿不到锁时返回失败并输出英文错误，不再静默覆盖。

#### F-25：`readBackendManifest()` 不再吞掉所有错误

改为按候选顺序回退读取包信息（backend → 上级 → desktop → 上一级），全部失败时 `warn` 出所有候选路径，便于定位打包布局问题。

---

## 行为变更（升级前请留意）

| 变更 | 以前 | 现在 |
| --- | --- | --- |
| dev 模式的本地来源信任 | 任意 localhost 端口 | **只有 localhost:5173 / 127.0.0.1:5173** |
| 渲染进程沙箱 | `sandbox: false` | **`sandbox: true`** |
| CLI 失败时的退出码 | 0（并可能永久挂起） | **1**，且打印英文错误 |
| 清空频道数据 | 直接执行 | **校验类型 + 主进程二次确认** |
| 配置文件写入 | 临时文件 + rename | **加锁 + fsync**，跨进程不互相覆盖 |
| 写入本地目录的文件名 | 只去掉开头分隔符 | **分段规范化 + 符号链接检查**，拒绝保留设备名 |
| 损坏的配置条目 | 整体保留，可能导致启动失败 | **逐条校验**，坏条目跳过并备份原文件 |

---

## 验证

| 项目 | 结果 |
| --- | --- |
| backend 测试（`node --test`） | **55 / 55** |
| desktop 测试（`node --test`） | **24 / 24** |
| `node --check`（后端 5 个 + 桌面端 4 个文件） | 通过 |
| 类型检查 | `vue-tsc --noEmit` —— 0 错误 |
| 构建 | `vite build` —— exit 0 |
| 依赖一致性 | `npm ci --dry-run` —— 通过，lockfile 与 package.json 一致 |

> 测试只覆盖无外部依赖的纯函数。**没有做真实 P2P 联调**；`channel.js` / `screen.js` 依赖 hyperdrive、blessed、mirror-drive 与真实网络，尚未进入自动化覆盖范围。

---

## 安装

- **Windows x64 安装包**：`HyperDistribute.Setup.1.0.5.exe`
- **免安装 zip**：`HyperDistribute-1.0.5-win.zip`
- **macOS**：`HyperDistribute-1.0.5-arm64.dmg` / `HyperDistribute-1.0.5-x64.dmg`（未签名、未公证）

从源码构建：

```bash
cd hyperdistribute
npm install

cd desktop
npm run prepare:backend   # 把 backend/shared 源码 vendored 进 vendor/
npm run generate:icons    # build/icon.png、icon.ico、build/icon.icns
npm run build             # electron-builder → dist_release/
```

> npm 11 默认不跑安装脚本。若 Electron 二进制或 esbuild / vue-demi 的 postinstall 步骤缺失，手动补跑：
> `node node_modules/electron/install.js`、`node node_modules/esbuild/install.js`、`node node_modules/vue-demi/scripts/postinstall.js`。

---

## 已知限制

评审里的 25 条发现至此全部处理完毕，下面这些仍然存在：

- **安装包未做代码签名**：Windows 会显示「未知发布者」；macOS DMG 未签名未公证，首次启动需右键「打开」或 `xattr -cr`。
- macOS DMG 由 CI 构建并发布，但**没有在真实 Mac 上运行验证过**。
- 渲染层不能通过 IPC 读写 `config.json`（`config:get` / `config:set` 未实现）。
- GUI 的 Join 弹窗要求填写本地文件夹，而后端本可以自动生成 `reader_*` 目录。
- `peer:connected` 事件未被渲染进程消费，peer 上线没有 UI 反馈。
- 核心业务逻辑（`channel.js` / `screen.js`）仍无自动化覆盖。
- 应用**不含自动更新机制**：新版本需从本页面手动下载安装。

**本次新增的未验证项**：`sandbox: true` 与 `before-quit` 的实际运行时序未在真实 Electron 中跑过；桌面端同名替换的二次确认弹窗只做了代码级检查，**未做端到端点击验证**；NSIS 安装包**未做真实安装验证**。

---

## 文档

- `docs/CODE_REVIEW.md` —— 25 条发现的完整评审（本版修完其中的 P1 / P2 / P3 共 20 条，P0 五条见 v1.0.4）。
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.en.md` —— 模块文档、发现语义与 §12.1 修复记录。
- `README.md` —— 命令表、CLI 用法、测试说明与安全说明已同步本版行为。

---

Apache-2.0
