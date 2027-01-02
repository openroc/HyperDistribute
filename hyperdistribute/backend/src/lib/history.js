// backend/src/lib/history.js
//
// The version history of a channel, the rollback to an older version and
// the repair state that a failed rollback leaves behind.
//
// The functions take the service as their first argument: they need the
// running channel, the configuration and the log of it. ChannelService
// keeps the methods - the desktop application and the TUI use them - and
// hands the work over here.
//
// The rules of the rollback are the same as they were in channel.js:
//
//   1. The local folder is the source of the writer's mirror. If it still
//      holds the files of the newer versions, the next mirror pushes them
//      back into the drive and undoes the truncation. The local folder is
//      therefore rolled back first.
//   2. The mirror must not run while the local folder is rolled back - it
//      would write the rolled back files into the drive. The sync is paused
//      for the time of the operation.
//   3. The disk is only released when the corestore is closed and opened
//      again. The channel is stopped and started after the truncation.
// --------------------------------------------------------------------------

const fs = require('fs');
const { join, dirname } = require('path');
const MirrorDrive = require('mirror-drive');

const { CHANNEL_ROLE, CHANNEL_STATUS } = require('../../../shared/index.js');
const { saveConfig, ensureDir } = require('./config');

// How many versions of the history are read by default, and the upper bound
// the UI may ask for.
//
// Every version needs its own checkout of the drive - reading 100 of them
// takes about a second.
const DEFAULT_VERSION_HISTORY_LIMIT = 100;
const MAX_VERSION_HISTORY_LIMIT = 500;
// The file list of one version of the drive.
//
// The result maps every file to its size and to a signature of its blob.
// The blob core is append-only, so two versions that point to the same
// position hold the same content. That is how a changed file is told apart
// from an unchanged one without reading the content.
//
// A truncation would break this: it removes the tail of the blob core and
// the new files take the position of the removed ones. The truncation
// therefore keeps the blocks that the surviving versions still reference
// (see _safeBlobsLength), so a position in the history always belongs to
// the same content.
async function versionFileMap(drive, version) {
  const map = new Map();
  const checkout = drive.checkout(version);
  try {
    await checkout.ready();
    for await (const entry of checkout.entries(undefined, { wait: false })) {
      if (!entry || !entry.key || !entry.value) continue;
      const blob = entry.value.blob;
      // An entry without a blob is a folder - only files are of interest.
      if (!blob) continue;
      const name = String(entry.key).replace(/^\/+/, '').replace(/\/+$/, '');
      if (!name) continue;
      map.set(name, {
        size: typeof blob.byteLength === 'number' ? blob.byteLength : 0,
        signature: `${blob.blockOffset}:${blob.blockLength}:${blob.byteLength}`,
      });
    }
  } finally {
    try { await checkout.close(); } catch (err) { svc.log(`Warning: checkout close failed: ${err.message}`); }
  }
  return map;
}

// The length of the blob core that a truncation may cut.
//
// The blobs of the target version are not enough. An older version of the
// history can still reference a file that was deleted in between: the
// truncation of the target would cut the blocks of that file, so the file
// could not be read any more and a new file would take its position - the
// history would show a changed file as unchanged.
//
// Every block that was written before the target was referenced by one of
// the versions that survive the rollback, so the oldest blocks that are
// still needed are found by looking at the versions of the history.
async function safeBlobsLength(svc, drive, target) {
  const blobs = await drive.getBlobs();
  const coreLength = blobs.core.length;
  let safe = await drive.getBlobsLength(target);
  if (safe >= coreLength) return coreLength;
  // The older versions are looked at, newest first. The search ends when
  // the whole blob core is covered.
  const MAX_SCANNED_VERSIONS = 200;
  let scanned = 0;
  for (let v = target - 1; v >= 1; v -= 1) {
    const length = await drive.getBlobsLength(v);
    if (length > safe) safe = length;
    scanned += 1;
    if (safe >= coreLength) break;
    if (scanned >= MAX_SCANNED_VERSIONS) {
      // The history is too long to look through. The whole blob core is
      // kept: that costs disk space, but nothing is broken.
      svc.log('the history is too long for a safe truncation of the blobs - the whole blob core is kept');
      return coreLength;
    }
  }
  return safe;
}

