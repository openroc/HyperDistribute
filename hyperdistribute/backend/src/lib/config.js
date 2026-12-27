// backend/src/lib/config.js

const fs = require('fs');
const { join, resolve } = require('path');
const { homedir } = require('os');

// 默认配置路径 ~/.hyperdistribute/config.json
const CONFIG_PATH = resolve(homedir(), '.hyperdistribute', 'config.json');
const DATA_PATH = resolve(homedir(), '.hyperdistribute', 'data');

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
};
