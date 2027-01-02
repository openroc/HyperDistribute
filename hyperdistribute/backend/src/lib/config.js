// backend/src/lib/config.js

const fs = require('fs');
const { join, resolve, isAbsolute, dirname } = require('path');
const { homedir } = require('os');

// 默认配置路径 ~/.hyperdistribute/config.json
const CONFIG_PATH = resolve(homedir(), '.hyperdistribute', 'config.json');
const DATA_PATH = resolve(homedir(), '.hyperdistribute', 'data');

// The lock file that protects the configuration against a second writer.
const LOCK_PATH = `${CONFIG_PATH}.lock`;

// How long a write waits for the lock of another process. The environment
// variable is a test hook - the tests must not wait five seconds.
const LOCK_TIMEOUT_MS = Number(process.env.HD_CONFIG_LOCK_TIMEOUT_MS) || 5000;

// How long the loop waits between two attempts.
const LOCK_POLL_MS = 50;

// A lock that is older than this is treated as the leftover of a process
// that died - the lock file alone must never block the configuration
// forever.
const LOCK_STALE_MS = 30000;

// Sleeps without blocking the thread that waits for the lock.
function sleepSync(ms) {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}

// Whether a process is still running.
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // The process exists but belongs to another user.
    return err.code === 'EPERM';
  }
}

// The lock of the configuration, or null when there is none (or when it
// cannot be read).
function readConfigLock() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
    return { pid: Number(parsed.pid), time: Number(parsed.time) };
  } catch (_) {
    return null;
  }
}

// Takes the lock of the configuration.
//
// Returns true when the lock was taken, false when another process holds it
// for longer than the timeout. A lock whose process is gone is a leftover
// and is removed - a crashed process must not block the configuration.
function acquireConfigLock() {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let removed = 0;
  for (;;) {
    try {
      const fd = fs.openSync(LOCK_PATH, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, time: Date.now() }));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;

      const lock = readConfigLock();
      const age = lock && Number.isFinite(lock.time) ? Date.now() - lock.time : Infinity;
      const stale = !lock || !isProcessAlive(lock.pid) || age > LOCK_STALE_MS;
      if (stale && removed < 3) {
        // The lock belongs to a process that is not running any more (or it
        // is too old to be trusted) - it is removed and the lock is taken
        // again. The counter keeps a lock file that cannot be removed from
        // blocking the loop forever.
        removed += 1;
        try {
          fs.unlinkSync(LOCK_PATH);
        } catch (err) { console.warn(`Failed to remove stale lock file: ${err.message}`); }
        continue;
      }

      if (Date.now() >= deadline) return false;
      sleepSync(LOCK_POLL_MS);
    }
  }
}

// Gives the lock back - only when it is the lock of this process.
function releaseConfigLock() {
  const lock = readConfigLock();
  if (lock && lock.pid !== process.pid) return;
  try {
    fs.unlinkSync(LOCK_PATH);
  } catch (err) { console.warn(`Failed to release config lock: ${err.message}`); }
}

// The roles a channel can have.
const CHANNEL_ROLES = new Set(['writer', 'reader']);

// Checks one channel of the configuration.
//
// The configuration file can be edited by hand and it can be half written
// when the machine runs out of power. A channel with a broken entry would
// start with a storage in the working directory of the process or with a key
// that is no key at all - so an entry that is not complete is refused here.
//
// Returns null when the entry is usable, otherwise the reason.
function validateChannelEntry(id, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return 'the entry is not an object';
  }
  if (typeof entry.key !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.key)) {
    return 'the key is not a drive key of 64 hex characters';
  }
  if (typeof entry.role !== 'string' || !CHANNEL_ROLES.has(entry.role)) {
    return 'the role is neither "writer" nor "reader"';
  }
  // The storage is opened (and created) by Corestore - with a relative path
  // it would appear in the working directory of the process.
  if (typeof entry.storage !== 'string' || !entry.storage || !isAbsolute(entry.storage)) {
    return 'the storage is not an absolute path';
  }
  if (entry.localDataFolder !== null && entry.localDataFolder !== undefined) {
    if (typeof entry.localDataFolder !== 'string' || !isAbsolute(entry.localDataFolder)) {
      return 'the local folder is not an absolute path';
    }
  }
  if (entry.name !== undefined && typeof entry.name !== 'string') {
    return 'the name is not a string';
  }
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    return 'the description is not a string';
  }
  if (id !== entry.key) {
    return 'the id and the key are not the same';
  }
  return null;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function defaultConfig() {
  return {
    default_channel_id: null,
    data_path: '~/.hyperdistribute/data',
    channels: {},
  };
}