// Puts the local folder back to the state of a version of the drive.
//
// It is used when a rollback fails in the middle: the local folder can be
// half rolled back then, and a sync of a half rolled back folder would push
// it into the drive and prune the content that is still there.
async function restoreLocalFolder(svc, inst, version) {
  if (!inst || !inst.drive || !inst.local) return false;
  let checkout = null;
  try {
    checkout = inst.drive.checkout(version);
    await checkout.ready();
    const mirror = new MirrorDrive(checkout, inst.local, { prune: true });
    for await (const op of mirror) {
      svc.log(`  restore of the local folder: ${JSON.stringify(op)}`);
    }
    await mirror.done();
    return true;
  } catch (err) {
    svc.log(`Could not restore the local folder: ${err.message}`);
    return false;
  } finally {
    if (checkout) {
      try { await checkout.close(); } catch (err) { svc.log(`Warning: checkout close failed: ${err.message}`); }
    }
  }
}

// The marker that keeps the repair state of a channel alive when the
// configuration file cannot be written.
//
// It sits in the storage folder of the channel - the local copy of the
// channel on this device. It never becomes part of the shared content:
// the local folder of the channel is mirrored into the drive, the storage
// folder is not.
function repairMarkerPath(svc, id) {
  const inst = svc.instances.get(id);
  const storage = (inst && inst.storage)
    || (svc.cfg.channels[id] && svc.cfg.channels[id].storage);
  if (!storage) return null;
  return join(storage, 'needs-repair');
}

function hasRepairMarker(svc, id) {
  const path = svc._repairMarkerPath(id);
  if (!path) return false;
  try {
    return fs.existsSync(path);
  } catch (_) {
    return false;
  }
}

function writeRepairMarker(svc, id, needsRepair) {
  const path = svc._repairMarkerPath(id);
  if (!path) return false;
  try {
    if (needsRepair) {
      ensureDir(dirname(path));
      fs.writeFileSync(path, `${new Date().toISOString()}\n`, 'utf8');
    } else if (fs.existsSync(path)) {
      fs.rmSync(path, { force: true });
    }
    return true;
  } catch (err) {
    svc.log(`The repair marker of channel "${id}" could not be written: ${err.message}`);
    return false;
  }
}

// Keeps the repair state of a channel in sync.
//
// Three things have to agree: the flag in the memory, the flag in the
// configuration file (the state of the next start) and the pause of the
// sync. A channel that is flagged as broken but not paused would push its
// half rolled back local folder into the drive and delete the content that
// is still there.
//
// The marker in the storage folder is written before the configuration
// file and removed after it, so it is never behind the file. When the
// configuration file cannot be written, the marker is the state that the
// next start sees - and the running channel keeps the safe state (the
// sync stays paused) until the state could be written.
//
// Returns false when the state could not be written to the configuration
// file: the caller has to tell the user that.
function setRepairState(svc, id, needsRepair) {
  const inst = svc.instances.get(id);
  const apply = (value) => {
    if (!inst) return;
    inst.rollbackNeedsRepair = value;
    inst.syncPaused = value;
  };
  if (needsRepair) svc._writeRepairMarker(id, true);
  if (svc.cfg.channels[id]) {
    const previous = svc.cfg.channels[id].needsRepair === true;
    if (previous !== needsRepair) {
      svc.cfg.channels[id].needsRepair = needsRepair;
      if (saveConfig(svc.cfg) === false) {
        // The file kept the old state - the memory has to agree with it.
        svc.cfg.channels[id].needsRepair = previous;
        svc.log(`The repair state of channel "${id}" could not be written to the configuration.`);
        if (needsRepair) {
          // The running channel keeps the safe state: the sync stays
          // paused. The marker makes sure that the next start is in the
          // repair state as well.
          apply(true);
        } else {
          // The file still says that the channel is broken: it stays in
          // the repair state until the restore was done again.
          apply(previous);
        }
        return false;
      }
    }
  }
  if (!needsRepair) svc._writeRepairMarker(id, false);
  apply(needsRepair);
  return true;
}

