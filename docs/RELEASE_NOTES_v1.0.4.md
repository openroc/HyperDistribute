# HyperDistribute v1.0.4

**这一版修掉了代码评审里的五条 P0 数据丢失级问题：reader 的删除传播不再误删用户自己放进目录的文件，删除频道失败时不再悄悄丢掉配置，本地目录不能与数据目录互相嵌套，切换数据目录会真的把频道一起搬过去，同名频道不再被静默替换。**

- Tag: `v1.0.4`
- License: Apache-2.0
- 上一版：v1.0.3

---

## 亮点

这一版只改数据安全相关的行为，界面与协议没有变化。

### F-05：reader 不再删除用户自己放的文件

**问题**：reader 把 drive 镜像到本地目录时，会把 drive 里的**目录条目**也记进清单。writer 删除一个目录时，清单里那个目录条目命中，本地对应的整个目录就被递归删除 —— 包括用户自己放进去、从未同步自 drive 的文件。

**修复**：

- 清单**只记录来自 drive 的文件**，目录条目不再进清单；
- 目录条目命中时**只尝试删除空目录**（`rmdir`），非空目录保留并写一条日志，**任何情况下都不再递归删除目录**；
- 文件删除改为非递归 `unlink`；
- 旧版本留下的、含目录条目的清单仍能正常读取。

### F-02：删除失败不再吞掉错误

**问题**：`deleteChannel` / `clearChannelData` / `leaveChannelNow` 在 Windows 上遇到被占用的存储时，`rmSync` 抛错被 `catch (_) {}` 吃掉，随后照常删掉配置条目 —— 用户的数据变成界面上再也够不着的孤儿目录。`clearChannelData` 甚至不先停频道，能在频道运行期间直接删掉正在被使用的目录。

**修复**：

- 新增统一的存储删除入口，先等待启动链、再安全停频道，然后才删；
- 识别「存储被锁」这类错误，**删除失败即保留配置与实例并把错误返回给上层**，绝不静默成功；
- `clearChannelData` 现在先停频道再清理；
- TUI / CLI / 桌面端三处都检查返回值：失败就打印错误并以非 0 退出码结束，不再报告成功。

### F-03：本地目录与数据目录不能互相嵌套

**问题**：本地目录可以指向数据目录本身或另一个频道的目录。此时执行「删除本地副本」会把 `data/` 下**所有频道的存储与清单**一起清空。

**修复**：维护一张路径占用表，本地目录等于或包含数据目录、等于盘符根、或与其它频道的存储/本地目录重叠时一律拒绝。清理函数本身也加了边界断言，拒绝删除数据目录及其祖先。

### F-01：切换数据目录会真的把频道搬过去

**问题**：`setDataPath` 只改了一个配置字段，**既有频道仍然用旧目录运行**，而清单却按新目录读写 —— 结果是删除传播静默失效，同时在数据目录下留下一堆与实际存储对不上的幽灵清单。

**修复**：`setDataPath` 现在是真正的迁移流程 —— 停止所有运行中的频道 → 迁移每个频道的存储、本地目录与清单目录 → 更新配置与实例路径 → 写配置。任一步失败即整体回滚，配置保持原样。跨盘移动时自动降级为「复制后删除」。

### F-04：同名频道不再被静默替换

**问题**：用 `createChannel` 建同名频道会静默停掉旧频道、删掉旧配置、把旧存储改名了事；改名失败时只打条日志，旧配置照样被删，旧数据变成孤儿。查重还是**区分大小写**的，所以 Windows 上 `MyFiles` 和 `myfiles` 会落到同一个目录。

**修复**：

- 查重改为**大小写不敏感**，与「改频道名」的规则对齐；
- 同名默认**拒绝**并返回冲突信息，需要显式 `replaceExisting` 才替换；
- 替换时若旧存储改名失败，**回滚已改名的条目并中止**，旧配置保留；
- 新频道的默认本地目录会避开被替换频道的旧目录。

### 上层联动

- **TUI**：`create` 支持 `--replace`；遇到同名会弹确认框，默认「否」；`delete` / `set-data-path` 检查返回值，失败打印错误。
- **CLI**：新增 `--replace`；`--create-channel` 拒绝同名（大小写不敏感）。
- **桌面端**：创建弹窗命中同名时弹二次确认框；后端报冲突时带 `replaceExisting` 重试一次（只重试一次）。
- **README**：命令表与安全说明同步了 `--replace`、数据目录迁移语义，以及「本地目录不得与数据目录重叠」「reader 只删除来自 drive 的文件」两条约束。

