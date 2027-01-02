// backend/src/lib/manifest.js
//
// The manifest (package.json) of the backend.
//
// The manifest holds the version and the metadata that the TUI shows in its
// "about" command and that the About page of the desktop application shows.
// It sits next to the "src" folder of the backend - in the desktop
// application it is the copy in "vendor/backend".
//
// An earlier version of the code swallowed every error here and returned an
// empty object: a missing or broken manifest then showed an empty version
// without any hint why. The reader now walks through the places the
// manifest can be and says what went wrong when none of them works.

const fs = require('fs');
const { join } = require('path');

let cachedManifest = null;

// The places where the manifest of the backend can be.
//
// The first one is the normal case: the manifest of the package that holds
// this file. The others are the fallbacks for the layouts in which the
// backend is copied somewhere else - in the packaged application it lives in
// "vendor/backend" and the manifest of the desktop application is the one
// that carries the version of the release.
function backendManifestCandidates(dir) {
  return [
    join(dir, '..', '..', 'package.json'),
    join(dir, '..', '..', '..', 'package.json'),
    join(dir, '..', '..', '..', 'desktop', 'package.json'),
    join(dir, '..', '..', '..', '..', 'package.json'),
  ];
}

// Reads the first manifest that can be read.
//
// Returns { manifest, path, tried }. The manifest is an empty object when
// none of the candidates could be read - the caller decides what to do with
// it, the reason is reported by the callback.
function pickManifest(candidates, onError) {
  const report = typeof onError === 'function' ? onError : () => { };
  const tried = [];
  for (const candidate of candidates) {
    tried.push(candidate);
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        report(candidate, new Error('the manifest is not an object'));
        continue;
      }
      return { manifest: parsed, path: candidate, tried };
    } catch (err) {
      report(candidate, err);
    }
  }
  return { manifest: {}, path: null, tried };
}

// The manifest of the backend. It is read once and then kept: the file does
// not change while the application runs.
function readBackendManifest(options) {
  const opts = options || {};
  if (cachedManifest && !opts.force) return cachedManifest;

  const dir = opts.dir || __dirname;
  const candidates = opts.candidates || backendManifestCandidates(dir);
  const { manifest, path, tried } = pickManifest(candidates, (candidate, err) => {
    console.warn(`The manifest ${candidate} could not be read: ${err.message}`);
  });

  if (!path) {
    // Nothing worked - the version stays empty, but the user can see why.
    console.warn(`The manifest of the backend could not be found (tried: ${tried.join(', ')}) - the version will be empty.`);
    if (!opts.keepCache) cachedManifest = manifest;
    return manifest;
  }

  if (!opts.keepCache) cachedManifest = manifest;
  return manifest;
}

// Forgets the manifest that was read - the tests need it.
function resetBackendManifestCache() {
  cachedManifest = null;
}

module.exports = {
  backendManifestCandidates,
  pickManifest,
  readBackendManifest,
  resetBackendManifestCache,
};