// The files of the local folder, relative to its root.
function localFileNames(inst) {
  const names = [];
  if (!inst || !inst.localDataFolder) return names;
  const collect = (dirPath, basePath = '') => {
    let entries;
    try { entries = fs.readdirSync(dirPath); } catch (_) { return; }
    for (const name of entries) {
      const fullPath = join(dirPath, name);
      try {
        // lstat instead of stat: a link is never followed.
        const stat = fs.lstatSync(fullPath);
        if (stat.isSymbolicLink()) continue;
        const relative = basePath ? basePath + '/' + name : name;
        if (stat.isDirectory()) collect(fullPath, relative);
        else if (stat.isFile()) names.push(relative);
      } catch (_) { }
    }
  };
  collect(inst.localDataFolder);
  return names;
}

function normalizeVersionLimit(limit) {
  if (limit === undefined || limit === null) return DEFAULT_VERSION_HISTORY_LIMIT;
  const parsed = Number(limit);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_VERSION_HISTORY_LIMIT;
  return Math.min(MAX_VERSION_HISTORY_LIMIT, Math.floor(parsed));
}

// A version number from the UI. null when it is not a usable number.
//
// Only whole numbers are versions. A version like 3.7 would be rounded
// down and the rollback would go to another version than the one that was
// asked for.
function normalizeVersion(version) {
  const parsed = Number(version);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return null;
  if (parsed < 1) return null;
  return parsed;
}

// The version history of a channel: one entry per version with the files
// that were added, removed or changed in it.
async function getChannelVersions(svc, id, options = {}) {
  const inst = svc.instances.get(id);
  if (!inst) return { ok: false, error: 'The channel does not exist.' };
  if (inst.role !== CHANNEL_ROLE.WRITER) {
    return { ok: false, error: 'Only the writer of a channel has a version history.' };
  }
  const drive = inst.drive;
  if (!drive) return { ok: false, error: 'The channel is not running.' };

  const limit = svc._normalizeVersionLimit(options && options.limit);
  const currentVersion = drive.version;
  // The version before the first shown one is read as well - it is needed
  // to tell the user what the first version of the list changed.
  const first = Math.max(1, currentVersion - limit + 1);
  const firstWithPrev = Math.max(1, first - 1);

  const maps = new Map();
  try {
    for (let v = firstWithPrev; v <= currentVersion; v += 1) {
      maps.set(v, await svc._versionFileMap(drive, v));
    }
  } catch (err) {
    svc.log(`getChannelVersions error: ${err.message}`);
    return { ok: false, error: `The version history could not be read: ${err.message}` };
  }

  const versions = [];
  for (let v = first; v <= currentVersion; v += 1) {
    const map = maps.get(v);
    const previous = maps.get(v - 1) || new Map();
    const added = [];
    const removed = [];
    const changed = [];
    for (const [name, info] of map) {
      const before = previous.get(name);
      if (!before) {
        added.push(name);
        continue;
      }
      if (before.signature !== info.signature) changed.push(name);
    }
    for (const name of previous.keys()) {
      if (!map.has(name)) removed.push(name);
    }
    versions.push({
      version: v,
      fileCount: map.size,
      added,
      removed,
      changed,
      isCurrent: v === currentVersion,
    });
  }

  return {
    ok: true,
    currentVersion,
    versions,
    // true when older versions exist that are not in the list.
    olderVersions: first > 1,
    limit,
  };
}

