// backend/test/config.test.js
//
// The configuration of the channels.
//
// The configuration can be edited by hand and it can be half written when
// the machine runs out of power. Every entry is therefore checked on its
// own, and a write is protected against a second process that writes at the
// same time.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The configuration is read from the home directory of the user - the tests
// must not touch the real one. The module has to be loaded after the
// environment is set, so the require comes after the assignment.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-config-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
// The wait for the lock is shortened - a test must not wait five seconds.
process.env.HD_CONFIG_LOCK_TIMEOUT_MS = '200';

const {
  CONFIG_PATH,
  LOCK_PATH,
  loadConfig,
  saveConfig,
  validateChannelEntry,
} = require('../src/lib/config.js');

const KEY = 'a'.repeat(64);

function entry(overrides) {
  return {
    name: 'my-channel',
    key: KEY,
    role: 'writer',
    storage: path.join(home, 'data', 'storage_1'),
    localDataFolder: path.join(home, 'data', 'my-channel'),
    ...(overrides || {}),
  };
}

test.after(() => {
  try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) { }
});

test('the configuration is read from the home of the test', () => {
  assert.strictEqual(CONFIG_PATH, path.join(home, '.hyperdistribute', 'config.json'));
});

test('validateChannelEntry accepts a complete entry', () => {
  assert.strictEqual(validateChannelEntry(KEY, entry()), null);
  assert.strictEqual(validateChannelEntry(KEY, entry({ name: undefined })), null);
});

test('validateChannelEntry refuses the incomplete entries', () => {
  assert.match(validateChannelEntry(KEY, null), /not an object/);
  assert.match(validateChannelEntry(KEY, entry({ key: 'nope' })), /64 hex/);
  assert.match(validateChannelEntry(KEY, entry({ role: 'owner' })), /neither/);
  assert.match(validateChannelEntry(KEY, entry({ storage: 'relative/path' })), /absolute path/);
  assert.match(validateChannelEntry(KEY, entry({ storage: undefined })), /absolute path/);
  assert.match(validateChannelEntry(KEY, entry({ localDataFolder: 'relative' })), /absolute path/);
  assert.match(validateChannelEntry(KEY, entry({ name: 42 })), /not a string/);
  // The id of the channel has to be the key of its drive.
  assert.match(validateChannelEntry('b'.repeat(64), entry()), /not the same/);
});

test('saveConfig writes the file and leaves no lock behind', () => {
  const cfg = { default_channel_id: null, data_path: '~/.hyperdistribute/data', channels: {} };
  assert.strictEqual(saveConfig(cfg), true);
  assert.strictEqual(fs.existsSync(CONFIG_PATH), true);
  assert.strictEqual(fs.existsSync(LOCK_PATH), false);
  const written = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  assert.deepStrictEqual(written.channels, {});
});

test('loadConfig reads back what was written', () => {
  const cfg = {
    default_channel_id: KEY,
    data_path: '~/.hyperdistribute/data',
    channels: { [KEY]: entry() },
  };
  assert.strictEqual(saveConfig(cfg), true);
  const loaded = loadConfig();
  assert.strictEqual(loaded.default_channel_id, KEY);
  assert.strictEqual(loaded.channels[KEY].name, 'my-channel');
});

test('loadConfig skips a broken entry and keeps a backup', () => {
  const broken = { ...entry(), key: 'nope', role: 'owner' };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({
    default_channel_id: KEY,
    data_path: '~/.hyperdistribute/data',
    channels: { [KEY]: broken },
  }, null, 2), 'utf8');

  const loaded = loadConfig();
  assert.deepStrictEqual(Object.keys(loaded.channels), []);
  // The default channel pointed at the broken entry - it is cleared.
  assert.strictEqual(loaded.default_channel_id, null);

  const backups = fs.readdirSync(path.dirname(CONFIG_PATH))
    .filter((name) => name.startsWith('config.json.invalid-'));
  assert.strictEqual(backups.length, 1);
  // The file on the disk is cleaned up as well - the next start must not
  // report the same broken channel again.
  const written = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  assert.deepStrictEqual(written.channels, {});
});

test('loadConfig keeps a config that is not valid JSON', () => {
  fs.writeFileSync(CONFIG_PATH, '{ this is not json', 'utf8');
  const loaded = loadConfig();
  assert.deepStrictEqual(loaded.channels, {});
  const broken = fs.readdirSync(path.dirname(CONFIG_PATH))
    .filter((name) => name.startsWith('config.json.broken-'));
  assert.strictEqual(broken.length, 1);
});

test('saveConfig refuses to write while another process holds the lock', () => {
  const cfg = { default_channel_id: null, data_path: '~/.hyperdistribute/data', channels: {} };
  assert.strictEqual(saveConfig(cfg), true);
  const before = fs.readFileSync(CONFIG_PATH, 'utf8');
  // A lock of a process that is alive - this process.
  fs.writeFileSync(LOCK_PATH, JSON.stringify({ pid: process.pid, time: Date.now() }), 'utf8');
  assert.strictEqual(saveConfig(cfg), false);
  // Nothing was written and the lock of the other process is still there.
  assert.strictEqual(fs.readFileSync(CONFIG_PATH, 'utf8'), before);
  assert.strictEqual(fs.existsSync(LOCK_PATH), true);
  fs.unlinkSync(LOCK_PATH);
});

test('saveConfig takes over a lock of a process that is gone', () => {
  // A lock that was left behind by a crashed process must not block the
  // configuration forever.
  fs.writeFileSync(LOCK_PATH, JSON.stringify({ pid: 0, time: Date.now() }), 'utf8');
  const cfg = { default_channel_id: null, data_path: '~/.hyperdistribute/data', channels: {} };
  assert.strictEqual(saveConfig(cfg), true);
  assert.strictEqual(fs.existsSync(LOCK_PATH), false);
});
