// backend/src/lib/config.js

const fs = require('fs');
const { join, resolve, isAbsolute } = require('path');
const { homedir } = require('os');

// 默认配置路径 ~/.hyperdistribute/config.json
const CONFIG_PATH = resolve(homedir(), '.hyperdistribute', 'config.json');
const DATA_PATH = resolve(homedir(), '.hyperdistribute', 'data');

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
function saveConfig(cfg) {
  ensureDir(resolve(homedir(), '.hyperdistribute'));
  // Write to a temp file first and rename it into place, so a crash mid-write
  // can never leave a truncated config behind.
  const tmp = `${CONFIG_PATH}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, CONFIG_PATH);
    return true;
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) { }
    console.error(`Failed to save config to ${CONFIG_PATH}:`, err.message);
    return false;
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
  loadConfig,
  saveConfig,
  getDataPath,
  ensureDir,
  validateChannelEntry,
};