// What happens when the channel is rolled back to a version.
async function previewChannelTruncate(svc, id, version) {
  const inst = svc.instances.get(id);
  if (!inst) return { ok: false, error: 'The channel does not exist.' };
  if (inst.role !== CHANNEL_ROLE.WRITER) {
    return { ok: false, error: 'Only the writer of a channel can roll it back.' };
  }
  const drive = inst.drive;
  if (!drive) return { ok: false, error: 'The channel is not running.' };

  const target = svc._normalizeVersion(version);
  if (target === null) return { ok: false, error: 'The version must be a whole number that is at least 1.' };

  const currentVersion = drive.version;
  if (target >= currentVersion) {
    return {
      ok: false,
      error: `The version must be older than the current version (${currentVersion}).`,
    };
  }

  let targetMap;
  let currentMap;
  try {
    targetMap = await svc._versionFileMap(drive, target);
    currentMap = await svc._versionFileMap(drive, currentVersion);
  } catch (err) {
    svc.log(`previewChannelTruncate error: ${err.message}`);
    return { ok: false, error: `The version could not be read: ${err.message}` };
  }

  // Files that are in the drive now and gone after the rollback.
  const removed = [];
  // Files that come back - they were deleted after the target version.
  const restored = [];
  // Files whose content is the older one again.
  const reverted = [];
  for (const [name, info] of currentMap) {
    const before = targetMap.get(name);
    if (!before) {
      removed.push(name);
      continue;
    }
    if (before.signature !== info.signature) reverted.push(name);
  }
  for (const name of targetMap.keys()) {
    if (!currentMap.has(name)) restored.push(name);
  }

  // Files that are only in the local folder: the rollback of the local
  // folder removes them as well.
  const localOnly = svc._localFileNames(inst).filter((name) => !currentMap.has(name));

  const { peers } = svc._peerCounts(inst);

  return {
    ok: true,
    version: target,
    currentVersion,
    fileCount: targetMap.size,
    files: Array.from(targetMap.keys()).sort(),
    removed: removed.sort(),
    restored: restored.sort(),
    reverted: reverted.sort(),
    localOnly: localOnly.sort(),
    // The peers that are online right now - they follow the rollback.
    peers,
  };
}

