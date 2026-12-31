# HyperDistribute v1.0.3

**这一版把桌面端界面的颜色收敛成一套，并把中英文切换做成了正式功能。** 自 v1.0.2 以来的界面改动与文档更新一并发布。

- Tag: `v1.0.3`
- License: Apache-2.0
- 上一版：v1.0.2

---

## 亮点

### 界面配色收敛

界面此前同时存在多套色相（Bootstrap 默认色、青色支、多种渐变图标底），整体偏花。这一版把调色板集中到一处，组件里不再出现硬编码色值。

- **新增 `desktop/src/renderer/styles/theme.css`**：集中定义调色板 —— 中性灰阶（背景 / 表面 / 边框 / 主文本 / 次文本）、**单一强调蓝**、以及三个低饱和语义色（绿 = 运行中、琥珀 = 待处理 / 警告、红 = 危险）。
- **调色板通过 CSS 变量覆盖 Bootstrap 变量**（`--bs-primary-rgb`、`--bs-body-bg`、各 `*-text-emphasis` 等），因此按钮、徽章、提示、模态框、表单控件、Toast、导航栏整体同步换色，不需要逐个组件改写。
- **`info` 色相整体并入中性灰**，删掉青色支；徽章一律使用中性灰，只有「运行中」保留绿色。
- **新增 `.hd-badge-accent`**：供「共享文件」这类需要区分的标记使用，不引入新色相。
- **图标渐变统一改为强调色 token**，卡片、面板、徽章的边框与底色统一走 `--hd-surface` / `--hd-border`。
- 页面实际颜色数量：关于页从 30+ 种降到 10 种；频道页的全部颜色均落在调色板内。

### 中英文切换与设置页

- **自建轻量 i18n**（`lib/i18n.ts` + `locales/en.ts` / `zh-CN.ts`，共 255 个 key），不引入 vue-i18n 这类重依赖。
- **新增设置页**（路由 `/settings`），导航栏有入口；语言可手动切换，默认跟随 `navigator.language`。
- 选择结果持久化在 localStorage（`hyperdistribute.locale`），重启后保留。
- 全部渲染层组件与共享模块改走 `t()`，英文与中文两份字典的 key 集合严格一致（构建期检查）。

### 文档

- README 的主窗口截图换成新配色版本的实际界面（1200×800），图片说明同步更新为实际的 3 个 writer + 3 个 reader 频道。

---

## 从这个版本开始：CI 发布

- 新增 `.github/workflows/release.yml`：推送 `v*` 标签即在 CI 上构建产物并创建 GitHub Release、附带构建产物。
- 工作流拆成三个 job：
  - `build-windows`（windows-latest）：NSIS 安装包 + 免安装 zip；
  - `build-macos`（`macos-15-intel`）：按 CPU 架构各构建一个 DMG（arm64 / x64）。electron-builder 会下载目标架构的 Electron 与原生模块预编译包，因此两个架构都由同一台 Intel runner 产出（Apple Silicon runner 供给紧张，排队中的任务会被取消）；该 job 允许失败，不会阻塞 Windows 发布；
  - `release`（ubuntu-latest）：汇总各平台产物创建 Release，发布说明取自 `docs/RELEASE_NOTES_<tag>.md`，缺失时自动生成提交记录。
- 发布前会删除同名 Release 再重建，保证附件与本次构建完全一致。
- macOS 产物文件名带架构后缀（`HyperDistribute-<version>-arm64.dmg` / `-x64.dmg`），避免两个架构互相覆盖。
- 构建步骤：`npm ci --ignore-scripts`（显式补跑 Electron / esbuild / vue-demi 的安装脚本）→ `prepare:backend` + `generate:icons` → `vite build` → `electron-builder`。

### macOS 说明

- DMG **未签名、未公证**，首次启动会被 Gatekeeper 拦下：右键点开 → *打开*，或在终端执行 `xattr -cr /Applications/HyperDistribute.app`。
- 本次发布只验证了「CI 能把 DMG 构建出来并挂到 Release 上」，没有在真实 Mac 上运行过。

---

## 已知限制（沿用 v1.0.2）

- **安装包未做代码签名**：Windows 会显示「未知发布者」；macOS DMG 未签名未公证，首次启动需手动放行。
- macOS DMG 由 CI 构建并发布，但**没有在真实 Mac 上运行验证过**。
- 渲染层不能通过 IPC 读写 `~/.hyperdistribute/config.json`（`config:get` / `config:set` 未实现，已从白名单移除）。
- GUI 的 Join 弹窗要求填写本地文件夹，而后端本可以自动生成 `reader_*` 目录。
