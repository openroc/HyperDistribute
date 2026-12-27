#!/usr/bin/env node
/**
 * prepare-backend.js
 *
 * 把 backend 与 shared 两个工作区整理成 Electron 应用可以在 asar 内直接 require 的布局：
 *
 *   desktop/vendor/backend/src/**      <- backend/src
 *   desktop/vendor/backend/package.json <- backend/package.json
 *   desktop/vendor/shared/**           <- shared
 *
 * 布局保证 backend/src/lib/channel.js 里的 `require('../../../shared/index.js')`
 * 在 vendor 下依然成立（vendor/backend/src/lib -> vendor/shared）。
 *
 * 运行期 npm 依赖不在这里复制：desktop/package.json 的 dependencies 已经列全了
 * 后端运行期依赖（hyperdrive / corestore / hyperswarm / localdrive / mirror-drive /
 * chokidar），由 electron-builder 打包时统一收集进 app.asar/node_modules。
 * node 解析会从 vendor/backend/src/lib 逐级向上找到 app.asar/node_modules，无需内嵌副本。
 *
 * 两点额外处理：
 *
 * 1) 只 vendor Electron 真正会用到的后端代码。backend/src/main.cjs（CLI 入口）与
 *    backend/src/lib/screen.js（blessed TUI）依赖 blessed / blessed-contrib，
 *    桌面 GUI 用不到，也不值得把 TUI 依赖打进安装包，因此排除。
 *
 * 2) electron-builder 的依赖树收集器（app-builder node-dep-tree）只认
 *    <projectDir>/package-lock.json。npm workspaces 把实体依赖提升到了仓库根的
 *    node_modules，所以这里把根 lockfile 暂存一份到 desktop/package-lock.json，
 *    让打包器能把根 node_modules 里的（含嵌套版本冲突的）依赖正确收进 asar。
 *
 * 用法：node scripts/prepare-backend.js
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DESKTOP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const SHARED_DIR = path.join(REPO_ROOT, 'shared');
const VENDOR_DIR = path.join(DESKTOP_DIR, 'vendor');

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', '.github', '.idea']);
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);

// 只随包分发桌面端会用到的后端代码；TUI 相关文件排除在外。
const BACKEND_SKIP_FILES = new Set(['main.cjs', 'screen.js']);

function log(msg) {
  process.stdout.write(`[prepare-backend] ${msg}\n`);
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return false;
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      copyDir(path.join(src, entry.name), path.join(dest, entry.name));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (BACKEND_SKIP_FILES.has(entry.name)) continue;
      fs.copyFileSync(path.join(src, entry.name), path.join(dest, entry.name));
    }
  }
  return true;
}

function copyFile(src, dest) {
  if (!fs.existsSync(src)) return false;
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
  return true;
}

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try { total += fs.statSync(p).size; } catch (_) { /* ignore */ }
      }
    }
  }
  return total;
}

function main() {
  if (!fs.existsSync(BACKEND_DIR) || !fs.existsSync(SHARED_DIR)) {
    console.error(`[prepare-backend] 找不到 backend/shared 目录: ${REPO_ROOT}`);
    process.exit(1);
  }

  rmrf(VENDOR_DIR);
  ensureDir(VENDOR_DIR);

  copyDir(path.join(BACKEND_DIR, 'src'), path.join(VENDOR_DIR, 'backend', 'src'));
  copyFile(path.join(BACKEND_DIR, 'package.json'), path.join(VENDOR_DIR, 'backend', 'package.json'));
  log('backend/src -> vendor/backend/src');

  copyDir(SHARED_DIR, path.join(VENDOR_DIR, 'shared'));
  log('shared -> vendor/shared');

  // 许可正文随包分发：Apache-2.0 §4(a) 要求随分发副本附带许可全文。
  // LICENSE 在 git 仓库根（npm 工作区根之上两级），也兼容放在工作区根的情况。
  const gitRoot = path.resolve(DESKTOP_DIR, '..', '..');
  const licenseSrc = [path.join(gitRoot, 'LICENSE'), path.join(REPO_ROOT, 'LICENSE')]
    .find((p) => fs.existsSync(p));
  if (licenseSrc) {
    copyFile(licenseSrc, path.join(VENDOR_DIR, 'LICENSE'));
    log(`LICENSE -> vendor/LICENSE (${licenseSrc})`);
  } else {
    console.warn('[prepare-backend] 警告：找不到 LICENSE 文件，安装包将不包含许可正文');
  }

  // 暂存仓库根 lockfile：electron-builder 的依赖树收集器只读 <projectDir>/package-lock.json
  const rootLock = path.join(REPO_ROOT, 'package-lock.json');
  const desktopLock = path.join(DESKTOP_DIR, 'package-lock.json');
  if (fs.existsSync(rootLock)) {
    fs.copyFileSync(rootLock, desktopLock);
    log(`package-lock.json -> desktop/package-lock.json (${(fs.statSync(desktopLock).size / 1024).toFixed(0)} KB)`);
  } else {
    console.warn('[prepare-backend] 警告：仓库根缺少 package-lock.json，electron-builder 将收集不到依赖');
  }

  // 自检 1：关键文件必须存在
  const required = [
    path.join(VENDOR_DIR, 'backend', 'src', 'lib', 'channel.js'),
    path.join(VENDOR_DIR, 'backend', 'src', 'lib', 'config.js'),
    path.join(VENDOR_DIR, 'shared', 'index.js'),
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) {
      console.error(`[prepare-backend] 自检失败，缺少 ${file}`);
      process.exit(1);
    }
  }

  // 自检 2：vendor 布局下 require('../../../shared/index.js') 必须成立
  const sharedIndex = require.resolve(path.join(VENDOR_DIR, 'shared', 'index.js'));
  const expected = path.resolve(path.dirname(VENDOR_DIR), '..');
  if (!fs.existsSync(sharedIndex)) {
    console.error('[prepare-backend] 自检失败：shared/index.js 无法解析');
    process.exit(1);
  }
  const channelSrc = fs.readFileSync(path.join(VENDOR_DIR, 'backend', 'src', 'lib', 'channel.js'), 'utf8');
  if (!channelSrc.includes("require('../../../shared/index.js')")) {
    console.error('[prepare-backend] 自检失败：channel.js 的 shared 相对引用被改动，相对层级会失效');
    process.exit(1);
  }

  const kb = (dirSize(VENDOR_DIR) / 1024).toFixed(0);
  log(`vendor 体积 ${kb} KB，完成。`);
}

main();
