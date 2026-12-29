// backend/src/lib/channel.js

const fs = require('fs');
const { join, dirname, resolve } = require('path');
const { EventEmitter } = require('events');

const Hyperdrive = require('hyperdrive');
const Hyperswarm = require('hyperswarm');
const Corestore = require('corestore');
const LocalDrive = require('localdrive');
const MirrorDrive = require('mirror-drive');
const chokidar = require('chokidar');

const { CHANNEL_ROLE, CHANNEL_STATUS, IPC_CHANNELS } = require('../../../shared/index.js');
const { loadConfig, saveConfig, getDataPath, ensureDir } = require('./config');

let backendManifest = null;

// The manifest of this backend.
//
// It is read once and then kept: the file does not change while the
// application runs. The manifest sits next to the "src" folder of the
// backend - in the desktop application it is the copy in "vendor/backend".
function readBackendManifest() {
  if (backendManifest) return backendManifest;
  backendManifest = {};
  try {
    const manifestPath = join(__dirname, '..', '..', 'package.json');
    backendManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (_) {
    backendManifest = {};
  }
  return backendManifest;
}

// How many entries of a listing (local folder or drive) are returned by
// default, and the upper bound the UI may ask for.
const DEFAULT_FILE_LIST_LIMIT = 100;
const MAX_FILE_LIST_LIMIT = 1000;

// The description of a channel is a short note that helps the user to tell
// several channels apart. It is optional, may be empty and is capped.
const MAX_CHANNEL_DESCRIPTION_LENGTH = 500;

// The time a start may take before it gives up on the DHT.
//
// A start must not hang forever: when the DHT does not answer, the channel
// starts anyway - the peers can still show up later - and the timeout stays
// visible in the status.
const START_TIMEOUT = 30000;

// The watchdog of a running channel without peers.
//
// The DHT of hyperswarm refreshes every ~10 minutes. A channel without peers
// would wait that long before it looks for peers again - and a peer that
// failed to connect more than three times is not retried by hyperswarm at
// all. The watchdog forces a new DHT query instead: the rediscovery resets
// the retry counter of the peer and puts it back into the connect queue.
const WATCHDOG_INTERVAL = 60000;
const WATCHDOG_MAX_INTERVAL = 600000;

// The states of the DHT lookup of a channel.
//
//   idle      - the channel is not running (or has not asked yet)
//   searching - the lookup is running right now
//   ready     - the lookup answered
//   failed    - the lookup failed (the reason is in discoveryError)
//   timeout   - the lookup did not answer in time - it may still answer
const DISCOVERY_IDLE = 'idle';
const DISCOVERY_SEARCHING = 'searching';
const DISCOVERY_READY = 'ready';
const DISCOVERY_FAILED = 'failed';
const DISCOVERY_TIMEOUT = 'timeout';

// Folder size is measured asynchronously. The status poll runs every 5 seconds
// and a synchronous recursive scan blocks the event loop on large folders.
async function getFolderSize(folder) {
  let total = 0;
  const stack = [folder];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.promises.stat(fullPath);
          total += stat.size;
        } catch (_) { }
      }
    }
  }
  return total;
}

function isPathInside(basePath, targetPath) {
  // Resolve both paths and check if target is inside base
  const resolvedBase = require('path').resolve(basePath);
  const resolvedTarget = require('path').resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + require('path').sep);
}

// Splits a key into its path segments and removes "." and "..".
// Returns null when the key escapes the root.
function splitKeySegments(key) {
  const segments = String(key == null ? '' : key).split(/[\\/]+/);
  const stack = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      // A key that walks above the root is not allowed at all.
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return stack;
}

// The absolute path of a key inside a root folder.
// Returns null when the key would end up outside of the root.
function resolveKeyInside(root, key) {
  const rootPath = require('path').resolve(root);
  const segments = splitKeySegments(key);
  if (!segments || segments.length === 0) return null;
  const target = require('path').join(rootPath, ...segments);
  if (!isPathInside(rootPath, target)) return null;
  return target;
}

// Checks whether a symlink target stays inside the root folder.
//
// A linkname that starts with "/" is relative to the root of the drive (the
// convention of localdrive). Everything else points to an arbitrary place on
// the machine and is therefore refused - a peer must not be able to make the
// sync create a link to e.g. "C:/Windows/System32".
// The returned value is the linkname in the root relative form ("/a/b").
function resolveLinkInside(root, linkname) {
  if (typeof linkname !== 'string' || !linkname) return null;
  const raw = linkname.replace(/\\/g, '/');
  if (!raw.startsWith('/')) return null;
  const segments = splitKeySegments(raw);
  if (!segments || segments.length === 0) return null;
  return '/' + segments.join('/');
}

// The real path of a directory, or the path itself when it does not exist.
function realPathOrSelf(target) {
  try {
    return fs.realpathSync(target);
  } catch (_) {
    return require('path').resolve(target);
  }
}

// Protects a local drive folder against symlink attacks.
//
// A peer that may write into the channel drive can plant an entry with a
// "linkname". The reader would materialise that link and a later file with
// the same key would be written *through* the link - outside of the folder.
// The guard therefore refuses every link that leaves the folder and removes
// an already existing link before a file is written.
function guardLocalDrive(local, root, log) {
  const rootPath = require('path').resolve(root);
  const logWarn = (message) => {
    if (typeof log === 'function') log(message);
  };

  // Makes sure that a directory inside the root is a real directory inside
  // the root - a link to somewhere else is not allowed.
  const assertDirInside = (dir) => {
    const rootReal = realPathOrSelf(rootPath);
    const dirReal = realPathOrSelf(dir);
    if (dirReal !== rootReal && !dirReal.startsWith(rootReal + require('path').sep)) {
      throw new Error(`Refused to write outside of the channel folder: ${dirReal}`);
    }
  };

  // Creates the missing directories of a path and verifies that they are
  // inside the root. The check happens before the directories are created,
  // so a link to another folder cannot be used to create files there.
  const ensureDirInside = (dir) => {
    const missing = [];
    let current = dir;
    while (!fs.existsSync(current)) {
      const parent = require('path').dirname(current);
      if (parent === current) break;
      missing.push(current);
      current = parent;
    }
    assertDirInside(current);
    if (missing.length > 0) {
      fs.mkdirSync(dir, { recursive: true });
      assertDirInside(dir);
    }
  };

  const originalSymlink = local.symlink.bind(local);
  local.symlink = async (key, linkname) => {
    const safeLink = resolveLinkInside(rootPath, linkname);
    if (!safeLink) {
      logWarn(`  refused a link outside of the channel folder: ${key} -> ${linkname}`);
      return;
    }
    try {
      await originalSymlink(key, safeLink);
    } catch (err) {
      // A link that cannot be created (Windows needs the right privilege for
      // file links) must not break the whole mirror.
      logWarn(`  could not create the link ${key}: ${err.message}`);
    }
  };

  const originalCreateWriteStream = local.createWriteStream.bind(local);
  local.createWriteStream = (key, opts) => {
    const filename = resolveKeyInside(rootPath, key);
    if (!filename) {
      throw new Error(`Refused a file outside of the channel folder: ${key}`);
    }
    const dir = require('path').dirname(filename);
    ensureDirInside(dir);
    assertDirInside(dir);
    try {
      // An existing link at the target would make the write follow it and
      // change a file outside of the folder. The link is removed, the file is
      // created again as a regular file.
      const stat = fs.lstatSync(filename);
      if (stat.isSymbolicLink()) fs.unlinkSync(filename);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    return originalCreateWriteStream(key, opts);
  };

  return local;
}

// Windows reserves a few names for its devices - they can never be used as
// a folder name.
const RESERVED_CHANNEL_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
]);