---

## 行为变更（升级前请留意）

| 变更 | 以前 | 现在 |
| --- | --- | --- |
| 切换数据目录 | 只改配置，频道留在旧目录 | **连频道一起迁移**，失败整体回滚 |
| 同名频道 | 静默替换旧频道 | 默认拒绝并提示，需要 `--replace` / 二次确认 |
| 删除频道失败 | 静默删掉配置 | **保留配置与实例**，报错并返回非 0 退出码 |
| 清理本地副本 | 可清空其它频道的目录 | 与数据目录重叠的目录**根本创建不出来** |
| reader 删除传播 | 可能删掉用户自放的文件 | 只删来自 drive 的文件；目录永不递归删除 |

---

## 验证

| 项目 | 结果 |
| --- | --- |
| P0 行为探针（修复态） | **32 / 32** |
| 同一探针对 v1.0.3 基线对拍 | 11 / 30；F-05 在基线上真实复现了用户文件被删 |
| `node --check`（channel.js / main.cjs / ipc-handlers.js） | 通过 |
| 类型检查 | `vue-tsc --noEmit` —— 0 错误 |
| 构建 | `vite build` —— exit 0 |

> 探针用桩件替换了 hyperdrive / corestore / hyperswarm / localdrive / mirror-drive / chokidar，覆盖的是后端逻辑分支；**没有做真实 P2P 联调**。

---

## 安装

- **Windows x64 安装包**：`HyperDistribute Setup 1.0.4.exe`
- **免安装 zip**：`HyperDistribute-1.0.4-win.zip`
- **macOS**：`HyperDistribute-1.0.4-arm64.dmg` / `HyperDistribute-1.0.4-x64.dmg`（未签名、未公证）

从源码构建：

```bash
cd hyperdistribute
npm install

cd desktop
npm run prepare:backend   # 把 backend/shared 源码 vendored 进 vendor/
npm run generate:icons    # build/icon.png、icon.ico、icon.icns
npm run build             # electron-builder → dist_release/
```

> npm 11 默认不跑安装脚本。若 Electron 二进制或 esbuild / vue-demi 的 postinstall 步骤缺失，手动补跑：
> `node node_modules/electron/install.js`、`node node_modules/esbuild/install.js`、`node node_modules/vue-demi/scripts/postinstall.js`。

---

## 已知限制

**这一版只修了 P0。** 评审里剩下的 20 条发现（P1 7 条、P2 8 条、P3 5 条）都还在，其中下面这几条仍然存在：

- **CLI 启动/加入频道不检查返回值**（F-06）：启动失败仍会打印 "is running" 并永久等待，退出码 0。
- **writer 成功路径不释放 `findingPeers()`**（F-07）：replicator 会长期停在「仍在寻找 peer」状态。
- **TUI `start` 忽略返回值、退出超时后强退**（F-08）：可能留下锁文件。
- **`close()` 与进行中的启动存在竞态**（F-09）；**看门狗串行刷新**（F-10）：一个慢查询阻塞所有频道。
- **Electron 退出路径与启动失败处理不完备**（F-11）；**GUI 信息弹窗的同步目录遍历阻塞主进程**（F-12）。
- **dev 模式放行任意 localhost 端口**（F-13）、**`addFile()` 路径净化不完整**（F-14）、**`channel:clear` 无 `clearType` 白名单**（F-15）。
- **仓库仍无测试套件**（F-21）：本轮的 32 项探针跑在仓库外，没有进 CI。

沿用 v1.0.3 的限制：

- **安装包未做代码签名**：Windows 会显示「未知发布者」；macOS DMG 未签名未公证，首次启动需右键「打开」或 `xattr -cr`。
- macOS DMG 由 CI 构建并发布，但**没有在真实 Mac 上运行验证过**。
- 渲染层不能通过 IPC 读写 `config.json`（`config:get` / `config:set` 未实现）。
- GUI 的 Join 弹窗要求填写本地文件夹，而后端本可以自动生成 `reader_*` 目录。

**本次新增的未验证项**：桌面端同名替换的二次确认弹窗只做了代码级检查，**未做端到端点击验证**；NSIS 安装包**未做真实安装验证**。

---

## 文档

- `docs/CODE_REVIEW.md` —— 25 条发现的完整评审（本版修了其中 5 条 P0）。
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.en.md` —— 模块文档与发现语义。
- `README.md` —— 命令表、CLI 用法与安全说明已同步本版行为。

---

Apache-2.0
