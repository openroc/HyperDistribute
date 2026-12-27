// backend/src/lib/channel.js

const fs = require('fs');
const { join, dirname } = require('path');
const { EventEmitter } = require('events');

const Hyperdrive = require('hyperdrive');
const Hyperswarm = require('hyperswarm');
const Corestore = require('corestore');
const LocalDrive = require('localdrive');
const MirrorDrive = require('mirror-drive');
const chokidar = require('chokidar');

const { CHANNEL_ROLE, CHANNEL_STATUS } = require('../../../shared/index.js');
const { loadConfig, saveConfig, getDataPath, ensureDir } = require('./config');

// How many entries of a listing (local folder or drive) are returned by
// default, and the upper bound the UI may ask for.
const DEFAULT_FILE_LIST_LIMIT = 100;
const MAX_FILE_LIST_LIMIT = 1000;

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
          key: info.key,
          storage: info.storage,
          localDataFolder: info.localDataFolder,
          drive: null,
          swarm: null,
          discovery: null,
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

    // Mark all running channels as wasRunning before stopping
    for (const [id, inst] of this.instances) {
      if (inst.status === CHANNEL_STATUS.RUNNING) {
        if (this.cfg.channels[id]) {
          this.cfg.channels[id].wasRunning = true;
        }
      }
    }
    saveConfig(this.cfg);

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

    if (this.autoSyncWatches.has(id)) {
      const w = this.autoSyncWatches.get(id);
      if (w && typeof w.close === 'function') w.close();
      this.autoSyncWatches.delete(id);
    }

    if (inst.discovery) {
      try { await inst.discovery.destroy(); } catch (_) { }
    }
    if (inst.swarm) {
      try {
        if (inst.drive) await inst.swarm.leave(inst.drive.discoveryKey);
        await inst.swarm.clear();
      } catch (_) { }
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

  _updateStatus() {
    try {
      const data = [];
      this.instances.forEach((inst, id) => {
        try {
          const version = inst.drive ? (inst.drive.version || 0) : 0;
          const peers = inst.swarm ? (inst.swarm.peers ? inst.swarm.peers.size : 0) : 0;
          const time = inst.startTime
            ? Math.floor((Date.now() - inst.startTime) / 1000 / 60)
            : 0;
          const size = inst.localDataFolder ? this._getCachedFolderSize(id, inst.localDataFolder) : 0;
          data.push({
            id,
            name: inst.name,
            role: inst.role,
            status: inst.status,
            storage: inst.storage,
            localDataFolder: inst.localDataFolder,
            size,
            version,
            peers,
            time,
          });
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
        const version = inst.drive ? (inst.drive.version || 0) : 0;
        const peers = inst.swarm ? (inst.swarm.peers ? inst.swarm.peers.size : 0) : 0;
        const time = inst.startTime
          ? Math.floor((Date.now() - inst.startTime) / 1000 / 60)
          : 0;
        const size = inst.localDataFolder ? this._getCachedFolderSize(id, inst.localDataFolder) : 0;
        data.push({
          id,
          name: inst.name,
          role: inst.role,
          status: inst.status,
          storage: inst.storage,
          localDataFolder: inst.localDataFolder,
          size,
          version,
          peers,
          time,
        });
      } catch (_) { }
    });
    return data;
  }

  // ========== Channel CRUD ==========

  async createChannel(name, localDataFolder) {
    if (!name) {
      this.log('create <name> [localDataFolder]');
      return;
    }

    // Check in-memory instances first
    for (const [, inst] of this.instances) {
      if (inst.name === name) {
        this.log(`Channel "${name}" already exists.`);
        return;
      }
    }

    // Check config for the same name. The old entry is replaced so the new channel
    // can take the name, but its storage is kept (renamed aside) instead of being
    // deleted: creating a same-name channel must never destroy the previous
    // channel's data irrecoverably. The kept path is logged for recovery.
    for (const [configId, configInfo] of Object.entries(this.cfg.channels)) {
      if (configInfo.name === name) {
        this.log(`Found old config for channel "${name}", replacing it (old storage is kept).`);
        if (configInfo.storage && fs.existsSync(configInfo.storage)) {
          const kept = `${configInfo.storage}.replaced-${Date.now()}`;
          try {
            fs.renameSync(configInfo.storage, kept);
            this.log(`Old storage of channel "${name}" kept at ${kept}`);
          } catch (err) {
            this.log(`Could not move old storage of channel "${name}" aside (${err.message}). It was left in place, not deleted.`);
          }
        }
        delete this.cfg.channels[configId];
        break;
      }
    }

    if (!localDataFolder) {
      localDataFolder = join(this.dataPath, name);
    } else {
      // Sanitize user-provided localDataFolder
      if (!require('path').isAbsolute(localDataFolder)) {
        // Relative path: resolve inside dataPath
        localDataFolder = join(this.dataPath, localDataFolder);
        localDataFolder = require('path').resolve(localDataFolder);
        // Only check boundary for relative paths (security: prevent ../ traversal)
        if (!isPathInside(this.dataPath, localDataFolder)) {
          this.log(`localDataFolder must be inside ${this.dataPath}`);
          return;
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
        name,
        key: channelId,
        role: CHANNEL_ROLE.WRITER,
        storage: storageFolder,
        localDataFolder,
      };

      if (!this.cfg.default_channel_id) {
        this.cfg.default_channel_id = channelId;
      }

      saveConfig(this.cfg);

      this.instances.set(channelId, {
        status: CHANNEL_STATUS.STOPPED,
        id: channelId,
        name,
        role: CHANNEL_ROLE.WRITER,
        key: channelId,
        storage: storageFolder,
        localDataFolder,
        drive: null,
        swarm: null,
        discovery: null,
        corestore: null,
        mirror: null,
        local: null,
        startTime: null,
      });

      this.log(`Created channel: ${name} (${channelId})`);
      this.log(`  storage: ${storageFolder}`);
      this.log(`  local: ${localDataFolder}`);
      this.log(`  role: writer`);
      if (channelId === this.cfg.default_channel_id) {
        this.log(`  (set as default channel)`);
      }
    } catch (err) {
      this.log(`Failed to create channel ${name}:`, err.message);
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

    inst.status = CHANNEL_STATUS.STARTING;
    // The drive of the previous run is gone - the cached scan must not be
    // reused for the new one.
    this.driveScanCache.delete(id);

    try {
      if (inst.role === CHANNEL_ROLE.READER) {
        const folder = inst.localDataFolder || join(this.dataPath, `reader_${id.slice(0, 8)}`);
        await this._runReader(id, folder);
      } else {
        await this._runWriter(id);
      }

      this.log(`Channel "${inst.name}" started successfully.`);
      this.emit('status', this._getStatusSnapshot());
      return true;
    } catch (err) {
      // Release everything that was already created - otherwise the corestore
      // keeps the storage locked and the channel can never be started again.
      await this._stopChannelSafely(id);
      inst.status = CHANNEL_STATUS.STOPPED;

      if (isStorageLockError(err)) {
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

  // Opens the drive/swarm resources of a writer channel and enables the
  // local folder -> drive mirroring.
  async _runWriter(id) {
    const inst = this.instances.get(id);

    const driveKey = Buffer.from(inst.key, 'hex');
    const corestore = new Corestore(inst.storage);
    const drive = new Hyperdrive(corestore, driveKey);
    await drive.ready();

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
      this.emit('peer:connected', { channelId: id, peerId });
    });
    swarm.on('error', (err) => this.log(`Swarm error: ${err}`));

    const discovery = swarm.join(drive.discoveryKey, { server: true, client: true });
    inst.discovery = discovery;
    await discovery.flushed().catch((err) => {
      this.log(`discovery.flushed() error: ${err.message}`);
    });

    const doneFindingPeers = drive.findingPeers();
    await swarm.flush().catch((err) => {
      this.log(`swarm.flush() error: ${err.message}`);
      doneFindingPeers();
    });

    inst.startTime = Date.now();
    inst.status = CHANNEL_STATUS.RUNNING;

    // Save running state to config
    if (this.cfg.channels[id]) {
      this.cfg.channels[id].wasRunning = true;
      saveConfig(this.cfg);
    }

    if (inst.localDataFolder) {
      ensureDir(inst.localDataFolder);
      inst.local = new LocalDrive(inst.localDataFolder);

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
  async _runReader(id, localDataFolder) {
    const inst = this.instances.get(id);

    const driveKey = Buffer.from(inst.key, 'hex');
    const corestore = new Corestore(inst.storage);
    const drive = new Hyperdrive(corestore, driveKey);
    await drive.ready();

    inst.corestore = corestore;
    inst.drive = drive;

    this.log(`Joining channel "${inst.name}" as reader...`);

    const swarm = new Hyperswarm();
    inst.swarm = swarm;
    swarm.on('connection', (conn) => {
      drive.replicate(conn);
      const peerId = conn.remotePublicKey.toString('hex');
      this.log(`  peer connected: ${peerId}`);
      this.emit('peer:connected', { channelId: id, peerId });
    });
    swarm.on('error', (err) => this.log(`Swarm error: ${err}`));

    const discovery = swarm.join(drive.discoveryKey, { server: false, client: true });
    inst.discovery = discovery;
    await discovery.flushed().catch((err) => {
      this.log(`discovery.flushed() error: ${err.message}`);
    });

    const doneFindingPeers = drive.findingPeers();
    await swarm.flush().then(doneFindingPeers, doneFindingPeers);

    ensureDir(localDataFolder);
    inst.localDataFolder = localDataFolder;
    inst.local = new LocalDrive(localDataFolder);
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

  async joinChannel(id, localDataFolder) {
    id = String(id || '').trim();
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
        storage: storageFolder,
        localDataFolder: null,
        drive: null,
        swarm: null,
        discovery: null,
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
      };
      saveConfig(this.cfg);
      this.log(`Registered unknown channel ${id} as reader (${name}).`);
    } else if (inst.role === CHANNEL_ROLE.WRITER) {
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

    try {
      await this._runReader(id, localDataFolder);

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
    const known = this._readManifest(id);

    for (const rel of known) {
      if (remote.has(rel)) continue;
      const target = join(inst.localDataFolder, rel);
      if (!isPathInside(inst.localDataFolder, target)) continue;
      try {
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
          this.log(`  reader sync: removed deleted file ${rel}`);
        }
      } catch (err) {
        this.log(`  reader sync: failed to remove ${rel}: ${err.message}`);
      }
    }

    this._writeManifest(id, remote);
  }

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
    return {
      id: inst.id,
      name: inst.name,
      role: inst.role,
      status: inst.status,
      storage: inst.storage,
      localDataFolder: inst.localDataFolder,
      size,
      time,
      // The UI uses this to tell "stopped" apart from "running without peers".
      running: inst.status === CHANNEL_STATUS.RUNNING,
      version: inst.drive ? inst.drive.version : 0,
      peers: inst.swarm && inst.swarm.peers ? inst.swarm.peers.size : 0,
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
            const stat = fs.statSync(fullPath);
            const relativePath = basePath ? basePath + '/' + name : name;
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

  channelInfo(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return;
    }
    const inst = this.instances.get(id);
    this.log(`Channel: ${inst.name}`);
    this.log(`  id: ${inst.id}`);
    this.log(`  role: ${inst.role}`);
    this.log(`  status: ${inst.status}`);
    this.log(`  storage: ${inst.storage}`);
    this.log(`  localDataFolder: ${inst.localDataFolder}`);
    if (inst.drive) {
      this.log(`  version: ${inst.drive.version}`);
      this.log(`  writable: ${inst.drive.writable}`);
    }
    if (inst.swarm) {
      this.log(`  peers: ${inst.swarm.peers ? inst.swarm.peers.size : 0}`);
    }
  }
}

module.exports = { ChannelService };