// Rolls the channel back to an older version.
//
// The order of the steps is not free:
//
//   1. The sync is paused. The rollback of the local folder changes files -
//      the watcher would start a mirror and push the rolled back files into
//      the drive again.
//   2. The local folder is rolled back to the target version.
//   3. The drive is truncated - it forks to a new branch.
//   4. The channel is stopped and started again - the disk is only
//      released when the corestore is closed and opened again.
async function truncateChannel(svc, id, version) {
  const inst = svc.instances.get(id);
  if (!inst) return { ok: false, error: 'The channel does not exist.' };
  if (inst.role !== CHANNEL_ROLE.WRITER) {
    return { ok: false, error: 'Only the writer of a channel can roll it back.' };
  }
  // A channel in the repair state has a local folder that is not the state
  // of the drive any more. A rollback would work with a folder that does
  // not match the drive - the folder has to be restored first.
  if (inst.rollbackNeedsRepair === true) {
    return {
      ok: false,
      error: 'The channel is in the repair state - restore the local folder from the drive before you roll it back.',
    };
  }
  const drive = inst.drive;
  if (!drive) return { ok: false, error: 'The channel is not running.' };

  const target = svc._normalizeVersion(version);
  if (target === null) return { ok: false, error: 'The version must be a whole number that is at least 1.' };

  const currentVersion = drive.version;
  if (target >= currentVersion) {
    return {
      ok: false,
      error: `The version must be older than the current version (${currentVersion}).`,
    };
  }

  const preview = await svc.previewChannelTruncate(id, target);
  if (!preview || preview.ok !== true) {
    return preview || { ok: false, error: 'The version could not be read.' };
  }

  svc.log(`Rolling channel "${inst.name}" back to version ${target} (was ${currentVersion})...`);

  // A problem that does not stop the rollback, but that the user has to
  // know about (e.g. the disk of the deleted versions was not released).
  let warning = null;

  // 1. The sync is paused for the whole operation - until the channel runs
  //    again. A sync in between would push the rolled back files into the
  //    drive and undo the rollback.
  inst.syncPaused = true;
  // A sync that is already running has to end first: it reads the local
  // folder and writes it into the drive. It would push the old content
  // into the drive again and undo the rollback. The syncs of a channel are
  // serialized (inst.writerChain), so waiting for the chain is enough.
  try {
    if (inst.writerChain) await inst.writerChain;
  } catch (err) {
    svc.log(`truncateChannel: the running sync ended with an error: ${err.message}`);
  }
  try {
    // 2. The local folder is rolled back to the target version.
    const checkout = drive.checkout(target);
    try {
      await checkout.ready();
      const mirror = new MirrorDrive(checkout, inst.local, { prune: true });
      for await (const op of mirror) {
        svc.log(`  rollback: ${JSON.stringify(op)}`);
      }
      await mirror.done();
    } finally {
      try { await checkout.close(); } catch (err) { svc.log(`Warning: checkout close failed: ${err.message}`); }
    }

    // 3. The drive is truncated. The blobs of the target version are not
    //    enough - see _safeBlobsLength.
    const blobsLength = await svc._safeBlobsLength(drive, target);
    await drive.truncate(target, { blobs: blobsLength });
    svc.log(`  drive truncated to version ${drive.version} (fork ${drive.core.fork}, blobs kept: ${blobsLength})`);
    svc.driveScanCache.delete(id);
    svc.sizeCache.delete(id);
  } catch (err) {
    svc.log(`truncateChannel error: ${err.message}`);
    // The version of the drive is the only reliable proof that the content
    // was rolled back. A version that is *different* from the one from
    // before the rollback proves nothing: a peer can replicate something
    // into the drive while the rollback runs, and the version then is
    // higher than it was. The version of the drive can only get lower when
    // the drive is truncated - so it is exactly the target version when the
    // truncation happened.
    if (drive.version === target) {
      // The content of the drive is at the target version: the rollback of
      // the content is done and only the cleanup after it failed - the disk
      // of the deleted versions is not released then.
      svc.log(`  the drive is at the target version - the rollback of the content is done`);
      warning = `The channel was rolled back, but the cleanup of the drive failed: ${err.message}. The disk space of the deleted versions is not released yet.`;
    } else {
      // The drive was not truncated. The local folder was rolled back
      // before the truncation, so it has to be put back: a sync of a half
      // rolled back folder would push it into the drive and prune the
      // content that is still there. The version of the drive is used, not
      // the version from before the rollback: a peer may have replicated
      // something into the drive in the meantime.
      const restored = await svc._restoreLocalFolder(inst, drive.version);
      if (restored) {
        // The folder is back to the state of the drive: the channel is not
        // in the repair state.
        svc._setRepairState(id, false);
        return {
          ok: false,
          error: `The channel could not be rolled back: ${err.message}. The local folder was put back to the state of the drive - changes that were not in the drive are gone.`,
        };
      }
      // The folder could not be restored. The channel is stopped and it stays
      // in the repair state: a sync would push the half rolled back folder
      // into the drive and delete the content that is still there. The local
      // folder has to be restored from the drive before the channel can write
      // again (restore in the TUI, "Restore from drive" in the app).
      const repairSaved = svc._setRepairState(id, true);
      let stopped = true;
      try {
        await svc.stopChannel(id);
      } catch (stopErr) {
        stopped = false;
        svc.log(`truncateChannel stop error: ${stopErr.message}`);
      }
      return {
        ok: false,
        error: `The channel could not be rolled back: ${err.message}. The local folder could not be restored, so the sync of the channel is paused` +
          (stopped ? ' and the channel was stopped' : '') +
          ' - restore the local folder from the drive before you start the channel again.' +
          (repairSaved
            ? ''
            : ' The state of the channel could not be saved - do not start the channel again before the local folder is restored.'),
      };
    }
  }

  // 4. The channel is stopped and started again: the disk is only released
  //    when the corestore is closed and opened again.
  let restarted = false;
  try {
    await svc.stopChannel(id);
    await svc.startChannel(id);
    restarted = svc.instances.get(id)?.status === CHANNEL_STATUS.RUNNING;
  } catch (err) {
    svc.log(`truncateChannel restart error: ${err.message}`);
  }
  const after = svc.instances.get(id);
  // The sync may run again now that the channel runs again. The rollback
  // worked: the channel is not in the repair state any more.
  svc._setRepairState(id, false);

  return {
    ok: true,
    version: target,
    previousVersion: currentVersion,
    currentVersion: after && after.drive ? after.drive.version : target,
    removed: preview.removed,
    restored: preview.restored,
    reverted: preview.reverted,
    localOnly: preview.localOnly,
    // false when the channel could not be started again - the rollback
    // itself worked, but the channel has to be started by the user.
    restarted,
    // A problem that does not stop the rollback - e.g. the disk of the
    // deleted versions was not released.
    ...(warning ? { warning } : {}),
  };
}
module.exports = {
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
};
