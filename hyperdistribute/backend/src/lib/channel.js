// backend/src/lib/channel.js

const fs = require('fs');
const { join, dirname, resolve, relative, isAbsolute } = require('path');
const { EventEmitter } = require('events');

const Hyperdrive = require('hyperdrive');
const Hyperswarm = require('hyperswarm');
const Corestore = require('corestore');
const LocalDrive = require('localdrive');
const MirrorDrive = require('mirror-drive');
const chokidar = require('chokidar');

const { CHANNEL_ROLE, CHANNEL_STATUS, IPC_CHANNELS } = require('../../../shared/index.js');
const { loadConfig, saveConfig, getDataPath, ensureDir } = require('./config');
const { readBackendManifest } = require('./manifest');
const { isPathInside, guardLocalDrive, resolveSafeFilePath } = require('./paths');
const { validateChannelName, normalizeChannelDescription } = require('./validate');
const {
  versionFileMap,
  safeBlobsLength,
  restoreLocalFolder,
  repairMarkerPath,
  hasRepairMarker,
  writeRepairMarker,
  setRepairState,
  localFileNames,
  normalizeVersionLimit,
  normalizeVersion,
  getChannelVersions,
  previewChannelTruncate,
  truncateChannel,
} = require('./history');

// The manifest of this backend.
//
// It is read once and then kept: the file does not change while the
// application runs. The reading itself lives in lib/manifest.js - it knows
// the places the manifest can be and it reports what went wrong when none
// of them can be read.

// How many entries of a listing (local folder or drive) are returned by
// default, and the upper bound the UI may ask for.
const DEFAULT_FILE_LIST_LIMIT = 100;
const MAX_FILE_LIST_LIMIT = 1000;

// The limits of the local folder walk of _listChannelFiles.
//
// The walk must not run unbounded: the info dialog lists the folder every
// few seconds and a folder with hundreds of thousands of files would keep
// the event loop busy again and again. The walk stops at these limits and
// the answer says that it was cut off (scanTruncated).
const LIST_SCAN_MAX_DEPTH = 24;
const LIST_SCAN_MAX_ENTRIES = 20000;
// How many folders are read at the same time.
const LIST_SCAN_CONCURRENCY = 8;

// Walks a local data folder asynchronously and reports every entry.
//
// A link is never followed: with "withFileTypes" the type comes from the
// directory entry itself, so a symbolic link is skipped without touching
// its target - the listing would show the content of a folder outside of
// the channel folder.
async function walkLocalFolder(root, onEntry) {
  const state = { truncated: false };

  const readFolder = async (task) => {
    if (state.truncated) return;
    let entries;
    try {
      entries = await fs.promises.readdir(task.dir, { withFileTypes: true });
    } catch (_) {
      // A folder that cannot be read is skipped, exactly as the synchronous
      // walk did before.
      return;
    }
    for (const entry of entries) {
      if (state.count >= LIST_SCAN_MAX_ENTRIES) {
        state.truncated = true;
        return;
      }
      state.count++;
      const relativePath = task.base ? task.base + '/' + entry.name : entry.name;
      const fullPath = join(task.dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        onEntry({ name: relativePath + '/', path: relativePath, size: 0, isDir: true });
        if (task.depth + 1 < LIST_SCAN_MAX_DEPTH) {
          task.queue.push({ dir: fullPath, base: relativePath, depth: task.depth + 1 });
        } else {
          state.truncated = true;
        }
      } else if (entry.isFile()) {
        let size = 0;
        try {
          size = (await fs.promises.lstat(fullPath)).size;
        } catch (_) { }
        onEntry({ name: relativePath, path: relativePath, size, isDir: false });
      }
    }
  };

  const queue = [{ dir: root, base: '', depth: 0 }];
  let pending = [];
  while (queue.length > 0 || pending.length > 0) {
    while (queue.length > 0 && pending.length < LIST_SCAN_CONCURRENCY) {
      const task = queue.shift();
      task.queue = queue;
      pending.push(readFolder(task));
    }
    if (pending.length > 0) {
      const running = pending;
      pending = [];
      await Promise.all(running);
    }
  }
  return state;
}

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

// The maximum time a single DHT refresh of the watchdog may take.
//
// The refreshes of the channels run at the same time, but each of them is
// bound to this timeout: a lookup that hangs must not keep the watchdog
// busy forever - the next round would never start.
const WATCHDOG_REFRESH_TIMEOUT = 20000;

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

