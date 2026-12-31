// backend/src/lib/paths.js
//
// The path safety of the channel folders.
//
// The sync writes into a folder on the disk. A peer may send a key
// that walks out of the folder with ".." or plant a link that points
// somewhere else entirely. The helpers here decide whether a path is
// allowed and refuse everything that leaves the root.
//
// They know nothing about channels - they only know about paths, so
// they can be checked without a drive and without a network.

const fs = require('fs');
const path = require('path');

// Whether a path is below a root folder.
function isPathInside(basePath, targetPath) {
  // Resolve both paths and check if target is inside base
  const resolvedBase = path.resolve(basePath);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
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
  const rootPath = path.resolve(root);
  const segments = splitKeySegments(key);
  if (!segments || segments.length === 0) return null;
  const target = path.join(rootPath, ...segments);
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
    return path.resolve(target);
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
  const rootPath = path.resolve(root);
  const logWarn = (message) => {
    if (typeof log === 'function') log(message);
  };

  // Makes sure that a directory inside the root is a real directory inside
  // the root - a link to somewhere else is not allowed.
  const assertDirInside = (dir) => {
    const rootReal = realPathOrSelf(rootPath);
    const dirReal = realPathOrSelf(dir);
    if (dirReal !== rootReal && !dirReal.startsWith(rootReal + path.sep)) {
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
      const parent = path.dirname(current);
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
    const dir = path.dirname(filename);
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
module.exports = {
  isPathInside,
  splitKeySegments,
  resolveKeyInside,
  resolveLinkInside,
  realPathOrSelf,
  guardLocalDrive,
};