// Checks a channel name. The name becomes a folder name below the data
// directory, so it must not be able to escape it.
// Returns null when the name is valid, otherwise the reason.
function validateChannelName(name) {
  if (typeof name !== 'string') return 'The channel name is missing.';
  const trimmed = name.trim();
  if (!trimmed) return 'The channel name must not be empty.';
  if (trimmed.length > 64) return 'The channel name must not be longer than 64 characters.';
  if (/[\\/:*?"<>|]/.test(trimmed)) {
    return 'The channel name must not contain any of these characters: \\ / : * ? " < > |';
  }
  if (/[\x00-\x1f]/.test(trimmed)) return 'The channel name must not contain control characters.';
  if (trimmed === '.' || trimmed === '..') return 'The channel name must not be "." or "..".';
  if (/[ .]$/.test(trimmed)) return 'The channel name must not end with a space or a dot.';
  if (RESERVED_CHANNEL_NAMES.has(trimmed.toLowerCase())) {
    return `"${trimmed}" is a reserved device name and cannot be used.`;
  }
  return null;
}

// Removes everything inside a directory but keeps the directory itself.
function clearDirectoryContents(dir) {
  if (!dir || !fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    fs.rmSync(join(dir, name), { recursive: true, force: true });
  }
}

// The storage of a channel is protected by a file descriptor lock on
// <storage>/CORESTORE (see hypercore-storage / device-file / fd-lock).
// A locked storage means: another process is using it. It never means that
// the data may be deleted.
function isStorageLockError(err) {
  if (!err) return false;
  if (err.code === 'LOCKED' || err.code === 'ELOCKED') return true;
  const message = String(err.message || '');
  return message.includes('File descriptor could not be locked');
}

// Normalizes the description of a channel.
//
// The description is optional metadata: an empty value is valid (it clears
// the description) and a value that is not a string is refused - the
// configuration file must only contain a string here.
function normalizeChannelDescription(description) {
  if (description === undefined || description === null) return { ok: true, value: '' };
  if (typeof description !== 'string') {
    return { ok: false, error: 'The channel description must be a string.' };
  }
  const value = description.trim();
  if (value.length > MAX_CHANNEL_DESCRIPTION_LENGTH) {
    return {
      ok: false,
      error: `The channel description must not be longer than ${MAX_CHANNEL_DESCRIPTION_LENGTH} characters.`,
    };
  }
  return { ok: true, value };
}

// Remove getRandomPort since we no longer need DHT

class ChannelService extends EventEmitter {
  constructor(opts) {
    super();
    this.log = console.log;
    this.cfg = loadConfig();
    this.dataPath = getDataPath(this.cfg);
    ensureDir(this.dataPath);

    this.instances = new Map();
    this.autoSyncWatches = new Map();
    // The starts of a channel are serialized: { channelId: Promise }.
    this.startChains = new Map();
    this.statusTimer = null;
    this.sizeCache = new Map(); // { channelId: { size, timestamp } }
    // The scan of the drive is expensive for large channels and the dialog
    // refreshes itself every few seconds. The result is therefore cached and
    // only rescanned when the drive version changes.
    this.driveScanCache = new Map(); // { channelId: { version, scan } }
    this.sizeRefreshInFlight = new Set();
    this.SIZE_CACHE_TTL = 15000; // 15 seconds TTL - reduced from 5s
    this.lastStatusData = null; // For dirty-flag comparison
    this.STATUS_INTERVAL = 5000; // 5 seconds between status updates
    // The start of a channel may not wait for the DHT forever.
    this.START_TIMEOUT = START_TIMEOUT;
    // The watchdog looks for the peers of a channel that has none.
    this.WATCHDOG_INTERVAL = WATCHDOG_INTERVAL;
    this.WATCHDOG_MAX_INTERVAL = WATCHDOG_MAX_INTERVAL;
    this.watchdogTimer = null;
  }

  setLogger(logFn) {
    if (typeof logFn === 'function') {
      this.log = logFn;
    }
  }

  // Changes the data directory and persists it in the config.
  setDataPath(dataPath) {
    if (!dataPath) return false;
    this.cfg.data_path = dataPath;
    saveConfig(this.cfg);
    this.dataPath = getDataPath(this.cfg);
    ensureDir(this.dataPath);
    this.log(`Data path set to: ${this.dataPath}`);
    return true;
  }

  async initialize() {
    const channelsToAutoStart = [];
    Object.entries(this.cfg.channels).forEach(([id, info]) => {
      if (!this.instances.has(id)) {
        this.instances.set(id, {
          status: CHANNEL_STATUS.STOPPED,
          id,
          name: info.name,
          role: info.role,
          // A channel that was created before the description existed has
          // none - the empty string is the same as "no description".
          description: typeof info.description === 'string' ? info.description : '',
          key: info.key,
          storage: info.storage,
          localDataFolder: info.localDataFolder,
          drive: null,
          swarm: null,
          discovery: null,
          discoveryStatus: DISCOVERY_IDLE,
          discoveryError: null,
          discoveryRefreshes: 0,
          discoveryMisses: 0,
          discoveryLastRefresh: 0,
          peersDiscovered: 0,
          corestore: null,
          mirror: null,
          driveWatcher: null,
          local: null,
          startTime: null,
        });
      }
      // Auto-start channels that were running when app was closed
      if (info.wasRunning) {
        channelsToAutoStart.push(id);
      }
    });

    this.statusTimer = setInterval(this._updateStatus.bind(this), this.STATUS_INTERVAL);

    // The watchdog looks for peers that the DHT did not deliver yet.
    this.watchdogTimer = setInterval(() => {
      this._watchdogTick();
    }, this.WATCHDOG_INTERVAL);

    // Auto-start channels that were previously running
    if (channelsToAutoStart.length > 0) {
      this.log(`Auto-starting ${channelsToAutoStart.length} channel(s)...`);
      const startPromises = channelsToAutoStart.map(async (id) => {
        try {
          await this.startChannel(id);
        } catch (err) {
          this.log(`Auto-start failed for channel ${id}:`, err.message);
        }
      });
      await Promise.all(startPromises);
    }
  }

  async close() {
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    // Mark all running channels as wasRunning before stopping
    for (const [id, inst] of this.instances) {
      if (inst.status === CHANNEL_STATUS.RUNNING) {
        if (this.cfg.channels[id]) {
          this.cfg.channels[id].wasRunning = true;
        }
      }
    }
    // The configuration is written on the way out. A failing write (a full
    // disk, a read-only profile) must not stop the shutdown - the caller
    // would never get to quit the application.
    try {
      saveConfig(this.cfg);
    } catch (err) {
      this.log('Could not save the configuration:', err.message);
    }

    for (const [, watcher] of this.autoSyncWatches) {
      try {
        if (watcher && typeof watcher.close === 'function') {
          watcher.close();
        }
      } catch (_) { }
    }
    this.autoSyncWatches.clear();

    const stops = [];
    for (const [id] of this.instances) {
      stops.push(this._stopChannelSafely(id));
    }
    await Promise.allSettled(stops);
    this.instances.clear();
    this.log('ChannelService closed');
  }

  async _stopChannelSafely(id) {
    if (!this.instances.has(id)) return;
    const inst = this.instances.get(id);

    // A start that is still running becomes invalid: it must not report a
    // running channel after the channel was stopped.
    inst.runToken = (inst.runToken || 0) + 1;

    if (this.autoSyncWatches.has(id)) {
      const w = this.autoSyncWatches.get(id);
      if (w && typeof w.close === 'function') w.close();
      this.autoSyncWatches.delete(id);
    }

    if (inst.discovery) {
      try { await inst.discovery.destroy(); } catch (_) { }
    }
    if (inst.swarm) {
      const swarm = inst.swarm;
      try {
        if (inst.drive) await swarm.leave(inst.drive.discoveryKey);
        await swarm.clear();
      } catch (_) { }
      // The swarm owns a DHT socket, a server socket and a retry timer. They
      // survive a leave and a clear, so the swarm has to be destroyed - every
      // start/stop would leak a socket and keep retrying peers of a channel
      // that is already stopped.
      try {
        await swarm.destroy();
      } catch (err) {
        this.log(`Failed to destroy the swarm: ${err.message}`);
      }
    }
    if (inst.mirror) {
      // mirror-drive@1.14.2 has no close(); only call it when it exists.
      try {
        if (typeof inst.mirror.close === 'function') await inst.mirror.close();
      } catch (_) { }
    }
    if (inst.driveWatcher) {
      try { await inst.driveWatcher.return(); } catch (_) { }
      inst.driveWatcher = null;
    }
    if (inst.local) {
      try { await inst.local.close(); } catch (_) { }
    }
    if (inst.drive) {
      try { await inst.drive.close(); } catch (_) { }
    }
    if (inst.corestore) {
      try {
        if (typeof inst.corestore.close === 'function') await inst.corestore.close();
      } catch (_) { }
    }

    inst.drive = null;
    inst.swarm = null;
    inst.discovery = null;
    // A stopped channel does not look for peers any more.
    this._setDiscoveryState(inst, DISCOVERY_IDLE);
    inst.discoveryRefreshes = 0;
    inst.discoveryMisses = 0;
    inst.discoveryLastRefresh = 0;
    inst.corestore = null;
    inst.mirror = null;
    inst.driveWatcher = null;
    inst.local = null;
    inst.startTime = null;
    inst.status = CHANNEL_STATUS.STOPPED;
    // The size cache lives on the service, not on the instance.
    this.sizeCache.delete(id);
  }

  // Returns the last known size of a channel folder. The actual measurement
  // happens in the background so the status poll never blocks the event loop.
  _getCachedFolderSize(channelId, folder) {
    const now = Date.now();
    const cached = this.sizeCache.get(channelId);
    if (cached) {
      if ((now - cached.timestamp) < this.SIZE_CACHE_TTL) {
        return cached.size;
      }
      // Stale: refresh in the background and report the previous value for now.
      this._refreshFolderSize(channelId, folder);
      return cached.size;
    }
    this._refreshFolderSize(channelId, folder);
    return 0;
  }

  // Measures the folder size right away and refreshes the cache with the
  // result. The info dialog needs a correct value immediately - the cached
  // one is 0 as long as the background measurement did not run yet.
  async _measureFolderSize(channelId, folder) {
    if (!folder) return 0;
    try {
      const size = await getFolderSize(folder);
      this.sizeCache.set(channelId, { size, timestamp: Date.now() });
      return size;
    } catch (_) {
      return this._getCachedFolderSize(channelId, folder);
    }
  }

  _refreshFolderSize(channelId, folder) {
    if (!folder || this.sizeRefreshInFlight.has(channelId)) return;
    this.sizeRefreshInFlight.add(channelId);
    getFolderSize(folder)
      .then((size) => {
        this.sizeCache.set(channelId, { size, timestamp: Date.now() });
      })
      .catch(() => { })
      .finally(() => {
        this.sizeRefreshInFlight.delete(channelId);
      });
  }

  // The peer numbers of a channel.
  //
  // `peers` are the peers that are connected right now. `swarm.peers` holds
  // every peer the DHT announced for the topic - including the ones that were
  // never connected to - so it cannot be shown as "peers that are online".
  _peerCounts(inst) {
    const connections = inst.swarm && inst.swarm.connections ? inst.swarm.connections.size : 0;
    const known = inst.swarm && inst.swarm.peers ? inst.swarm.peers.size : 0;
    // A peer that failed too often is dropped from the swarm. The number of
    // the peers that the DHT announced must not shrink because of that: it
    // is the answer to the question "did the DHT find anybody at all?".
    if (known > (inst.peersDiscovered || 0)) inst.peersDiscovered = known;
    return { peers: connections, peersDiscovered: inst.peersDiscovered || 0 };
  }

  // The state of the DHT lookup of a channel.
  //
  // The state is about the lookup, not about the peers: a lookup that
  // answered can still have found nobody, and a lookup that is running can
  // still find a peer. The reason of the last failure is kept next to it.
  _setDiscoveryState(inst, status, error) {
    if (!inst) return;
    inst.discoveryStatus = status;
    inst.discoveryError = error ? String(error) : null;
  }

  // Waits for a promise - but not longer than the given time.
  //
  // A start must not hang forever: when the DHT does not answer, the channel
  // starts anyway and the timeout stays visible in the status. The promise
  // that lost the race keeps running - it just must not report anything
  // anymore.
  async _withTimeout(promise, ms) {
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), Math.max(0, ms));
    });
    try {
      return await Promise.race([
        Promise.resolve(promise).then((value) => ({ ok: true, value })),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // The watchdog of the channels without peers.
  //
  // The DHT of hyperswarm refreshes every ~10 minutes. A channel without
  // peers would wait that long before it looks for peers again - and a peer
  // that failed to connect more than three times is not retried by
  // hyperswarm at all. The watchdog forces a new DHT query instead: the
  // rediscovery resets the retry counter of the peer and puts it back into
  // the connect queue.
  //
  // The waits grow with every round without a peer, so a channel whose
  // partner is really offline does not flood the DHT.
  async _watchdogTick() {
    try {
      for (const [id, inst] of this.instances) {
        if (inst.status !== CHANNEL_STATUS.RUNNING) continue;
        if (!inst.discovery) continue;
        const { peers } = this._peerCounts(inst);
        if (peers > 0) {
          inst.discoveryMisses = 0;
          continue;
        }
        const misses = inst.discoveryMisses || 0;
        const wait = Math.min(
          this.WATCHDOG_INTERVAL * Math.pow(2, misses),
          this.WATCHDOG_MAX_INTERVAL
        );
        const since = Date.now() - (inst.discoveryLastRefresh || 0);
        if (since < wait) continue;
        inst.discoveryMisses = misses + 1;
        await this._refreshDiscovery(id, inst);
      }
    } catch (err) {
      this.log(`Watchdog error: ${err.message}`);
    }
  }

  // Asks the DHT again for the peers of a channel.
  //
  // The lookup is the only way to get a peer back that hyperswarm dropped
  // after too many failed attempts.
  async _refreshDiscovery(id, inst) {
    const session = inst.discovery;
    if (!session || typeof session.refresh !== 'function') return false;
    inst.discoveryLastRefresh = Date.now();
    inst.discoveryRefreshes = (inst.discoveryRefreshes || 0) + 1;
    this._setDiscoveryState(inst, DISCOVERY_SEARCHING);
    this.log(`Channel "${inst.name}" has no peers - asking the DHT again (${inst.discoveryRefreshes}).`);
    try {
      const ok = await session.refresh();
      // The channel may have been stopped while the lookup was running.
      if (this.instances.get(id) !== inst || inst.status !== CHANNEL_STATUS.RUNNING) return false;
      if (ok === false) {
        this._setDiscoveryState(inst, DISCOVERY_FAILED, 'The DHT lookup failed.');
        this.log(`The DHT lookup of channel "${inst.name}" failed.`);
        return false;
      }
      this._setDiscoveryState(inst, DISCOVERY_READY);
      return true;
    } catch (err) {
      if (this.instances.get(id) !== inst) return false;
      this._setDiscoveryState(inst, DISCOVERY_FAILED, err.message);
      this.log(`The DHT lookup of channel "${inst.name}" failed: ${err.message}`);
      return false;
    }
  }

  // One entry of the channel list.
  //
  // The snapshot (the answer of the "list" request) and the periodic status
  // broadcast (the update that the UI receives every few seconds) must carry
  // the same fields - two separate payloads drift apart and the UI silently
  // loses everything that only one of them has.
  _statusEntry(id, inst) {
    const version = inst.drive ? (inst.drive.version || 0) : 0;
    const { peers, peersDiscovered } = this._peerCounts(inst);
    const time = inst.startTime
      ? Math.floor((Date.now() - inst.startTime) / 1000 / 60)
      : 0;
    const size = inst.localDataFolder ? this._getCachedFolderSize(id, inst.localDataFolder) : 0;
    return {
      id,
      name: inst.name,
      role: inst.role,
      description: inst.description || '',
      status: inst.status,
      storage: inst.storage,
      localDataFolder: inst.localDataFolder,
      size,
      version,
      peers,
      peersDiscovered,
      // The state of the DHT lookup of the channel.
      discovery: inst.discoveryStatus || DISCOVERY_IDLE,
      // The reason of the last failure (null when there was none).
      discoveryError: inst.discoveryError || null,
      // How often the lookup was forced because the channel had no peers.
      discoveryRefreshes: inst.discoveryRefreshes || 0,
      time,
    };
  }

  _updateStatus() {
    try {
      const data = [];
      this.instances.forEach((inst, id) => {
        try {
          data.push(this._statusEntry(id, inst));
        } catch (_) { }
      });
      // Dirty-flag: only emit if data changed
      const dataStr = JSON.stringify(data);
      if (dataStr !== this.lastStatusData) {
        this.lastStatusData = dataStr;
        this.emit('status', data);
      }
    } catch (err) {
      this.log(`_updateStatus error:`, err.message);
    }
  }

  _getStatusSnapshot() {
    const data = [];
    this.instances.forEach((inst, id) => {
      try {
        data.push(this._statusEntry(id, inst));
      } catch (_) { }
    });
    return data;
  }

  // ========== Channel CRUD ==========

  async createChannel(name, localDataFolder, description) {
    const channelName = typeof name === 'string' ? name.trim() : '';
    const normalizedDescription = normalizeChannelDescription(description);
    if (!normalizedDescription.ok) {
      this.log(`createChannel rejected: ${normalizedDescription.error}`);
      return { ok: false, error: normalizedDescription.error };
    }
    // The name is used as a folder name below the data directory - it must
    // not be able to point somewhere else.
    const nameError = validateChannelName(channelName);
    if (nameError) {
      this.log(`createChannel rejected: ${nameError}`);
      return { ok: false, error: nameError };
    }

    // A channel with the same name is replaced. The old instance is stopped
    // and its storage is kept (renamed aside) instead of being deleted:
    // creating a same-name channel must never destroy the previous channel's
    // data irrecoverably. The kept path is logged for recovery.
    const sameNameIds = [];
    for (const [id, inst] of this.instances) {
      if (inst.name === channelName) sameNameIds.push(id);
    }
    for (const [configId, configInfo] of Object.entries(this.cfg.channels)) {
      if (configInfo.name === channelName && !sameNameIds.includes(configId)) {
        sameNameIds.push(configId);
      }
    }

    for (const oldId of sameNameIds) {
      const oldInst = this.instances.get(oldId);
      const oldConfig = this.cfg.channels[oldId];
      if (oldInst) {
        await this._stopChannelSafely(oldId);
      }
      const oldStorage = (oldInst && oldInst.storage) || (oldConfig && oldConfig.storage);
      if (oldStorage && fs.existsSync(oldStorage)) {
        const kept = `${oldStorage}.replaced-${Date.now()}`;
        try {
          fs.renameSync(oldStorage, kept);
          this.log(`Old storage of channel "${channelName}" kept at ${kept}`);
        } catch (err) {
          this.log(`Could not move old storage of channel "${channelName}" aside (${err.message}). It was left in place, not deleted.`);
        }
      }
      if (oldInst) {
        this.instances.delete(oldId);
        this._resetManifest(oldId);
      }
      delete this.cfg.channels[oldId];
      if (this.cfg.default_channel_id === oldId) {
        this.cfg.default_channel_id = null;
      }
    }

    if (!localDataFolder) {
      localDataFolder = this._pickDefaultLocalDataFolder(channelName);
    } else {
      // Sanitize user-provided localDataFolder
      if (!require('path').isAbsolute(localDataFolder)) {
        // Relative path: resolve inside dataPath
        localDataFolder = join(this.dataPath, localDataFolder);
        localDataFolder = require('path').resolve(localDataFolder);
        // Only check boundary for relative paths (security: prevent ../ traversal)
        if (!isPathInside(this.dataPath, localDataFolder)) {
          const error = `The local data folder must be inside ${this.dataPath}`;
          this.log(error);
          return { ok: false, error };
        }
      } else {
        // Absolute path: use as-is (user explicitly chose this location)
        localDataFolder = require('path').resolve(localDataFolder);
      }
    }
    ensureDir(localDataFolder);

    try {
      const storageFolder = join(this.dataPath, `storage_${Date.now()}`);
      ensureDir(storageFolder);

      const corestore = new Corestore(storageFolder);
      const drive = new Hyperdrive(corestore);
      await drive.ready();

      const channelId = drive.key.toString('hex');

      // Close corestore immediately - we only need the key, not active connection
      await corestore.close();

      this.cfg.channels[channelId] = {
        name: channelName,
        key: channelId,
        role: CHANNEL_ROLE.WRITER,
        storage: storageFolder,
        localDataFolder,
        description: normalizedDescription.value,
      };

      if (!this.cfg.default_channel_id) {
        this.cfg.default_channel_id = channelId;
      }

      if (saveConfig(this.cfg) === false) {
        // The channel works, but it is not written to the configuration - it
        // would be gone after a restart of the application.
        this.log(`The configuration could not be written - the channel "${channelName}" is not persisted.`);
      }

      this.instances.set(channelId, {
        status: CHANNEL_STATUS.STOPPED,
        id: channelId,
        name: channelName,
        role: CHANNEL_ROLE.WRITER,
        key: channelId,
        storage: storageFolder,
        localDataFolder,
        description: normalizedDescription.value,
        drive: null,
        swarm: null,
        discovery: null,
        corestore: null,
        mirror: null,
        local: null,
        startTime: null,
      });

      this.log(`Created channel: ${channelName} (${channelId})`);
      this.log(`  storage: ${storageFolder}`);
      this.log(`  local: ${localDataFolder}`);
      this.log(`  role: writer`);
      if (channelId === this.cfg.default_channel_id) {
        this.log(`  (set as default channel)`);
      }
      return { ok: true, id: channelId };
    } catch (err) {
      const error = `Failed to create channel "${channelName}": ${err.message}`;
      this.log(error);
      return { ok: false, error };
    }
  }

  async deleteChannel(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return;
    }

    await this._stopChannelSafely(id);
    const inst = this.instances.get(id);
    const storageFolder = inst.storage;

    try {
      if (fs.existsSync(storageFolder)) {
        fs.rmSync(storageFolder, { recursive: true, force: true });
      }
    } catch (_) { }

    this.instances.delete(id);
    delete this.cfg.channels[id];
    this._resetManifest(id);
    if (this.cfg.default_channel_id === id) {
      const remaining = Object.keys(this.cfg.channels);
      this.cfg.default_channel_id = remaining.length > 0 ? remaining[0] : null;
    }
    saveConfig(this.cfg);

    this.log(`Deleted channel: ${inst.name} (${id})`);
  }

  async startChannel(id) {
    // The starts of one channel are serialized: two concurrent starts would
    // open the same storage twice and both would report a running channel.
    const previous = this.startChains.get(id) || Promise.resolve();
    const run = () => this._startChannelNow(id);
    const chain = previous.then(run, run);
    const tracked = chain.then(() => { }, () => { });
    this.startChains.set(id, tracked);
    tracked.then(() => {
      if (this.startChains.get(id) === tracked) this.startChains.delete(id);
    });
    return chain;
  }

  // Waits for a start that is still running.
  //
  // A stop that arrives while the channel is starting must not be lost: the
  // stop is executed *after* the start, so the channel really ends in the
  // stopped state and can never report a running channel afterwards.
  async _awaitStartChain(id) {
    const chain = this.startChains.get(id);
    if (!chain) return;
    try { await chain; } catch (_) { }
  }

  // The real start of a channel.
  //
  // The start runs with a token: a stop during the start invalidates the
  // token and the start gives up instead of reporting a running channel that
  // was stopped in the meantime.
  async _startChannelNow(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return false;
    }

    const inst = this.instances.get(id);
    if (inst.status === CHANNEL_STATUS.RUNNING) {
      this.log(`Channel "${inst.name}" already running.`);
      return false;
    }

    // Ensure any previous resources are fully released
    if (inst.status !== CHANNEL_STATUS.STOPPED) {
      await this._stopChannelSafely(id);
      // Wait a bit for file locks to be released
      await new Promise(r => setTimeout(r, 500));
    }

    // A new token: everything that is still running from an older attempt
    // becomes invalid.
    const token = (inst.runToken || 0) + 1;
    inst.runToken = token;

    inst.status = CHANNEL_STATUS.STARTING;
    // The drive of the previous run is gone - the cached scan must not be
    // reused for the new one.
    this.driveScanCache.delete(id);

    try {
      if (inst.role === CHANNEL_ROLE.READER) {
        const folder = inst.localDataFolder || join(this.dataPath, `reader_${id.slice(0, 8)}`);
        await this._runReader(id, folder, token);
      } else {
        await this._runWriter(id, token);
      }

      this.log(`Channel "${inst.name}" started successfully.`);
      this.emit('status', this._getStatusSnapshot());
      return true;
    } catch (err) {
      // Release everything that was already created - otherwise the corestore
      // keeps the storage locked and the channel can never be started again.
      await this._stopChannelSafely(id);
      inst.status = CHANNEL_STATUS.STOPPED;

      if (err && err.aborted) {
        // The channel was stopped while it was starting - that is not an
        // error, the user asked for it.
        this.log(`Start of channel "${inst.name}" was cancelled.`);
      } else if (isStorageLockError(err)) {
        // Another process uses the same storage. This is a normal condition:
        // keep the data and the config, only report the problem.
        this.log(`Storage of channel "${inst.name}" is locked by another process (${err.message}). Storage and config were kept.`);
      } else {
        this.log(`Failed to start channel "${inst.name}":`, err.message);
      }
      this.emit('status', this._getStatusSnapshot());
      return false;
    }
  }

  // Throws when the run of a channel was invalidated - the channel was
  // stopped while it was starting.
  _assertRunToken(id, token) {
    const inst = this.instances.get(id);
    if (!inst || inst.runToken !== token) {
      const err = new Error('The channel was stopped while it was starting.');
      err.aborted = true;
      throw err;
    }
  }

  // Opens the drive/swarm resources of a writer channel and enables the
  // local folder -> drive mirroring.
  async _runWriter(id, token) {
    const inst = this.instances.get(id);

    const driveKey = Buffer.from(inst.key, 'hex');
    const corestore = new Corestore(inst.storage);
    const drive = new Hyperdrive(corestore, driveKey);
    await drive.ready();
    this._assertRunToken(id, token);

    // Attach the resources to the instance right away so a later failure can
    // always release them again.
    inst.corestore = corestore;
    inst.drive = drive;

    this.log(`Starting channel "${inst.name}"...`);
    this.log(`  drive key: ${drive.key.toString('hex')}`);
    this.log(`  writable: ${drive.writable}`);
    this.log(`  version: ${drive.version}`);

    const swarm = new Hyperswarm();
    inst.swarm = swarm;
    swarm.on('connection', (conn) => {
      drive.replicate(conn);
      const peerId = conn.remotePublicKey.toString('hex');
      this.log(`  peer connected: ${peerId}`);
      this.emit(IPC_CHANNELS.PEER_CONNECTED, { channelId: id, peerId });
    });
    swarm.on('error', (err) => this.log(`Swarm error: ${err}`));

    const discovery = swarm.join(drive.discoveryKey, { server: true, client: true });
    inst.discovery = discovery;
    inst.peersDiscovered = 0;
    inst.discoveryRefreshes = 0;
    inst.discoveryMisses = 0;
    inst.discoveryLastRefresh = Date.now();
    this._setDiscoveryState(inst, DISCOVERY_SEARCHING);

    // The DHT must not block the start forever: when it does not answer,
    // the channel starts anyway - the peers can still show up later.
    const deadline = Date.now() + this.START_TIMEOUT;
    const flushed = discovery.flushed().catch((err) => {
      this.log(`discovery.flushed() error: ${err.message}`);
      return false;
    });
    const flushResult = await this._withTimeout(flushed, deadline - Date.now());
    if (flushResult.ok) {
      if (flushResult.value === true) {
        this._setDiscoveryState(inst, DISCOVERY_READY);
      } else {
        this._setDiscoveryState(inst, DISCOVERY_FAILED, 'The DHT lookup did not succeed.');
        this.log(`The DHT lookup of channel "${inst.name}" did not succeed.`);
      }
    } else {
      this._setDiscoveryState(inst, DISCOVERY_TIMEOUT, `No answer from the DHT within ${this.START_TIMEOUT}ms.`);
      this.log(`The DHT did not answer within ${this.START_TIMEOUT}ms - channel "${inst.name}" starts anyway.`);
      // The lookup keeps running - its answer is still used later.
      flushed.then((ok) => {
        if (ok !== true) return;
        if (this.instances.get(id) !== inst || inst.runToken !== token) return;
        this._setDiscoveryState(inst, DISCOVERY_READY);
      }, () => { });
    }
    this._assertRunToken(id, token);

    const doneFindingPeers = drive.findingPeers();
    try {
      const swarmFlush = await this._withTimeout(swarm.flush(), deadline - Date.now());
      if (!swarmFlush.ok) {
        this.log(`swarm.flush() timed out - channel "${inst.name}" starts anyway.`);
        try { doneFindingPeers(); } catch (_) { }
      }
    } catch (err) {
      this.log(`swarm.flush() error: ${err.message}`);
      try { doneFindingPeers(); } catch (_) { }
    }
    this._assertRunToken(id, token);

    inst.startTime = Date.now();
    inst.status = CHANNEL_STATUS.RUNNING;

    // Save running state to config
    if (this.cfg.channels[id]) {
      this.cfg.channels[id].wasRunning = true;
      saveConfig(this.cfg);
    }

    if (inst.localDataFolder) {
      ensureDir(inst.localDataFolder);
      // The folder is protected against links that leave it: a peer must not
      // be able to make the sync write outside of the channel folder.
      inst.local = guardLocalDrive(
        new LocalDrive(inst.localDataFolder),
        inst.localDataFolder,
        (msg) => this.log(msg)
      );

      const self = this;
      let syncTimeout = null;
      const debouncedSync = () => {
        if (syncTimeout) clearTimeout(syncTimeout);
        syncTimeout = setTimeout(() => {
          self._syncWriter(id);
        }, 300); // 300ms debounce
      };
      const watcher = chokidar.watch(inst.localDataFolder, { ignoreInitial: true })
        .on('all', debouncedSync)
        .on('error', (err) => this.log(`Watcher error: ${err.message}`));
      this.autoSyncWatches.set(id, watcher);
      this.log(`  auto-sync enabled (writer, debounced 300ms)`);
      // Initial sync for existing files/directories (not awaited: it must not
      // block the start of the channel).
      this._syncWriter(id);
    }
  }

  // Opens the drive/swarm resources of a reader channel, mirrors the drive
  // into the local folder and watches the drive for remote changes.
  async _runReader(id, localDataFolder, token) {
    const inst = this.instances.get(id);

    const driveKey = Buffer.from(inst.key, 'hex');
    const corestore = new Corestore(inst.storage);
    const drive = new Hyperdrive(corestore, driveKey);
    await drive.ready();
    this._assertRunToken(id, token);

    inst.corestore = corestore;
    inst.drive = drive;

    this.log(`Joining channel "${inst.name}" as reader...`);

    const swarm = new Hyperswarm();
    inst.swarm = swarm;
    swarm.on('connection', (conn) => {
      drive.replicate(conn);
      const peerId = conn.remotePublicKey.toString('hex');
      this.log(`  peer connected: ${peerId}`);
      this.emit(IPC_CHANNELS.PEER_CONNECTED, { channelId: id, peerId });
    });
    swarm.on('error', (err) => this.log(`Swarm error: ${err}`));

    const discovery = swarm.join(drive.discoveryKey, { server: false, client: true });
    inst.discovery = discovery;
    inst.peersDiscovered = 0;
    inst.discoveryRefreshes = 0;
    inst.discoveryMisses = 0;
    inst.discoveryLastRefresh = Date.now();
    this._setDiscoveryState(inst, DISCOVERY_SEARCHING);

    // The DHT must not block the start forever: when it does not answer,
    // the channel starts anyway - the peers can still show up later.
    const deadline = Date.now() + this.START_TIMEOUT;
    const flushed = discovery.flushed().catch((err) => {
      this.log(`discovery.flushed() error: ${err.message}`);
      return false;
    });
    const flushResult = await this._withTimeout(flushed, deadline - Date.now());
    if (flushResult.ok) {
      if (flushResult.value === true) {
        this._setDiscoveryState(inst, DISCOVERY_READY);
      } else {
        this._setDiscoveryState(inst, DISCOVERY_FAILED, 'The DHT lookup did not succeed.');
        this.log(`The DHT lookup of channel "${inst.name}" did not succeed.`);
      }
    } else {
      this._setDiscoveryState(inst, DISCOVERY_TIMEOUT, `No answer from the DHT within ${this.START_TIMEOUT}ms.`);
      this.log(`The DHT did not answer within ${this.START_TIMEOUT}ms - channel "${inst.name}" starts anyway.`);
      // The lookup keeps running - its answer is still used later.
      flushed.then((ok) => {
        if (ok !== true) return;
        if (this.instances.get(id) !== inst || inst.runToken !== token) return;
        this._setDiscoveryState(inst, DISCOVERY_READY);
      }, () => { });
    }
    this._assertRunToken(id, token);

    const doneFindingPeers = drive.findingPeers();
    try {
      const swarmFlush = await this._withTimeout(swarm.flush(), deadline - Date.now());
      if (!swarmFlush.ok) {
        this.log(`swarm.flush() timed out - channel "${inst.name}" starts anyway.`);
      }
    } catch (err) {
      this.log(`swarm.flush() error: ${err.message}`);
    } finally {
      // The peers that are looked for are released - also when the flush
      // timed out: the drive must not wait for peers forever.
      try { doneFindingPeers(); } catch (_) { }
    }
    this._assertRunToken(id, token);

    ensureDir(localDataFolder);
    inst.localDataFolder = localDataFolder;
    // A reader mirrors the content of a channel that is controlled by other
    // peers: the folder must be protected against links that leave it.
    inst.local = guardLocalDrive(
      new LocalDrive(localDataFolder),
      localDataFolder,
      (msg) => this.log(msg)
    );
    inst.startTime = Date.now();
    inst.status = CHANNEL_STATUS.RUNNING;

    // Initial sync. It is not awaited on purpose: the drive may still be
    // empty or the peers not connected yet, and the join must not block.
    this._syncReader(id);

    const watcher = drive.watch('/');
    inst.driveWatcher = watcher;
    (async () => {
      try {
        for await (const [current, previous] of watcher) {
          if (current.version !== previous.version) {
            await this._syncReader(id);
          }
        }
      } catch (err) {
        this.log(`drive.watch() ended for channel ${id}: ${err.message}`);
      }
    })();
  }

  async stopChannel(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return;
    }

    // A start that is still running is finished first - a stop must not be
    // lost when it arrives while the channel is starting.
    await this._awaitStartChain(id);

    await this._stopChannelSafely(id);
    // The drive is gone - the cached scan of it is worthless now.
    this.driveScanCache.delete(id);
    // Clear wasRunning in config
    if (this.cfg.channels[id]) {
      this.cfg.channels[id].wasRunning = false;
      saveConfig(this.cfg);
    }
    this.log(`Channel "${this.instances.get(id)?.name}" stopped.`);
    this.emit('status', this._getStatusSnapshot());
  }

  async joinChannel(id, localDataFolder, description) {
    id = String(id || '').trim();
    const normalizedDescription = normalizeChannelDescription(description);
    if (!normalizedDescription.ok) {
      this.log(`joinChannel rejected: ${normalizedDescription.error}`);
      return false;
    }
    if (!/^[0-9a-f]{64}$/i.test(id)) {
      this.log(`Invalid channel id "${id}". Expected a 64 character hex drive key.`);
      return false;
    }

    let inst = this.instances.get(id);
    if (!inst) {
      // The channel is unknown on this machine: register it as a reader
      // channel that is keyed by the drive key of the remote channel.
      const name = `reader_${id.slice(0, 8)}`;
      const storageFolder = join(this.dataPath, `storage_${Date.now()}`);
      ensureDir(storageFolder);

      inst = {
        status: CHANNEL_STATUS.STOPPED,
        id,
        name,
        role: CHANNEL_ROLE.READER,
        key: id,
        description: normalizedDescription.value,
        storage: storageFolder,
        localDataFolder: null,
        drive: null,
        swarm: null,
        discovery: null,
        discoveryStatus: DISCOVERY_IDLE,
        discoveryError: null,
        discoveryRefreshes: 0,
        discoveryMisses: 0,
        discoveryLastRefresh: 0,
        peersDiscovered: 0,
        corestore: null,
        mirror: null,
        driveWatcher: null,
        local: null,
        startTime: null,
      };
      this.instances.set(id, inst);
      this.cfg.channels[id] = {
        name,
        key: id,
        role: CHANNEL_ROLE.READER,
        storage: storageFolder,
        localDataFolder: null,
        description: normalizedDescription.value,
      };
      if (saveConfig(this.cfg) === false) {
        this.log(`The configuration could not be written - the channel "${name}" is not persisted.`);
      }
      this.log(`Registered unknown channel ${id} as reader (${name}).`);
    } else if (inst.role === CHANNEL_ROLE.WRITER) {
      this.log(`Channel "${inst.name}" is a local writer channel - start it instead of joining it.`);
      return false;
    }

    // A description that was given for a channel that is already known is
    // applied right away - the reader keeps its name and gets the note.
    if (normalizedDescription.value) {
      const applied = this._applyDescription(id, normalizedDescription.value);
      if (!applied.ok) {
        this.log(`Could not store the description of "${id}": ${applied.error}`);
      }
    }

    // The join of a channel is serialized with its start: a join and a start
    // at the same time would open the same storage twice.
    const previous = this.startChains.get(id) || Promise.resolve();
    const run = () => this._joinChannelNow(id, localDataFolder);
    const chain = previous.then(run, run);
    this.startChains.set(id, chain.then(() => { }, () => { }));
    return chain;
  }

  // The real join of a reader channel.
  async _joinChannelNow(id, localDataFolder) {
    const inst = this.instances.get(id);
    if (!inst) {
      this.log(`Channel "${id}" does not exist.`);
      return false;
    }
    if (inst.role === CHANNEL_ROLE.WRITER) {
      this.log(`Channel "${inst.name}" is a local writer channel - start it instead of joining it.`);
      return false;
    }
    if (inst.status === CHANNEL_STATUS.RUNNING) {
      this.log(`Channel "${inst.name}" already running.`);
      return false;
    }

    if (!localDataFolder) {
      localDataFolder = join(this.dataPath, `reader_${id.slice(0, 8)}`);
    } else {
      // Sanitize user-provided localDataFolder
      if (!require('path').isAbsolute(localDataFolder)) {
        // Relative path: resolve inside dataPath
        localDataFolder = join(this.dataPath, localDataFolder);
        localDataFolder = require('path').resolve(localDataFolder);
        // Only check boundary for relative paths (security: prevent ../ traversal)
        if (!isPathInside(this.dataPath, localDataFolder)) {
          this.log(`localDataFolder must be inside ${this.dataPath}`);
          return false;
        }
      } else {
        // Absolute path: use as-is (user explicitly chose this location)
        localDataFolder = require('path').resolve(localDataFolder);
      }
    }
    ensureDir(localDataFolder);
    inst.localDataFolder = localDataFolder;
    inst.status = CHANNEL_STATUS.STARTING;
    // A new token: an older run of this channel becomes invalid.
    const token = (inst.runToken || 0) + 1;
    inst.runToken = token;

    try {
      await this._runReader(id, localDataFolder, token);

      // The instance role has to follow the configuration, otherwise
      // leaveChannel() would refuse a channel that was joined as reader.
      inst.role = CHANNEL_ROLE.READER;
      if (this.cfg.channels[id]) {
        this.cfg.channels[id].localDataFolder = localDataFolder;
        this.cfg.channels[id].role = CHANNEL_ROLE.READER;
        this.cfg.channels[id].wasRunning = true;
        saveConfig(this.cfg);
      }

      this.log(`Joined channel "${inst.name}" as reader.`);
      this.emit('status', this._getStatusSnapshot());
      return true;
    } catch (err) {
      // Release the resources that were created before the failure - a
      // half-open channel keeps the storage locked forever.
      inst.status = CHANNEL_STATUS.STOPPED;
      await this._stopChannelSafely(id);
      this.log(`Failed to join channel "${inst.name}":`, err.message);
      this.emit('status', this._getStatusSnapshot());
      return false;
    }
  }

  async _syncWriter(id) {
    const inst = this.instances.get(id);
    if (!inst || inst.status !== CHANNEL_STATUS.RUNNING) return;
    if (!inst.local || !inst.drive) return;

    const run = async () => {
      try {
        // Guard: if the local folder disappeared (unmounted drive, deleted
        // folder) we must not prune the channel content.
        if (!fs.existsSync(inst.localDataFolder)) {
          this.log(`  writer sync skipped: local folder is missing (${inst.localDataFolder})`);
          return;
        }

        // An empty local folder must never prune the whole drive. A wrong or
        // unmounted folder would delete the content of the channel for every
        // peer - the sync is skipped instead and the channel stays untouched.
        let localEntries;
        try {
          localEntries = fs.readdirSync(inst.localDataFolder);
        } catch (err) {
          this.log(`  writer sync skipped: local folder cannot be read (${err.message})`);
          return;
        }
        if (localEntries.length === 0) {
          this.log(`  writer sync skipped: local folder is empty (${inst.localDataFolder}) - the channel content was left untouched`);
          return;
        }

        // MirrorDrive(local, drive) - local is source, drive is mirror.
        // prune: true so that files removed from the local folder are also
        // removed from the drive - otherwise a deletion would never reach the
        // readers of the channel.
        // A fresh instance is created for every sync because the iterator of
        // an existing MirrorDrive is exhausted after the first pass.
        const mirror = new MirrorDrive(inst.local, inst.drive, { prune: true });
        for await (const diff of mirror) {
          this.log(`  writer sync: ${JSON.stringify(diff)}`);
        }
        await mirror.done(); // Ensure all pending operations complete
        this.log(`  writer sync done, version: ${inst.drive.version}`);
        // Invalidate size cache after sync
        this.sizeCache.delete(id);
      } catch (err) {
        this.log(`_syncWriter error:`, err.message);
      }
    };

    // Serialize the syncs of one channel: two concurrent mirrors would write
    // to the same drive and could corrupt the file list.
    inst.writerChain = (inst.writerChain || Promise.resolve()).then(run, run);
    return inst.writerChain;
  }

  // Mirrors the drive of the channel into the local folder of this device.
  //
  // The errors are propagated to the caller: the automatic sync catches them
  // (the drive watcher must not crash the channel), the manual restore of the
  // reader reports them to the user.
  async _mirrorReader(id) {
    const inst = this.instances.get(id);
    if (!inst || !inst.drive || !inst.local) return;

    // A fresh MirrorDrive is required for every sync: the iterator of an
    // existing instance is exhausted after the first pass, so a reused
    // instance would sync nothing at all.
    const mirror = new MirrorDrive(inst.drive, inst.local, { prune: false });
    for await (const diff of mirror) {
      this.log(`  reader sync: ${JSON.stringify(diff)}`);
    }
    await mirror.done();
    await this._propagateRemoteDeletions(id);
    this.sizeCache.delete(id);
  }

  async _syncReader(id) {
    const inst = this.instances.get(id);
    if (!inst || inst.status !== CHANNEL_STATUS.RUNNING) return;
    if (!inst.drive || !inst.local) return;

    const run = async () => {
      try {
        await this._mirrorReader(id);
        const current = this.instances.get(id);
        this.log(`  reader sync done, version: ${current.drive.version}`);
      } catch (err) {
        this.log(`_syncReader error:`, err.message);
      }
    };

    // Serialize the syncs of one channel (the drive watcher can fire while a
    // sync is still running).
    inst.readerChain = (inst.readerChain || Promise.resolve()).then(run, run);
    return inst.readerChain;
  }

  // Restores the local copy of the channel content from the drive.
  //
  // Deleting a shared file of a reader only removes the local copy - the file
  // is still in the drive of the channel and comes back with the next sync.
  // This method triggers that sync right away and reports how many files came
  // back, so the user does not have to wait for the next change of the drive.
  //
  // Only a reader can restore: for a writer the local folder is the source
  // of the channel, and a restore would push local files into the channel.
  async restoreFromDrive(id) {
    const inst = this.instances.get(id);
    if (!inst) throw new Error('Channel not found');
    if (inst.role !== CHANNEL_ROLE.READER) {
      throw new Error('Only a reader can restore files from the channel drive.');
    }
    if (inst.status !== CHANNEL_STATUS.RUNNING || !inst.drive || !inst.local) {
      throw new Error('The channel drive is only available while the channel is running.');
    }
    if (!inst.localDataFolder) throw new Error('The local folder of the channel is unknown.');

    const run = async () => {
      // The channel can be stopped while the restore waits for the queue of
      // the automatic sync - the drive is gone then and the restore would
      // report success without having restored anything.
      if (inst.status !== CHANNEL_STATUS.RUNNING || !inst.drive || !inst.local) {
        throw new Error('The channel drive is only available while the channel is running.');
      }
      const missing = await this._missingDriveFiles(id);
      await this._mirrorReader(id);
      const restored = missing.filter((rel) => {
        const target = join(inst.localDataFolder, rel);
        return fs.existsSync(target);
      });
      this.log(`  restore from drive: ${restored.length} of ${missing.length} files restored`);
      return { restored: restored.length, missing: missing.length, files: restored };
    };

    // The same serialization as the automatic sync: two mirrors would write to
    // the same folder at the same time.
    inst.readerChain = (inst.readerChain || Promise.resolve()).then(run, run);
    try {
      return await inst.readerChain;
    } catch (err) {
      throw new Error(`Restore from drive failed: ${err.message}`);
    }
  }

  // The files of the drive that are missing in the local folder of this device.
  async _missingDriveFiles(id) {
    const inst = this.instances.get(id);
    if (!inst || !inst.drive || !inst.localDataFolder) return [];
    const missing = [];
    try {
      for await (const entry of inst.drive.list('/')) {
        if (!entry || !entry.key) continue;
        // An entry without a blob is a directory - only the files are restored.
        const blob = entry.value ? entry.value.blob : null;
        if (!blob) continue;
        const rel = String(entry.key).replace(/^\/+/, '').replace(/\/+$/, '');
        if (!rel) continue;
        const target = join(inst.localDataFolder, rel);
        if (!isPathInside(inst.localDataFolder, target)) continue;
        if (!fs.existsSync(target)) missing.push(rel);
      }
    } catch (err) {
      this.log(`_missingDriveFiles error: ${err.message}`);
      throw new Error(`The channel drive could not be read: ${err.message}`);
    }
    return missing;
  }

  // Removes local files of the reader that were deleted in the drive.
  // Only files that were synced from the drive are touched - files that the
  // user put into the folder themselves are never removed.
  async _propagateRemoteDeletions(id) {
    const inst = this.instances.get(id);
    if (!inst || !inst.drive || !inst.localDataFolder) return;

    const remote = await this._listDrivePaths(inst.drive);
    // A drive that could not be listed completely must not be used to
    // delete local files: the missing entries would look like deletions.
    if (!remote) {
      this.log('  reader sync: the drive could not be listed - no local file was deleted');
      return;
    }
    const known = this._readManifest(id);

    for (const rel of known) {
      if (remote.has(rel)) continue;
      const target = join(inst.localDataFolder, rel);
      if (!isPathInside(inst.localDataFolder, target)) continue;
      try {
        const stat = fs.lstatSync(target);
        // A link is unlinked, never deleted recursively: a recursive delete
        // would follow the link and could remove a folder outside of the
        // channel folder.
        if (stat.isSymbolicLink()) fs.unlinkSync(target);
        else fs.rmSync(target, { recursive: true, force: true });
        this.log(`  reader sync: removed deleted file ${rel}`);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          this.log(`  reader sync: failed to remove ${rel}: ${err.message}`);
        }
      }
    }

    this._writeManifest(id, remote);
  }

  // The paths of the drive. Returns null when the drive could not be read -
  // a partial list must never be used to delete local files.
  async _listDrivePaths(drive) {
    const paths = new Set();
    try {
      for await (const entry of drive.list('/')) {
        const key = typeof entry === 'object' ? entry.key : entry;
        if (!key) continue;
        const rel = String(key).replace(/^[/\\]+/, '');
        if (rel) paths.add(rel);
      }
    } catch (err) {
      this.log(`_listDrivePaths error: ${err.message}`);
      return null;
    }
    return paths;
  }

  _manifestPath(id) {
    return join(this.dataPath, 'manifests', `${id}.json`);
  }

  _readManifest(id) {
    try {
      const p = this._manifestPath(id);
      if (!fs.existsSync(p)) return new Set();
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      return new Set(Array.isArray(data.files) ? data.files : []);
    } catch (_) {
      return new Set();
    }
  }

  _writeManifest(id, paths) {
    try {
      const p = this._manifestPath(id);
      ensureDir(dirname(p));
      fs.writeFileSync(p, JSON.stringify({ files: [...paths].sort() }, null, 2), 'utf8');
    } catch (err) {
      this.log(`_writeManifest error: ${err.message}`);
    }
  }

  _resetManifest(id) {
    try {
      const p = this._manifestPath(id);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (_) { }
  }

  async leaveChannel(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return;
    }

    const inst = this.instances.get(id);
    if (inst.role !== CHANNEL_ROLE.READER) {
      this.log(`Only reader can leave channel.`);
      return;
    }

    this.emit('leave:confirm', {
      id,
      name: inst.name,
      localDataFolder: inst.localDataFolder,
      storage: inst.storage,
    });
  }

  // Leaves a reader channel for good: the channel is stopped, removed from
  // the configuration and - when the user asks for it - the local copy of the
  // content is deleted.
  //
  // The result is reported back, so the caller can tell whether the channel
  // was really left instead of only claiming it.
  async leaveChannelNow(id, deleteLocalData) {
    if (!this.instances.has(id)) {
      const error = `Channel "${id}" does not exist.`;
      this.log(error);
      return { ok: false, error };
    }

    const inst = this.instances.get(id);
    if (inst.role !== CHANNEL_ROLE.READER) {
      const error = 'Only a reader can leave a channel.';
      this.log(error);
      return { ok: false, error };
    }

    // The storage is locked while the channel is running.
    // A start that is still running is finished first, so the leave cannot
    // race with a start that would open the storage again.
    await this._awaitStartChain(id);
    await this._stopChannelSafely(id);

    if (deleteLocalData) {
      try {
        clearDirectoryContents(inst.localDataFolder);
        this.log(`Cleared local data: ${inst.localDataFolder}`);
      } catch (err) {
        this.log(`Failed to clear local data ${inst.localDataFolder}: ${err.message}`);
      }
      try {
        if (inst.storage && fs.existsSync(inst.storage)) {
          fs.rmSync(inst.storage, { recursive: true, force: true });
          this.log(`Cleared storage: ${inst.storage}`);
        }
      } catch (err) {
        this.log(`Failed to clear storage ${inst.storage}: ${err.message}`);
      }
    }

    this.instances.delete(id);
    delete this.cfg.channels[id];
    this._resetManifest(id);
    if (this.cfg.default_channel_id === id) {
      const remaining = Object.keys(this.cfg.channels);
      this.cfg.default_channel_id = remaining.length > 0 ? remaining[0] : null;
    }
    saveConfig(this.cfg);
    // The drive and the size of the channel are gone.
    this.driveScanCache.delete(id);
    this.sizeCache.delete(id);

    this.log(`Left channel "${inst.name}" (${id}).`);
    this.emit('status', this._getStatusSnapshot());
    return { ok: true };
  }

  async clearChannelData(id, clearType) {
    const inst = this.instances.get(id);
    if (!inst) return;

    if (clearType === 'all' || clearType === 'storage') {
      try {
        if (inst.storage && fs.existsSync(inst.storage)) {
          fs.rmSync(inst.storage, { recursive: true, force: true });
        }
        ensureDir(inst.storage);
        // The manifest describes the content of the drive - it is invalid now.
        this._resetManifest(id);
        this.log(`Cleared storage: ${inst.storage}`);
      } catch (err) {
        this.log(`Failed to clear storage ${inst.storage}: ${err.message}`);
      }
    }

    if (clearType === 'all' || clearType === 'local') {
      try {
        clearDirectoryContents(inst.localDataFolder);
        this.log(`Cleared local data: ${inst.localDataFolder}`);
      } catch (err) {
        this.log(`Failed to clear local data ${inst.localDataFolder}: ${err.message}`);
      }
    }
  }

  listChannels() {
    const data = this._getStatusSnapshot();
    this.log('Channels:');
    data.forEach((ch) => {
      this.log(`  ${ch.name} [${ch.role}] ${ch.status} - ${ch.id.slice(0, 16)}...`);
    });
  }

  // Public API for IPC bridge
  getStatusSnapshot() {
    return this._getStatusSnapshot();
  }

  // Sets (or clears) the description of a channel.
  //
  // The description is stored in the configuration, so it survives a restart
  // of the application. An empty description clears it.
  setChannelDescription(id, description) {
    const inst = this.instances.get(id);
    if (!inst) return { ok: false, error: 'Channel not found' };
    const normalized = normalizeChannelDescription(description);
    if (!normalized.ok) return normalized;
    const applied = this._applyDescription(id, normalized.value);
    if (!applied.ok) return applied;
    this.emit('status', this._getStatusSnapshot());
    return { ok: true, description: normalized.value };
  }

  // Writes the description into the instance and into the configuration.
  //
  // The configuration is the durable place: a channel that was described
  // keeps its note after a restart of the application. When the file cannot
  // be written the failure is reported - the user must not be told that the
  // note was saved when it was not.
  _applyDescription(id, value) {
    const inst = this.instances.get(id);
    if (!inst) return { ok: false, error: 'Channel not found' };
    const channelConfig = this.cfg.channels[id];
    if (!channelConfig) {
      return { ok: false, error: 'Channel not found' };
    }
    // The old values are kept: when the file cannot be written the channel
    // goes back to the note that is really on the disk. The UI must not show
    // a description that a restart would lose.
    const previousInstanceValue = inst.description;
    const previousConfigValue = channelConfig.description;
    inst.description = value;
    channelConfig.description = value;
    if (saveConfig(this.cfg) === false) {
      inst.description = previousInstanceValue;
      channelConfig.description = previousConfigValue;
      return { ok: false, error: 'The description could not be saved to the configuration.' };
    }
    return { ok: true, description: value };
  }

  // Sets (or changes) the name of a channel.
  //
  // The name is only a label. The identity of a channel is its key, and the
  // storage and the local folder keep the paths they were created with - a
  // rename moves no data. The name is stored in the configuration, so it
  // survives a restart of the application.
  //
  // Two channels may not carry the same name: the name is what tells them
  // apart. The comparison ignores the case, because on Windows the two names
  // would be the same folder.
  setChannelName(id, name) {
    const inst = this.instances.get(id);
    if (!inst) return { ok: false, error: 'Channel not found' };
    const channelName = typeof name === 'string' ? name.trim() : '';
    // The name of a channel may become a folder name below the data
    // directory - it must not be able to point somewhere else.
    const nameError = validateChannelName(channelName);
    if (nameError) {
      this.log(`setChannelName rejected: ${nameError}`);
      return { ok: false, error: nameError };
    }
    // The same name again: there is nothing to write. This is checked before
    // the search for a duplicate, because another channel may carry a name
    // that only differs in the case ("Foo" and "foo") - the channel itself
    // keeps its own name in any case.
    if (channelName === inst.name) {
      return { ok: true, name: channelName };
    }
    const duplicateId = this._findChannelByName(channelName, id);
    if (duplicateId) {
      const error = `The name "${channelName}" is already used by the channel ${duplicateId}.`;
      this.log(`setChannelName rejected: ${error}`);
      return { ok: false, error };
    }
    const applied = this._applyName(id, channelName);
    if (!applied.ok) return applied;
    this.log(`The channel ${id} is now called "${channelName}".`);
    this.emit('status', this._getStatusSnapshot());
    return { ok: true, name: channelName };
  }

  // The channel that already carries a name. The channel that is renamed is
  // left out - it may keep its own name.
  _findChannelByName(name, excludeId) {
    const wanted = String(name || '').toLowerCase();
    for (const [id, inst] of this.instances) {
      if (id === excludeId) continue;
      if (String(inst.name || '').toLowerCase() === wanted) return id;
    }
    // A channel that is in the configuration but not (yet) in the instances
    // still owns its name.
    for (const [id, info] of Object.entries(this.cfg.channels || {})) {
      if (id === excludeId) continue;
      if (this.instances.has(id)) continue;
      if (String(info.name || '').toLowerCase() === wanted) return id;
    }
    return null;
  }

  // Writes the name into the instance and into the configuration.
  //
  // The configuration is the durable place: a renamed channel keeps its name
  // after a restart of the application. When the file cannot be written the
  // failure is reported - the user must not be told that the name was saved
  // when it was not.
  _applyName(id, value) {
    const inst = this.instances.get(id);
    if (!inst) return { ok: false, error: 'Channel not found' };
    const channelConfig = this.cfg.channels[id];
    if (!channelConfig) {
      return { ok: false, error: 'Channel not found' };
    }
    // The old values are kept: when the file cannot be written the channel
    // goes back to the name that is really on the disk.
    const previousInstanceValue = inst.name;
    const previousConfigValue = channelConfig.name;
    inst.name = value;
    channelConfig.name = value;
    if (saveConfig(this.cfg) === false) {
      inst.name = previousInstanceValue;
      channelConfig.name = previousConfigValue;
      return { ok: false, error: 'The name could not be saved to the configuration.' };
    }
    return { ok: true, name: value };
  }

  // The default local folder of a new channel: `dataPath/<name>`.
  //
  // A rename moves no data - the folder of the renamed channel keeps its
  // old name. A later channel that is created with that old name would
  // therefore share the folder with the renamed channel, and both would
  // write into the same directory on disk. When the folder is already used
  // by another channel, `dataPath/<name>-2`, `-3`, ... are used instead.
  //
  // Only the folders that are registered for a channel count as used. A
  // folder that is left over on disk is not: creating a channel with the
  // name of a removed channel keeps using its folder, as before.
  //
  // The paths are compared case-insensitively, because on Windows the two
  // spellings are the same directory.
  _pickDefaultLocalDataFolder(channelName) {
    const used = new Set();
    const remember = (folder) => {
      if (!folder || typeof folder !== 'string') return;
      used.add(resolve(folder).toLowerCase());
    };
    for (const inst of this.instances.values()) remember(inst.localDataFolder);
    for (const info of Object.values(this.cfg.channels || {})) remember(info.localDataFolder);
    const base = join(this.dataPath, channelName);
    let candidate = base;
    let counter = 1;
    while (used.has(resolve(candidate).toLowerCase())) {
      counter += 1;
      candidate = `${base}-${counter}`;
    }
    return candidate;
  }

  // Full information about one channel for the "Channel Info" dialog.
  //
  // The dialog shows two different things and must never mix them up:
  //   - the *local folder* of this device (the files the user can delete
  //     - it is listed recursively and contains directories as well)
  //   - the *drive* of the channel (the content that is actually shared with
  //     the other peers - also listed recursively by hyperdrive)
  // Both listings are capped; the totals are always the real ones.
  async getChannelInfo(id, options = {}) {
    if (!this.instances.has(id)) return null;
    const inst = this.instances.get(id);
    const limit = this._normalizeListLimit(options && options.limit);
    // The drive listing has to come first: it knows the names of *all* shared
    // entries, so the local files can be marked as shared even when the
    // listing that is shown to the user is truncated.
    const driveListing = await this._listDriveEntries(id, limit);
    const listing = await this._listChannelFiles(id, limit, driveListing);
    const size = inst.localDataFolder ? await this._measureFolderSize(id, inst.localDataFolder) : 0;
    const time = inst.startTime ? Math.floor((Date.now() - inst.startTime) / 1000 / 60) : 0;
    const { peers, peersDiscovered } = this._peerCounts(inst);
    return {
      id: inst.id,
      name: inst.name,
      role: inst.role,
      description: inst.description || '',
      status: inst.status,
      storage: inst.storage,
      localDataFolder: inst.localDataFolder,
      size,
      time,
      // The UI uses this to tell "stopped" apart from "running without peers".
      running: inst.status === CHANNEL_STATUS.RUNNING,
      version: inst.drive ? inst.drive.version : 0,
      // The peers that are connected right now.
      peers,
      // The peers the DHT announced for the channel - more than the connected
      // ones, because a peer can be known without being connected.
      peersDiscovered,
      // The state of the DHT lookup of the channel.
      discovery: inst.discoveryStatus || DISCOVERY_IDLE,
      // The reason of the last failure (null when there was none).
      discoveryError: inst.discoveryError || null,
      // How often the lookup was forced because the channel had no peers.
      discoveryRefreshes: inst.discoveryRefreshes || 0,
      files: listing.files,
      fileCount: listing.total,
      fileCountTruncated: listing.truncated,
      // Files and folders of the local folder - the real totals, even when
      // the listing itself is capped.
      localFileCount: listing.fileTotal,
      localDirCount: listing.dirTotal,
      // null = the drive is not available (channel stopped) -> nothing to show.
      driveFileCount: driveListing.total === null ? null : driveListing.fileTotal,
      driveDirCount: driveListing.total === null ? null : driveListing.dirTotal,
      driveFileCountTruncated: driveListing.truncated,
      driveFiles: driveListing.files,
      // The drive exists but could not be read completely.
      driveScanFailed: !!driveListing.failed,
    };
  }

  _normalizeListLimit(limit) {
    const parsed = parseInt(limit, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_FILE_LIST_LIMIT;
    return Math.min(parsed, MAX_FILE_LIST_LIMIT);
  }

  // Lists the content of a channel.
  //
  // The UI shows the files of the *local folder* (it can delete them), while
  // the channel content itself lives in the drive. Both numbers are reported
  // so the UI never presents a local directory listing as if it were the
  // drive content, and the totals are always the real ones (the listing
  // itself is capped).
  //
  // `driveListing` carries the names of *every* shared entry, so a file can be
  // marked as shared even if it is not part of the (truncated) listing that is
  // shown to the user.
  async _listChannelFiles(channelId, limit = DEFAULT_FILE_LIST_LIMIT, driveListing = null) {
    const inst = this.instances.get(channelId);
    if (!inst) {
      return { files: [], total: 0, truncated: false, driveFileCount: null };
    }

    const sharedNames = driveListing && driveListing.names ? driveListing.names : null;
    const sharedDirs = driveListing && driveListing.dirNames ? driveListing.dirNames : null;

    const files = [];
    if (inst.localDataFolder && fs.existsSync(inst.localDataFolder)) {
      const collectFiles = (dirPath, basePath = '') => {
        let entries;
        try {
          entries = fs.readdirSync(dirPath);
        } catch (_) {
          return;
        }
        for (const name of entries) {
          const fullPath = join(dirPath, name);
          try {
            // lstat instead of stat: a link is never followed, otherwise the
            // listing would show the content of a folder outside of the
            // channel folder.
            const stat = fs.lstatSync(fullPath);
            const relativePath = basePath ? basePath + '/' + name : name;
            if (stat.isSymbolicLink()) continue;
            if (stat.isDirectory()) {
              files.push({
                name: relativePath + '/',
                size: 0,
                isDir: true,
                shared: this._isSharedEntry(relativePath, true, sharedNames, sharedDirs),
              });
              collectFiles(fullPath, relativePath);
            } else if (stat.isFile()) {
              files.push({
                name: relativePath,
                size: stat.size,
                isDir: false,
                shared: this._isSharedEntry(relativePath, false, sharedNames, sharedDirs),
              });
            }
          } catch (_) { }
        }
      };
      collectFiles(inst.localDataFolder);
    }

    const total = files.length;
    // The counts are taken over the *whole* listing, before it is capped, so
    // the UI can show the real number of files and folders even when only a
    // part of the listing fits into the answer.
    const fileTotal = files.filter((f) => !f.isDir).length;
    const dirTotal = total - fileTotal;
    const maxListed = this._normalizeListLimit(limit);
    const listed = files.slice(0, maxListed);

    return {
      files: listed,
      total,
      truncated: total > listed.length,
      fileTotal,
      dirTotal,
    };
  }

  // Is a local entry part of the shared channel content?
  // A file is shared when the drive contains an entry with the same name, a
  // directory is shared when the drive contains any entry below it.
  // undefined means "cannot be told" - that is the case when the drive is not
  // available (the channel is stopped). The UI shows no badge in that case
  // instead of claiming that the file is local only.
  _isSharedEntry(relativePath, isDir, sharedNames, sharedDirs) {
    if (!sharedNames && !sharedDirs) return undefined;
    const normalized = String(relativePath).replace(/^\/+/, '').replace(/\/+$/, '');
    if (!normalized) return false;
    if (isDir) {
      return sharedDirs ? sharedDirs.has(normalized) : false;
    }
    return sharedNames ? sharedNames.has(normalized) : false;
  }

  // Lists the entries of the drive of a channel - that is the content that is
  // shared with the other peers. `total` is null when the drive is not
  // available (the channel is stopped), because then nothing can be said
  // about the content.
  //
  // Besides the (capped) listing it also returns the names of *all* entries
  // and of all directories that contain them. They are used to tell a shared
  // file from a local-only one - that decision must not depend on the listing
  // that is shown to the user, because that listing can be truncated.
  async _listDriveEntries(channelId, limit = DEFAULT_FILE_LIST_LIMIT) {
    const inst = this.instances.get(channelId);
    if (!inst || !inst.drive) {
      return { files: [], total: null, truncated: false, fileTotal: 0, dirTotal: 0, names: null, dirNames: null, failed: false };
    }

    // The scan walks the whole drive, so it is only repeated when the drive
    // version changed. The dialog polls every few seconds and an unchanged
    // channel must not cost a full scan every time.
    // A failed scan is never cached - the next poll tries again.
    const version = typeof inst.drive.version === 'number' ? inst.drive.version : null;
    const cached = version === null ? null : this.driveScanCache.get(channelId);
    let scan = cached && cached.version === version ? cached.scan : null;
    if (!scan) {
      scan = await this._scanDrive(inst.drive);
      if (scan.failed) {
        this.driveScanCache.delete(channelId);
      } else {
        this.driveScanCache.set(channelId, { version, scan });
      }
    }

    const maxListed = this._normalizeListLimit(limit);
    const files = scan.files.slice(0, maxListed);

    return {
      files,
      total: scan.total,
      truncated: scan.total === null ? false : scan.total > files.length,
      // The number of files (the drive can also contain folder entries).
      fileTotal: scan.fileTotal,
      // The number of folders - every directory on the way to a file counts.
      dirTotal: scan.dirNames ? scan.dirNames.size : 0,
      names: scan.names,
      dirNames: scan.dirNames,
      failed: !!scan.failed,
    };
  }

  // Reads every entry of a drive once.
  //
  // If the drive cannot be read completely the partial result is worthless:
  // a file that was not seen yet would be reported as "local only" even when it
  // is shared. A failed scan therefore returns no names at all - the UI then
  // shows "unknown" instead of a wrong ownership.
  async _scanDrive(drive) {
    const files = [];
    const names = new Set();
    const dirNames = new Set();
    let total = 0;
    let fileTotal = 0;
    try {
      for await (const entry of drive.list('/')) {
        if (!entry || !entry.key) continue;
        total++;
        // The keys of the drive start with a slash - the local listing is
        // relative, so the slash is removed to make both comparable.
        const name = String(entry.key).replace(/^\/+/, '').replace(/\/+$/, '');
        if (!name) continue;
        names.add(name);
        // Every directory on the way down is shared as well.
        const parts = name.split('/');
        for (let i = 1; i < parts.length; i++) {
          dirNames.add(parts.slice(0, i).join('/'));
        }
        const blob = entry.value ? entry.value.blob : null;
        const isDir = !blob;
        if (isDir) {
          dirNames.add(name);
        } else {
          fileTotal++;
        }
        files.push({
          name,
          size: blob && typeof blob.byteLength === 'number' ? blob.byteLength : null,
          isDir,
        });
      }
    } catch (_) {
      return { files: [], total: null, fileTotal: 0, names: null, dirNames: null, failed: true };
    }
    return { files, total, fileTotal, names, dirNames, failed: false };
  }

  getLocalPath(id) {
    if (!this.instances.has(id)) return null;
    return this.instances.get(id).localDataFolder;
  }

  // The folder that holds the local copy of the channel data (the corestore
  // storage of this device). It is not the shared content of the channel.
  getStoragePath(id) {
    if (!this.instances.has(id)) return null;
    return this.instances.get(id).storage;
  }

  // Deletes a file or a folder of the local folder of a channel.
  //
  // The path is checked twice: lexically (no "..", no absolute path) and
  // physically (the real path of the target has to stay inside the real path
  // of the channel folder). A link or a junction that points somewhere else
  // passes the first check and fails the second one - that is the difference
  // between "the name looks harmless" and "the file really is inside".
  //
  // The entry that is deleted is always the one that was asked for: a link is
  // removed itself, the file it points to is not touched.
  deleteLocalFile(channelId, filePath) {
    const inst = this.instances.get(channelId);
    if (!inst) {
      return { ok: false, error: `Channel "${channelId}" does not exist.` };
    }
    const localFolder = inst.localDataFolder;
    if (!localFolder) {
      return { ok: false, error: 'The channel has no local folder.' };
    }
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return { ok: false, error: 'No file was given.' };
    }

    const target = resolve(localFolder, filePath);
    if (!isPathInside(localFolder, target)) {
      return { ok: false, error: 'The path is outside of the local folder of the channel.' };
    }

    // The real path of the folder and of the target: a link that leaves the
    // folder is resolved here and rejected.
    let realBase;
    try {
      realBase = fs.realpathSync(localFolder);
    } catch (err) {
      return { ok: false, error: `The local folder is not readable: ${err.message}` };
    }
    let realTarget;
    try {
      realTarget = fs.realpathSync(target);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { ok: false, error: 'The file does not exist.' };
      }
      return { ok: false, error: `The file cannot be read: ${err.message}` };
    }
    if (!isPathInside(realBase, realTarget)) {
      return { ok: false, error: 'The path is outside of the local folder of the channel.' };
    }

    try {
      // The entry is looked at once more right before it is removed: a link
      // that was created in between the check and the deletion must not be
      // followed.
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) {
        return { ok: false, error: 'The path is a link and cannot be deleted here.' };
      }
      if (stat.isDirectory()) {
        fs.rmSync(target, { recursive: true, force: true });
      } else {
        fs.rmSync(target, { force: true });
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        return { ok: false, error: `The file could not be deleted: ${err.message}` };
      }
    }

    this.log(`Deleted "${filePath}" from the local folder of channel "${channelId}".`);
    return { ok: true };
  }

  async addFile(id, fileName, content) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return false;
    }
    const inst = this.instances.get(id);
    if (inst.role !== CHANNEL_ROLE.WRITER) {
      this.log(`Only writer can add files.`);
      return false;
    }
    if (!inst.localDataFolder) {
      this.log(`No localDataFolder configured.`);
      return false;
    }
    // Sanitize fileName to prevent path traversal attacks
    const safeName = fileName.replace(/^[\/\\]+/, '').replace(/\.\.[\/\\]/g, '');
    if (!safeName || safeName !== fileName) {
      this.log(`Invalid file name: ${fileName}`);
      return false;
    }
    try {
      const filePath = join(inst.localDataFolder, safeName);
      // Verify path is still inside localDataFolder (defensive)
      if (!isPathInside(inst.localDataFolder, filePath)) {
        this.log(`Path traversal attempt detected: ${fileName}`);
        return false;
      }
      // Content has to be textual or binary. Anything else (plain objects,
      // ArrayBuffer without a byte offset, ...) used to be written as the
      // literal string "{}" and silently corrupted the file.
      let payload = null;
      if (Buffer.isBuffer(content)) {
        payload = content;
      } else if (typeof content === 'string') {
        payload = Buffer.from(content, 'utf8');
      } else if (content instanceof ArrayBuffer) {
        payload = Buffer.from(new Uint8Array(content));
      } else if (ArrayBuffer.isView(content)) {
        payload = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
      }
      if (!payload) {
        this.log(`Unsupported content type for file ${safeName}: ${typeof content}`);
        return false;
      }
      fs.writeFileSync(filePath, payload);
      this.log(`File added: ${safeName}`);
      // Trigger sync
      await this._syncWriter(id);
      return true;
    } catch (err) {
      this.log(`Failed to add file ${safeName}:`, err.message);
      return false;
    }
  }

  // Information about this build and the runtime it runs on.
  //
  // The desktop application shows the same values on its About page. The TUI
  // needs them for its "about" command - both read the same manifest, so the
  // two interfaces cannot report different versions of the application.
  getRuntimeInfo() {
    const manifest = readBackendManifest();
    return {
      name: manifest.name || 'hyperdistribute-backend',
      version: manifest.version || '',
      description: manifest.description || '',
      license: manifest.license || '',
      author: manifest.author || '',
      node: process.versions.node || '',
      platform: process.platform || '',
      arch: process.arch || '',
    };
  }
}

module.exports = { ChannelService };
