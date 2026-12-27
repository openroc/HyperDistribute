# HyperDistribute v1.0.2

**这次发布补齐了 About 页面与包元数据，并把许可与仓库根的 LICENSE 对齐。** 自 v1.0.0 以来的界面改动、缺陷修复与许可修正一并发布（v1.0.1 曾打过标签，但没有单独发过 Release）。

- Tag: `v1.0.2`
- License: Apache-2.0
- 上一版：v1.0.0

---

## 亮点

### About 页面

- 顶栏 `Channels` 右侧新增 `About` 入口，显示**当前正在运行的这个构建**的版本、许可与作者。
- 版本号不是写死在渲染层里的：主进程新增 `app:version` 频道（白名单仍在 `shared/channels.json` 这一个来源里），返回 `app.getVersion()` 以及 manifest 里的 description / license / author，渲染层通过 `api.app.version()` 读取。
- 同页列出运行时：Electron、Chromium、Node.js、平台、架构。
- 「本次更新内容」随版本号变化，发布即可看到这一版改了什么。

### 包元数据修正

- **作者改为 `openroc`**（此前 manifest 里写的是 `xtrader`）。
- **许可改为 Apache-2.0**。仓库根的 `LICENSE` 从初始提交起就是 Apache License 2.0，但三个第一方 manifest、lockfile 自有条目、README 与 v1.0.0 发布说明都写着 MIT —— 现在全部对齐。
- **许可正文随安装包与免安装 zip 一同分发**（`resources/LICENSE`，与仓库根文件逐字节一致），满足 Apache-2.0 §4(a) 对分发副本的要求；依赖自带的许可文件也照旧打进 asar。

### 桌面端界面

- **窗口是固定框架**：导航栏固定不动，只有内容区独立滚动，文档本身不再滚动。
- **内容区滚动条隐藏**，滚动时出现一条 4px 的细指示条，停滚 800ms 后淡出。
- **频道按角色分组**，每个频道可以带一句描述，描述会持久化到配置里、重启后仍在。
- **运行中的频道显示已连接的节点数**。

### 自 v1.0.0 以来的缺陷修复

- **P0 / P1**：目录越界写入、启动竞态、离开频道的残留状态。
- **M2 / M4 / M7 / M11**：校验 IPC 发送方、关闭失败不再崩溃、删除的二次确认、删除前先解析真实路径。
- **P2 / P3**：界面卡顿、swarm 泄漏、节点数不准、IPC 契约收敛到单一来源。
- **恢复**：频道信息里新增「从 drive 恢复」按钮；drive 读不出来时如实报错，而不是当成空目录。
- 频道描述的写入、清理与重启后恢复。

---

## 验证

| 项目 | 结果 |
| --- | --- |
| 单元测试 | 50 / 50 |
| 描述持久化 | 24 / 24 |
| P2 / P3 契约 | 27 / 27 |
| M2 / M4 / M7 / M11 | 35 / 35 |
| 端到端 | 19 / 19 |
| 契约（源码 / asar） | 50 / 50、74 / 74 |
| 打包版界面（滚动 / 描述 / 滚动条） | 22 / 22、24 / 24、18 / 18 |
| About 页面 | 17 / 17 |
| 许可（manifest / resources/LICENSE / zip） | 7 / 7 |

> 界面结论来自 DOM 与计算样式读取、DevTools 协议实测与截图像素级分析，不是人工目视。

---

## 安装

- **Windows x64 安装包**：`HyperDistribute Setup 1.0.2.exe`
- **免安装 zip**：`HyperDistribute-1.0.2-win.zip`

也可以从源码构建：

```bash
cd hyperdistribute
npm install

cd desktop
npm run prepare:backend   # vendor backend/shared 源码 -> vendor/
npm run generate:icons    # build/icon.png, icon.ico, icon.icns
npm run build             # electron-builder -> dist_release/
```

> npm 11 默认不执行 install 脚本。若 Electron 二进制或 esbuild / vue-demi 的 postinstall 没跑，手动执行：
> `node node_modules/electron/install.js`、`node node_modules/esbuild/install.js`、`node node_modules/vue-demi/scripts/postinstall.js`。

---

## 已知限制

- 安装包**未签名**，Windows 会显示「未知发布者」。
- 目前只验证了 Windows x64 构建；macOS 的 DMG 已配置但未验证。
- 仓库根 `LICENSE` 里的版权归属仍是模板占位 `Copyright [yyyy] [name of copyright owner]`，待确定权利人后填写。
- 界面上的许可名显示为 SPDX 标识 `Apache-2.0`，完整正文在安装目录的 `resources/LICENSE`。

---

## 赞助

HyperDistribute 是自由开源项目。如果它帮你省下了时间或带宽，一份小额捐助能帮忙维持维护。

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

## 本次发布包含的提交

短哈希，后接仓库里记录的提交标题：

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
