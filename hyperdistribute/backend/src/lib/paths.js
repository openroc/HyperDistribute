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

// The names of the devices that Windows reserves. A file with such a name
// cannot be created there - and a channel that is synced between Windows and
// macOS would break on one of them.
const { RESERVED_CHANNEL_NAMES: RESERVED_DEVICE_NAMES } = require('./validate');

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

// Checks a file name that is written into a local folder.
//
// The name may contain folders ("docs/report.md"), but it has to stay inside
// the folder: no "..", no absolute path, no control characters and no
// reserved device name of Windows. The characters that Windows does not allow
// in a file name are refused as well - a channel is synced between machines
// and a name that works on macOS only would break on Windows.
//
// Returns { ok: true, segments } or { ok: false, error }.
function sanitizeRelativeFilePath(input) {
  if (typeof input !== 'string' || !input) {
    return { ok: false, error: 'The file name is missing.' };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'The file name must not contain a NUL character.' };
  }

  const segments = input.replace(/\\/g, '/').split('/');
  const cleaned = [];
  for (const segment of segments) {
    if (!segment || segment === '.') {
      return { ok: false, error: `The file name "${input}" is not a valid path.` };
    }
    if (segment === '..') {
      return { ok: false, error: `The file name "${input}" must not leave the folder.` };
    }
    if (/[\x00-\x1f]/.test(segment)) {
      return { ok: false, error: 'The file name must not contain control characters.' };
    }
    if (/[<>:"|?*]/.test(segment)) {
      return { ok: false, error: `The file name "${input}" must not contain any of these characters: < > : " | ? *` };
    }
    if (/[ .]$/.test(segment)) {
      return { ok: false, error: `The file name "${input}" must not end with a space or a dot.` };
    }
    // "CON" is a device, "CON.txt" is the same device with a name.
    const device = segment.split('.')[0].toLowerCase();
    if (RESERVED_DEVICE_NAMES.has(device)) {
      return { ok: false, error: `"${segment}" is a reserved device name and cannot be used.` };
    }
    cleaned.push(segment);
  }
  return { ok: true, segments: cleaned };
}

// Resolves a file name inside a root folder.
//
// Beside the name itself the way to the file is checked: a folder on the way
// must not be a link and the file itself must not be a link either - a write
// would follow the link and put the file outside of the folder.
//
// Returns { ok: true, path, segments } or { ok: false, error }.
function resolveSafeFilePath(root, input) {
  const sanitized = sanitizeRelativeFilePath(input);
  if (!sanitized.ok) return sanitized;

  const rootPath = path.resolve(root);
  const target = path.join(rootPath, ...sanitized.segments);
  if (!isPathInside(rootPath, target)) {
    return { ok: false, error: `The file name "${input}" must not leave the folder.` };
  }

  // Every folder on the way to the file has to be a real folder inside the
  // root. A folder that does not exist yet is created later - it cannot be a
  // link before it exists.
  let current = rootPath;
  for (const segment of sanitized.segments.slice(0, -1)) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      return { ok: false, error: `The folder "${current}" could not be checked: ${err.message}` };
    }
    if (stat.isSymbolicLink()) {
      return { ok: false, error: `The folder "${current}" is a link and cannot be used.` };
    }
    if (!stat.isDirectory()) {
      return { ok: false, error: `The folder "${current}" is not a folder.` };
    }
  }

  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) {
      return { ok: false, error: `The file "${target}" is a link and cannot be written.` };
    }
    if (stat.isDirectory()) {
      return { ok: false, error: `The file "${target}" is a folder.` };
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { ok: false, error: `The file "${target}" could not be checked: ${err.message}` };
    }
  }

  return { ok: true, path: target, segments: sanitized.segments };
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
  sanitizeRelativeFilePath,
  resolveSafeFilePath,
};