function loadConfig() {
  ensureDir(resolve(homedir(), '.hyperdistribute'));
  if (!fs.existsSync(CONFIG_PATH)) {
    return defaultConfig();
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    // The config is unreadable. Keep the broken file aside for forensics instead of
    // silently overwriting it with an empty config on the next save.
    const backup = `${CONFIG_PATH}.broken-${Date.now()}`;
    try {
      fs.renameSync(CONFIG_PATH, backup);
      console.error(`Config is not valid JSON (${err.message}). Moved to ${backup}.`);
    } catch (_) {
      console.error(`Failed to load config from ${CONFIG_PATH}:`, err.message);
    }
    return defaultConfig();
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.error(`Config at ${CONFIG_PATH} is not an object - using defaults.`);
    return defaultConfig();
  }

  // Merge over defaults so a hand-edited / partially written config can never
  // leave `channels` undefined and crash the service on startup.
  const cfg = { ...defaultConfig(), ...parsed };
  if (!cfg.channels || typeof cfg.channels !== 'object' || Array.isArray(cfg.channels)) {
    console.error(`Config at ${CONFIG_PATH} has an invalid "channels" section - using an empty one.`);
    cfg.channels = {};
  }
  if (typeof cfg.data_path !== 'string' || !cfg.data_path) {
    cfg.data_path = defaultConfig().data_path;
  }
  if (cfg.default_channel_id !== null && typeof cfg.default_channel_id !== 'string') {
    cfg.default_channel_id = null;
  }

  // Every channel is checked on its own: one broken entry must not take the
  // other channels with it. The entries that are not usable are skipped and
  // the file is kept as a backup - the data of the channel stays on the disk,
  // only the entry is gone.
  const broken = [];
  const usableChannels = {};
  for (const [id, entry] of Object.entries(cfg.channels)) {
    const error = validateChannelEntry(id, entry);
    if (error) {
      broken.push({ id, error });
      continue;
    }
    usableChannels[id] = entry;
  }
  if (broken.length > 0) {
    for (const item of broken) {
      console.error(`The channel "${item.id}" in the config is not valid (${item.error}) - it was skipped.`);
    }
    const backup = `${CONFIG_PATH}.invalid-${Date.now()}`;
    try {
      fs.copyFileSync(CONFIG_PATH, backup);
      console.error(`The channels that were skipped are in ${backup}.`);
    } catch (err) {
      console.error(`The config could not be backed up (${err.message}).`);
    }
    cfg.channels = usableChannels;
    if (cfg.default_channel_id && !usableChannels[cfg.default_channel_id]) {
      cfg.default_channel_id = null;
    }
    // The file on the disk gets the same content as the configuration that is
    // used from now on - otherwise the next start would report the same
    // broken channels again.
    saveConfig(cfg);
  }
  return cfg;
}

// Writes the configuration. Returns true when the file was written, false
// when the write failed - a caller that has to report the failure to the
// user (the description of a channel, for example) needs to know.
//
// The desktop application and the command line can run at the same time and
// both write the configuration. Without a lock the later one silently wins
// and the other change is gone, so the write is protected by a lock file
// and the file itself is written in a way that a crash cannot truncate it.
function saveConfig(cfg) {
  ensureDir(resolve(homedir(), '.hyperdistribute'));
  if (!acquireConfigLock()) {
    console.error(`The configuration at ${CONFIG_PATH} is locked by another process - nothing was written.`);
    return false;
  }
  const tmp = `${CONFIG_PATH}.tmp-${process.pid}`;
  let fd = null;
  try {
    // The data goes into a temp file first, it is flushed to the disk and
    // only then it is renamed into place. A crash in the middle leaves the
    // old file untouched.
    fd = fs.openSync(tmp, 'w');
    fs.writeFileSync(fd, JSON.stringify(cfg, null, 2), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, CONFIG_PATH);
    // A rename is only durable when the folder itself is written too. That
    // is not possible on Windows - there the best effort is enough.
    try {
      const dirFd = fs.openSync(dirname(CONFIG_PATH), 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch (_) {
      // Windows does not allow a folder to be opened - the rename is still
      // atomic there, only the flush of the folder is missing.
    }
    return true;
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (err) { console.error(`Failed to close config lock file: ${err.message}`); }
    }
    try { fs.unlinkSync(tmp); } catch (_) { }
    console.error(`Failed to save config to ${CONFIG_PATH}:`, err.message);
    return false;
  } finally {
    releaseConfigLock();
  }
}

function getDataPath(cfg) {
  const pathStr = cfg.data_path || '~/.hyperdistribute/data';
  // Expand ~ to homedir
  const expanded = pathStr.replace(/^~/, homedir());
  return resolve(expanded);
}

module.exports = {
  CONFIG_PATH,
  DATA_PATH,
  LOCK_PATH,
  loadConfig,
  saveConfig,
  getDataPath,
  ensureDir,
  validateChannelEntry,
};
