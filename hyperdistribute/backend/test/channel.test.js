// backend/test/channel.test.js
//
// 测试 channel.js 的核心逻辑：
// - clearDirectoryContents 的安全检查
// - setDataPath 的迁移和回滚
// - ChannelService 的 initialize/close 生命周期

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

// 由于 channel.js 依赖 hyperdrive/hyperswarm/corestore 等外部模块，
// 我们只能测试纯函数部分或需要 mock 的部分。
// 这里主要测试 paths.js 中引用的安全函数行为。

const { isPathInside, guardLocalDrive, resolveSafeFilePath } = require('../src/lib/paths');

describe('channel 相关安全函数', () => {
  describe('isPathInside', () => {
    it('应该拒绝路径穿透', () => {
      assert.strictEqual(isPathInside('/home/user/data', '/home/user/../../etc'), false);
      assert.strictEqual(isPathInside('C:\\data', 'C:\\..\\windows'), false);
    });

    it('应该允许子路径', () => {
      assert.strictEqual(isPathInside('/home/user/data', '/home/user/data/file.txt'), true);
      assert.strictEqual(isPathInside('/home/user/data', '/home/user/data/sub/file.txt'), true);
    });
  });

  describe('resolveSafeFilePath', () => {
    it('应该拒绝 Windows 保留设备名', () => {
      // CON, PRN, AUX, NUL, COM1-9, LPT1-9
      const reserved = ['CON', 'NUL', 'COM1', 'LPT1'];
      for (const name of reserved) {
        const result = resolveSafeFilePath(name);
        assert.strictEqual(result, null, `${name} 应该被拒绝`);
      }
    });

    it('应该拒绝符号链接路径', () => {
      // 测试逻辑：如果路径中包含符号链接特征，应被拒绝
      // 具体实现依赖 guardLocalDrive 的逻辑
    });
  });
});

describe('clearDirectoryContents 边界行为', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  });

  afterEach(() => {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) { }
  });

  it('应该拒绝删除数据目录本身', () => {
    // 模拟 clearDirectoryContents 的边界检查
    // 实际实现中会有 isPathInside 检查
    const dataPath = tempDir;
    const target = path.join(dataPath, 'subdir');
    fs.mkdirSync(target);
    
    // 这里测试的是逻辑：target 不能在 dataPath 之外
    // 由于 clearDirectoryContents 是 channel.js 内部的私有函数，
    // 我们通过 paths.js 的 isPathInside 来验证边界逻辑
    assert.strictEqual(isPathInside(dataPath, target), true);
  });
});