// Removes everything inside a directory but keeps the directory itself.
//
// The folder is only emptied when that is safe. A folder that *is* the data
// directory, a folder that contains the data directory or a drive root would
// take the storages of the channels with it - emptying such a folder is
// refused instead of performed.
//
// The result is reported: a caller that empties a folder has to know whether
// it really happened - a silently ignored failure would leave the user with
// a "deleted" folder that is still full.
function clearDirectoryContents(dir, dataPath) {
  if (!dir) return { ok: false, error: 'No local folder was given.' };
  const target = resolve(dir);
  if (dataPath) {
    const data = resolve(dataPath);
    if (target === data) {
      return { ok: false, error: `Refusing to empty the data directory ${target}.` };
    }
    if (isPathInside(target, data)) {
      return { ok: false, error: `Refusing to empty ${target} - it contains the data directory ${data}.` };
    }
  }
  // The root of a drive (C:\, /, ...) is never emptied.
  if (dirname(target) === target) {
    return { ok: false, error: `Refusing to empty the drive root ${target}.` };
  }
  if (!fs.existsSync(target)) return { ok: true };
  try {
    for (const name of fs.readdirSync(target)) {
      fs.rmSync(join(target, name), { recursive: true, force: true });
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `The folder ${target} could not be emptied: ${err.message}` };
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
    // The starts of a channel are serialized: { channelId: Promise }.
    this.startChains = new Map();
    this.statusTimer = null;
    this.sizeCache = new Map(); // { channelId: { size, timestamp } }
    // The scan of the drive is expensive for large channels and the dialog
    // refreshes itself every few seconds. The result is therefore cached and
    // only rescanned when the drive version changes.
    this.driveScanCache = new Map(); // { channelId: { version, scan } }
    // The promises of the size scans that are running right now. A second
    // request for the same folder waits for the running scan.
    this.sizeRefreshInFlight = new Map();
    this.SIZE_CACHE_TTL = 15000; // 15 seconds TTL - reduced from 5s
    this.lastStatusData = null; // For dirty-flag comparison
    this.STATUS_INTERVAL = 5000; // 5 seconds between status updates
    // The start of a channel may not wait for the DHT forever.
    this.START_TIMEOUT = START_TIMEOUT;
    // The watchdog looks for the peers of a channel that has none.
    this.WATCHDOG_INTERVAL = WATCHDOG_INTERVAL;
    this.WATCHDOG_MAX_INTERVAL = WATCHDOG_MAX_INTERVAL;
    this.watchdogTimer = null;
    // A single DHT refresh may not block the watchdog: one channel whose
    // lookup hangs must not hold back the lookup of the other channels.
    this.WATCHDOG_REFRESH_TIMEOUT = WATCHDOG_REFRESH_TIMEOUT;
  }

  setLogger(logFn) {
    if (typeof logFn === 'function') {
      this.log = logFn;
    }
  }

  // Changes the data directory and persists it in the config.
  //
  // The channels that already exist move with it: their storage and their
  // local folder live below the data directory. A data directory that is
  // changed without moving them would leave every channel pointing at a
  // folder that is not used any more - the next start would create new and
  // empty storages, and the old ones would be lost.
  //
  // The migration is all or nothing: when a folder cannot be moved, the
  // folders that were already moved are moved back and the data directory
  // stays where it was.
  async setDataPath(dataPath) {
    if (!dataPath) return false;
    const newDataPath = getDataPath({ data_path: dataPath });
    const oldDataPath = resolve(this.dataPath);
    if (newDataPath === oldDataPath) {
      this.cfg.data_path = dataPath;
      saveConfig(this.cfg);
      this.log(`Data path set to: ${this.dataPath}`);
      return true;
    }

    // A running channel holds a lock on its storage - the folder cannot be
    // moved while the channel runs.
    for (const id of [...this.instances.keys()]) {
      await this._awaitStartChain(id);
      await this._stopChannelSafely(id);
    }

    try {
      ensureDir(newDataPath);
    } catch (err) {
      this.log(`The data directory ${newDataPath} could not be created: ${err.message}`);
      return false;
    }

    const moves = [];
    for (const [id, info] of Object.entries(this.cfg.channels || {})) {
      if (info.storage) moves.push({ id, kind: 'storage', from: info.storage, previous: info.storage });
      if (info.localDataFolder) moves.push({ id, kind: 'local', from: info.localDataFolder, previous: info.localDataFolder });
    }
    // The manifests describe the content of the drives - they belong to the
    // data directory and move with it.
    moves.push({ id: null, kind: 'manifests', from: join(oldDataPath, 'manifests'), previous: null });

    const done = [];
    for (const move of moves) {
      const from = resolve(move.from);
      // Only the folders that belong to the old data directory move. A local
      // folder that the user has put somewhere else stays where it is.
      if (from === oldDataPath || !isPathInside(oldDataPath, from)) continue;
      const to = join(newDataPath, relative(oldDataPath, from));
      const result = this._moveFolder(from, to);
      if (!result.ok) {
        // Everything that was already moved goes back - the data directory
        // stays where it was and nothing is lost.
        this._undoFolderMoves(done);
        const error = `The data directory could not be changed: ${result.error}`;
        this.log(error);
        return false;
      }
      done.push({ from, to, move });
    }

    // The configuration follows the folders.
    for (const entry of done) {
      if (!entry.move.id) continue;
      const info = this.cfg.channels[entry.move.id];
      const inst = this.instances.get(entry.move.id);
      if (entry.move.kind === 'storage') {
        if (info) info.storage = entry.to;
        if (inst) inst.storage = entry.to;
      } else if (entry.move.kind === 'local') {
        if (info) info.localDataFolder = entry.to;
        if (inst) inst.localDataFolder = entry.to;
      }
    }

    this.cfg.data_path = dataPath;
    if (saveConfig(this.cfg) === false) {
      // The folders were moved but the configuration could not be written -
      // the channels would not be found after a restart. Everything goes
      // back to where it was.
      for (const entry of done) {
        if (!entry.move.id) continue;
        const info = this.cfg.channels[entry.move.id];
        const inst = this.instances.get(entry.move.id);
        if (entry.move.kind === 'storage') {
          if (info) info.storage = entry.move.previous;
          if (inst) inst.storage = entry.move.previous;
        } else if (entry.move.kind === 'local') {
          if (info) info.localDataFolder = entry.move.previous;
          if (inst) inst.localDataFolder = entry.move.previous;
        }
      }
      this._undoFolderMoves(done);
      this.log('The configuration could not be written - the data directory was not changed.');
      return false;
    }

    this.dataPath = newDataPath;
    ensureDir(this.dataPath);
    this.log(`Data path set to: ${this.dataPath}`);
    return true;
  }

  // Moves a folder. A rename is the fast path; a copy is used when the two
  // folders are on different drives.
  _moveFolder(from, to) {
    if (!fs.existsSync(from)) return { ok: true };
    try {
      ensureDir(dirname(to));
      fs.renameSync(from, to);
      return { ok: true };
    } catch (err) {
      if (err.code !== 'EXDEV') {
        return { ok: false, error: `the folder ${from} could not be moved to ${to}: ${err.message}` };
      }
    }
    // Different drives: a rename is not possible, so the folder is copied
    // and the old one is removed afterwards.
    try {
      fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
    } catch (err) {
      return { ok: false, error: `the folder ${from} could not be copied to ${to}: ${err.message}` };
    }
    try {
      fs.rmSync(from, { recursive: true, force: true });
    } catch (err) {
      // The copy is there - the old folder stays behind as a copy of it.
      return { ok: false, error: `the folder ${from} was copied to ${to} but the old folder could not be removed: ${err.message}` };
    }
    return { ok: true };
  }

  // Moves the folders of a failed migration back to where they were.
  _undoFolderMoves(done) {
    for (const entry of [...done].reverse()) {
      const result = this._moveFolder(entry.to, entry.from);
      if (!result.ok) {
        this.log(`Could not move ${entry.to} back to ${entry.from}: ${result.error}`);
      }
    }
  }

  async initialize() {
    const channelsToAutoStart = [];
    Object.entries(this.cfg.channels).forEach(([id, info]) => {
      if (!this.instances.has(id)) {
        // A rollback that failed and whose local folder could not be put back
        // leaves the channel in the repair state: the sync stays paused until
        // the local folder is restored from the drive. The marker in the
        // storage folder is read as well - it is the state that survives a
        // configuration file that could not be written.
        const needsRepair = info.needsRepair === true || this._hasRepairMarker(id);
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
          // A rollback that failed and whose local folder could not be put
          // back leaves the channel in the repair state: the sync stays
          // paused until the local folder is restored from the drive.
          rollbackNeedsRepair: needsRepair,
          syncPaused: needsRepair,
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
      // A start that is still running is finished first: the stop has to
      // come after the start, otherwise the start opens the storage again
      // after the channel was stopped and the channel would report itself as
      // running although the service is closed.
      await this._awaitStartChain(id);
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
      try { await inst.discovery.destroy(); } catch (err) { this.log(`Warning: discovery destroy failed: ${err.message}`); }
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
      try { await inst.driveWatcher.return(); } catch (err) { this.log(`Warning: driveWatcher return failed: ${err.message}`); }
      inst.driveWatcher = null;
    }
    if (inst.local) {
      try { await inst.local.close(); } catch (err) { this.log(`Warning: local close failed: ${err.message}`); }
    }
    if (inst.drive) {
      try { await inst.drive.close(); } catch (err) { this.log(`Warning: drive close failed: ${err.message}`); }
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
    // A channel that is not rolled back any more releases the pause of the
    // sync. A channel in the repair state keeps it: a sync of a half rolled
    // back local folder would push that folder into the drive and delete the
    // content that is still there.
    inst.syncPaused = inst.rollbackNeedsRepair === true;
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
  //
  // A measurement that is already running is not started a second time: the
  // info dialog and the status poll ask for the size of the same folder
  // every few seconds, and two full scans of a large folder at the same
  // time double the load of the disk for nothing.
  async _measureFolderSize(channelId, folder) {
    if (!folder) return 0;
    const running = this.sizeRefreshInFlight.get(channelId);
    if (running) {
      try {
        const size = await running;
        this.sizeCache.set(channelId, { size, timestamp: Date.now() });
        return size;
      } catch (_) {
        return this._getCachedFolderSize(channelId, folder);
      }
    }
    try {
      return await this._startFolderSizeScan(channelId, folder);
    } catch (_) {
      return this._getCachedFolderSize(channelId, folder);
    }
  }

  // Starts a size scan and keeps the promise of it, so that a second request
  // for the same folder can wait for the running scan instead of starting
  // another one.
  _startFolderSizeScan(channelId, folder) {
    const promise = getFolderSize(folder)
      .then((size) => {
        this.sizeCache.set(channelId, { size, timestamp: Date.now() });
        return size;
      })
      .finally(() => {
        if (this.sizeRefreshInFlight.get(channelId) === promise) {
          this.sizeRefreshInFlight.delete(channelId);
        }
      });
    this.sizeRefreshInFlight.set(channelId, promise);
    return promise;
  }

  _refreshFolderSize(channelId, folder) {
    if (!folder || this.sizeRefreshInFlight.has(channelId)) return;
    this._startFolderSizeScan(channelId, folder).catch(() => { });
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
    // The channels that need a new lookup are collected first and are then
    // refreshed at the same time: a slow lookup of one channel must not
    // hold back the lookup of the others.
    const due = [];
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
      due.push([id, inst]);
    }

    if (due.length === 0) return;

    const results = await Promise.allSettled(due.map(async ([id, inst]) => {
      // Every refresh is bound to its own timeout: a lookup that hangs must
      // not block the other channels of this round.
      const outcome = await this._withTimeout(this._refreshDiscovery(id, inst), this.WATCHDOG_REFRESH_TIMEOUT);
      if (!outcome.ok) {
        this.log(`The DHT refresh of channel "${inst.name}" timed out.`);
      }
    }));
    for (const result of results) {
      if (result.status === 'rejected') {
        // A failing channel must not end the round for the others.
        this.log(`Watchdog error: ${result.reason && result.reason.message ? result.reason.message : result.reason}`);
      }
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
      // True when the local folder of the channel has to be restored from the
      // drive: a rollback failed and the folder could not be put back.
      needsRepair: inst.rollbackNeedsRepair === true,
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

  async createChannel(name, localDataFolder, description, options) {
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

    // A channel with the same name is never replaced silently. The old
    // channel is stopped, its storage is kept aside and the new channel gets
    // a new identity - the user would lose the old channel without ever
    // being asked for it. The replacement therefore needs the explicit
    // consent of the caller.
    //
    // The names are compared without the case: on Windows "Photos" and
    // "photos" are the same folder, and two channels that carry such a name
    // would share it.
    const replaceExisting = !!(options && options.replaceExisting === true);
    const sameNameIds = [];
    const wanted = channelName.toLowerCase();
    for (const [id, inst] of this.instances) {
      if (String(inst.name || '').toLowerCase() === wanted) sameNameIds.push(id);
    }
    for (const [configId, configInfo] of Object.entries(this.cfg.channels)) {
      if (String(configInfo.name || '').toLowerCase() === wanted && !sameNameIds.includes(configId)) {
        sameNameIds.push(configId);
      }
    }
    if (sameNameIds.length > 0 && !replaceExisting) {
      const error = `A channel with the name "${channelName}" already exists.`;
      this.log(`createChannel rejected: ${error}`);
      return { ok: false, error, conflict: { id: sameNameIds[0], name: channelName } };
    }

    // The folder of a replaced channel is not used again: the old files are
    // still in it and the new channel would sync them as its own content.
    const replacedFolders = [];
    for (const oldId of sameNameIds) {
      const oldInst = this.instances.get(oldId);
      const oldConfig = this.cfg.channels[oldId];
      const oldFolder = (oldInst && oldInst.localDataFolder) || (oldConfig && oldConfig.localDataFolder);
      if (oldFolder) replacedFolders.push(oldFolder);
    }

    // The local folder is resolved and checked *before* the old channel is
    // touched: a channel that cannot be created must not cost the user the
    // channel that is already there.
    if (!localDataFolder) {
      localDataFolder = this._pickDefaultLocalDataFolder(channelName, replacedFolders);
    } else {
      const resolved = this._resolveLocalDataFolder(localDataFolder);
      if (!resolved.ok) {
        this.log(`createChannel rejected: ${resolved.error}`);
        return { ok: false, error: resolved.error };
      }
      localDataFolder = resolved.path;
    }
    const overlapError = this._checkLocalDataFolder(localDataFolder, sameNameIds);
    if (overlapError) {
      this.log(`createChannel rejected: ${overlapError}`);
      return { ok: false, error: overlapError };
    }

    // The old channel is replaced: it is stopped, its storage is kept
    // (renamed aside) instead of being deleted - a same-name channel must
    // never destroy the previous channel's data irrecoverably. The kept path
    // is logged for recovery.
    const renamed = [];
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
          renamed.push({ from: oldStorage, to: kept });
          this.log(`Old storage of channel "${channelName}" kept at ${kept}`);
        } catch (err) {
          // The storage could not be moved aside. Nothing is deleted then:
          // the storage that was already moved goes back, the old channel
          // keeps its configuration and its data and the new channel is not
          // created.
          for (const back of [...renamed].reverse()) {
            try {
              fs.renameSync(back.to, back.from);
            } catch (rollbackError) {
              this.log(`Could not move ${back.to} back to ${back.from}: ${rollbackError.message}`);
            }
          }
          const error = `The old storage of the channel "${channelName}" could not be moved aside (${err.message}). The channel was not replaced and nothing was deleted.`;
          this.log(error);
          return { ok: false, error };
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

  // Removes the storage folder of a channel.
  //
  // A locked storage means another process is using it - the data may not be
  // deleted then. The failure is reported instead of being swallowed: a
  // channel whose storage could not be removed must keep its configuration,
  // or the folder would stay on the disk with no way to reach it.
  _removeStorageFolder(folder) {
    if (!folder) return { ok: true };
    if (!fs.existsSync(folder)) return { ok: true };
    try {
      fs.rmSync(folder, { recursive: true, force: true });
      return { ok: true };
    } catch (err) {
      if (isStorageLockError(err)) {
        return { ok: false, locked: true, error: `The storage ${folder} is in use by another process and was not deleted.` };
      }
      return { ok: false, error: `The storage ${folder} could not be deleted: ${err.message}` };
    }
  }

  async deleteChannel(id) {
    if (!this.instances.has(id)) {
      this.log(`Channel "${id}" does not exist.`);
      return { ok: false, error: `Channel "${id}" does not exist.` };
    }

    // A start that is still running is finished first: the storage of a
    // channel that is starting is locked, and the deletion would fail.
    await this._awaitStartChain(id);
    await this._stopChannelSafely(id);

    const inst = this.instances.get(id);
    const storageFolder = inst.storage;

    const removed = this._removeStorageFolder(storageFolder);
    if (!removed.ok) {
      // The channel stays: a channel whose storage was not deleted must
      // keep its configuration, or the folder would stay on the disk with
      // no way to reach it.
      this.log(`The channel "${inst.name}" was not deleted: ${removed.error}`);
      return { ok: false, error: removed.error };
    }

    this.instances.delete(id);
    delete this.cfg.channels[id];
    this._resetManifest(id);
    if (this.cfg.default_channel_id === id) {
      const remaining = Object.keys(this.cfg.channels);
      this.cfg.default_channel_id = remaining.length > 0 ? remaining[0] : null;
    }
    saveConfig(this.cfg);

    this.log(`Deleted channel: ${inst.name} (${id})`);
    return { ok: true };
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
    try { await chain; } catch (err) { this.log(`Warning: start chain failed: ${err.message}`); }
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

  // Throws when the storage of a channel is not an absolute path.
  //
  // The storage comes from the configuration file, which can be edited by
  // hand. Corestore opens (and creates) the folder it is given - with a
  // relative path it would do that in the working directory of the process
  // and the data of the channel would appear somewhere nobody expects it.
  _assertStoragePath(id, storage) {
    if (typeof storage !== 'string' || !storage.trim() || !isAbsolute(storage)) {
      throw new Error(`The storage of the channel "${id}" is not an absolute path.`);
    }
  }

  // Opens the drive/swarm resources of a writer channel and enables the
  // local folder -> drive mirroring.
  async _runWriter(id, token) {
    const inst = this.instances.get(id);

    // The storage has to be an absolute path. Corestore opens (and creates)
    // the folder it is given - with a relative path it would do that in the
    // working directory of the process, where nobody expects the data of a
    // channel to appear.
    this._assertStoragePath(id, inst.storage);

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
      }
    } catch (err) {
      this.log(`swarm.flush() error: ${err.message}`);
    } finally {
      // The peers that are looked for are released on every path. The counter
      // of the replicator has to be balanced: a drive that still counts
      // itself as "looking for peers" makes every read wait for a peer that
      // may never come, and updateAll() is never triggered.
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
      if (inst.rollbackNeedsRepair) {
        // The local folder of this channel was not restored after a failed
        // rollback. The first sync is skipped: it would push the half rolled
        // back folder into the drive and delete the content that is still
        // there. The folder has to be restored from the drive first.
        this.log('  the first sync is skipped: the local folder of this channel must be restored from the drive (restore)');
        return;
      }
      // Initial sync for existing files/directories (not awaited: it must not
      // block the start of the channel).
      this._syncWriter(id);
    }
  }

  // Opens the drive/swarm resources of a reader channel, mirrors the drive
  // into the local folder and watches the drive for remote changes.
  async _runReader(id, localDataFolder, token) {
    const inst = this.instances.get(id);

    // The storage has to be an absolute path - see _runWriter().
    this._assertStoragePath(id, inst.storage);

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
    // The entry is removed when the join is done - like the entry of a
    // start. A chain that stays in the map holds the promise of a join that
    // is long finished, and the map grows with every join.
    const tracked = chain.then(() => { }, () => { });
    this.startChains.set(id, tracked);
    tracked.then(() => {
      if (this.startChains.get(id) === tracked) this.startChains.delete(id);
    });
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
      const resolved = this._resolveLocalDataFolder(localDataFolder);
      if (!resolved.ok) {
        this.log(resolved.error);
        return false;
      }
      localDataFolder = resolved.path;
    }
    // The folder may not be the data directory, the storage of a channel or
    // the local folder of another channel: two channels that share a folder
    // would delete each other's files. The local folder of this channel is
    // allowed - a reader that is joined a second time keeps its folder.
    const overlapError = this._checkLocalDataFolder(localDataFolder, [id], 'local');
    if (overlapError) {
      this.log(overlapError);
      return false;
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
        // A rollback of the channel pauses the sync: the mirror would push
        // the rolled back files into the drive again and undo the rollback.
        if (inst.syncPaused) {
          this.log('  writer sync skipped: the channel is being rolled back');
          return;
        }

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
  //
  // A writer whose rollback failed is the one exception: its local folder is
  // in a broken state and the channel waits for it to be put back. The restore
  // puts the local folder back to the state of the drive and releases the
  // channel.
  async restoreFromDrive(id) {
    const inst = this.instances.get(id);
    if (!inst) throw new Error('Channel not found');
    const isRepair = inst.role === CHANNEL_ROLE.WRITER && inst.rollbackNeedsRepair === true;
    if (inst.role !== CHANNEL_ROLE.READER && !isRepair) {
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
      if (isRepair) {
        // The local folder is put back to the state of the drive. The channel
        // works again afterwards.
        const restored = await this._restoreLocalFolder(inst, inst.drive.version);
        if (!restored) {
          throw new Error('The local folder could not be restored from the drive.');
        }
        if (this._setRepairState(id, false) === false) {
          throw new Error('The local folder was restored, but the state of the channel could not be saved - the sync of the channel stays paused. Please run the restore again.');
        }
        this.log('  the local folder was restored from the drive - the channel works again');
        return { restored: 0, missing: 0, files: [], repaired: true };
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
    // the same folder at the same time. The repair of a writer is serialized
    // with the writer chain - the sync of the writer must not run while the
    // local folder is put back.
    const chainKey = isRepair ? 'writerChain' : 'readerChain';
    inst[chainKey] = (inst[chainKey] || Promise.resolve()).then(run, run);
    try {
      return await inst[chainKey];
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
        if (stat.isSymbolicLink()) {
          fs.unlinkSync(target);
        } else if (stat.isDirectory()) {
          // A directory is never removed recursively: the files that the
          // user has put into it himself would be deleted with it. An empty
          // directory that the drive does not know any more is removed, a
          // directory that still holds files is kept.
          if (fs.readdirSync(target).length === 0) {
            fs.rmdirSync(target);
            this.log(`  reader sync: removed deleted folder ${rel}`);
          } else {
            this.log(`  reader sync: kept the folder ${rel} - it still holds files`);
          }
          continue;
        } else {
          fs.rmSync(target, { recursive: false, force: true });
        }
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
  //
  // Only the files are listed. A directory of the drive is not a file that
  // can be deleted - a recursive delete of the directory would also delete
  // the files that the user has put into it himself.
  async _listDrivePaths(drive) {
    const paths = new Set();
    try {
      for await (const entry of drive.list('/')) {
        if (!entry || !entry.key) continue;
        // An entry without a blob is a directory - only the files are part
        // of the manifest.
        const blob = entry.value ? entry.value.blob : null;
        if (!blob) continue;
        const rel = String(entry.key).replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');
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
      // The local folder is emptied first. When that fails the channel stays
      // - a channel that is gone while its folder is still full would be a
      // lie about what happened on the disk.
      const cleared = clearDirectoryContents(inst.localDataFolder, this.dataPath);
      if (!cleared.ok) {
        this.log(`The channel "${inst.name}" was not left: ${cleared.error}`);
        return { ok: false, error: cleared.error };
      }
      this.log(`Cleared local data: ${inst.localDataFolder}`);

      const removed = this._removeStorageFolder(inst.storage);
      if (!removed.ok) {
        // The storage is still there - the channel keeps its configuration,
        // or the folder would stay on the disk with no way to reach it.
        this.log(`The channel "${inst.name}" was not left: ${removed.error}`);
        return { ok: false, error: removed.error };
      }
      this.log(`Cleared storage: ${inst.storage}`);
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

  // Clears the storage and/or the local folder of a channel.
  //
  // The channel is stopped first: the storage of a running channel is
  // locked by Corestore, and deleting it would fail - or worse, it would
  // delete the files while they are in use.
  async clearChannelData(id, clearType) {
    const inst = this.instances.get(id);
    if (!inst) return { ok: false, error: 'Channel not found' };

    await this._awaitStartChain(id);
    await this._stopChannelSafely(id);

    if (clearType === 'all' || clearType === 'storage') {
      const removed = this._removeStorageFolder(inst.storage);
      if (!removed.ok) {
        this.log(`Failed to clear storage ${inst.storage}: ${removed.error}`);
        return { ok: false, error: removed.error };
      }
      ensureDir(inst.storage);
      // The manifest describes the content of the drive - it is invalid now.
      this._resetManifest(id);
      this.log(`Cleared storage: ${inst.storage}`);
    }

    if (clearType === 'all' || clearType === 'local') {
      const cleared = clearDirectoryContents(inst.localDataFolder, this.dataPath);
      if (!cleared.ok) {
        this.log(`Failed to clear local data ${inst.localDataFolder}: ${cleared.error}`);
        return { ok: false, error: cleared.error };
      }
      this.log(`Cleared local data: ${inst.localDataFolder}`);
    }

    return { ok: true };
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

  // Turns the folder of a channel into an absolute path.
  //
  // A relative path is resolved inside the data directory - it may not leave
  // it. An absolute path is used as it is: the user has chosen that place
  // on purpose.
  _resolveLocalDataFolder(folder) {
    const raw = String(folder || '');
    if (!isAbsolute(raw)) {
      const resolved = resolve(join(this.dataPath, raw));
      if (!isPathInside(this.dataPath, resolved)) {
        return { ok: false, error: `The local data folder must be inside ${this.dataPath}` };
      }
      return { ok: true, path: resolved };
    }
    return { ok: true, path: resolve(raw) };
  }

  // The folders that a local folder of a channel may not touch.
  //
  // Two channels that share a folder would delete each other's files, and a
  // local folder that reaches into a storage would empty the storage of the
  // channel. The data directory itself is not on the list: a local folder
  // below it is the normal case - it is checked separately.
  //
  // `excludeIds` are the channels that are left out, `excludeKind` limits
  // that to one kind ('storage' or 'local'). A reader that is joined a
  // second time may use its own local folder again - but never its own
  // storage.
  _reservedFolderPaths(excludeIds, excludeKind) {
    const ids = Array.isArray(excludeIds)
      ? excludeIds
      : (excludeIds ? [excludeIds] : []);
    const reserved = [];
    const remember = (id, folder, label, kind) => {
      if (!folder || typeof folder !== 'string') return;
      if (ids.includes(id) && (!excludeKind || excludeKind === kind)) return;
      reserved.push({ path: resolve(folder), label });
    };
    for (const [id, info] of Object.entries(this.cfg.channels || {})) {
      remember(id, info.storage, `the storage of the channel ${id}`, 'storage');
      remember(id, info.localDataFolder, `the local folder of the channel ${id}`, 'local');
    }
    for (const [id, inst] of this.instances) {
      remember(id, inst.storage, `the storage of the channel ${id}`, 'storage');
      remember(id, inst.localDataFolder, `the local folder of the channel ${id}`, 'local');
    }
    return reserved;
  }

  // Checks a local folder against the reserved folders.
  //
  // Returns null when the folder may be used, an error message otherwise.
  // The comparison goes both ways: a folder that contains a reserved folder
  // is just as dangerous as a folder that is inside one.
  _checkLocalDataFolder(folder, excludeIds, excludeKind) {
    const target = resolve(folder);
    const data = resolve(this.dataPath);
    // The data directory holds the storages of all the channels - it may
    // not be the local folder of a channel, and it may not be inside one
    // either. A local folder *below* it is the normal case.
    if (target === data) {
      return `The local data folder must not be the data directory ${data}.`;
    }
    if (isPathInside(target, data)) {
      return `The local data folder ${target} must not contain the data directory ${data}.`;
    }
    for (const entry of this._reservedFolderPaths(excludeIds, excludeKind)) {
      const other = resolve(entry.path);
      if (target === other) {
        return `The local data folder must not be ${entry.label} (${other}).`;
      }
      if (isPathInside(target, other)) {
        return `The local data folder ${target} must not contain ${entry.label} (${other}).`;
      }
      if (isPathInside(other, target)) {
        return `The local data folder ${target} must not be inside ${entry.label} (${other}).`;
      }
    }
    return null;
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
  _pickDefaultLocalDataFolder(channelName, extraUsed) {
    const used = new Set();
    const remember = (folder) => {
      if (!folder || typeof folder !== 'string') return;
      used.add(resolve(folder).toLowerCase());
    };
    for (const inst of this.instances.values()) remember(inst.localDataFolder);
    for (const info of Object.values(this.cfg.channels || {})) remember(info.localDataFolder);
    // The folders of the channels that are replaced by this one are used as
    // well - their content is still in them.
    for (const folder of extraUsed || []) remember(folder);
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
      // True when the local folder has to be restored from the drive: a
      // rollback failed and the folder could not be put back.
      needsRepair: inst.rollbackNeedsRepair === true,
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

  // The version history, the rollback and the repair state live in
  // ./history.js. The methods below are the way in - the desktop
  // application, the TUI and the probes use them.
  async getChannelVersions(id, options = {}) { return getChannelVersions(this, id, options); }
  async previewChannelTruncate(id, version) { return previewChannelTruncate(this, id, version); }
  async truncateChannel(id, version) { return truncateChannel(this, id, version); }
  async _versionFileMap(drive, version) { return versionFileMap(drive, version); }
  async _safeBlobsLength(drive, target) { return safeBlobsLength(this, drive, target); }
  async _restoreLocalFolder(inst, version) { return restoreLocalFolder(this, inst, version); }
  _repairMarkerPath(id) { return repairMarkerPath(this, id); }
  _hasRepairMarker(id) { return hasRepairMarker(this, id); }
  _writeRepairMarker(id, needsRepair) { return writeRepairMarker(this, id, needsRepair); }
  _setRepairState(id, needsRepair) { return setRepairState(this, id, needsRepair); }
  _localFileNames(inst) { return localFileNames(inst); }
  _normalizeVersionLimit(limit) { return normalizeVersionLimit(limit); }
  _normalizeVersion(version) { return normalizeVersion(version); }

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
    let scanTruncated = false;
    if (inst.localDataFolder) {
      // The walk is asynchronous and bounded: a synchronous traversal of a
      // huge folder blocks the event loop of the Electron main process (and
      // of the TUI) - and the info dialog polls every few seconds.
      const scan = await walkLocalFolder(inst.localDataFolder, (entry) => {
        files.push({
          name: entry.name,
          size: entry.size,
          isDir: entry.isDir,
          shared: this._isSharedEntry(entry.path, entry.isDir, sharedNames, sharedDirs),
        });
      });
      scanTruncated = scan.truncated;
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
      scanTruncated,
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
    // While the channel is rolled back the local folder is rewritten by the
    // rollback itself. A deletion in the middle of it would be undone by the
    // rollback and would look as if it had worked.
    if (inst.rollbackNeedsRepair === true) {
      return { ok: false, error: 'The channel is in the repair state - restore the local folder from the drive before you delete a file.' };
    }
    if (inst.syncPaused) {
      return { ok: false, error: 'The channel is being rolled back - wait until the rollback is finished.' };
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
    // While the channel is rolled back the local folder is rewritten by the
    // rollback itself. A file that is written in the middle of it would be
    // removed by the rollback and the sync would skip it anyway - so the
    // write is refused instead of being lost.
    if (inst.rollbackNeedsRepair === true) {
      this.log(`The channel "${id}" is in the repair state - the file was not written. Restore the local folder from the drive first.`);
      return false;
    }
    if (inst.syncPaused) {
      this.log(`The channel "${id}" is being rolled back - the file was not written.`);
      return false;
    }
    if (!inst.localDataFolder) {
      this.log(`No localDataFolder configured.`);
      return false;
    }
    // The name is checked like every other path of the application: it has
    // to stay inside the local folder, it must not be a reserved device name
    // of Windows and it must not point through a link.
    const safe = resolveSafeFilePath(inst.localDataFolder, fileName);
    if (!safe.ok) {
      this.log(`Invalid file name "${fileName}": ${safe.error}`);
      return false;
    }
    const safeName = safe.segments.join('/');
    try {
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
      // The folders of the name are created when they do not exist yet. They
      // were checked above - they cannot be links.
      fs.mkdirSync(dirname(safe.path), { recursive: true });
      fs.writeFileSync(safe.path, payload);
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
