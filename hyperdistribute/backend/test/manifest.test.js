// backend/test/manifest.test.js
//
// The manifest of the backend.
//
// The version that the TUI and the About page show comes from it - when it
// cannot be read the reason has to be visible, otherwise the application
// just shows an empty version.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  pickManifest,
  readBackendManifest,
  resetBackendManifestCache,
  backendManifestCandidates,
} = require('../src/lib/manifest.js');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-manifest-'));
test.after(() => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { }
});

test('pickManifest takes the first candidate that can be read', () => {
  const good = path.join(tmpRoot, 'good.json');
  fs.writeFileSync(good, JSON.stringify({ name: 'x', version: '1.2.3' }), 'utf8');

  const errors = [];
  const result = pickManifest([path.join(tmpRoot, 'missing.json'), good], (file, err) => {
    errors.push(file);
  });
  assert.strictEqual(result.manifest.version, '1.2.3');
  assert.strictEqual(result.path, good);
  assert.strictEqual(errors.length, 1);
});

test('pickManifest skips a file that is not a manifest', () => {
  const broken = path.join(tmpRoot, 'broken.json');
  fs.writeFileSync(broken, '{ not json', 'utf8');
  const good = path.join(tmpRoot, 'good2.json');
  fs.writeFileSync(good, JSON.stringify({ version: '2.0.0' }), 'utf8');

  const result = pickManifest([broken, good], () => { });
  assert.strictEqual(result.manifest.version, '2.0.0');
});

test('pickManifest reports every candidate when none of them works', () => {
  const errors = [];
  const result = pickManifest([path.join(tmpRoot, 'a.json'), path.join(tmpRoot, 'b.json')], (file, err) => {
    errors.push(file);
  });
  assert.deepStrictEqual(result.manifest, {});
  assert.strictEqual(result.path, null);
  assert.strictEqual(errors.length, 2);
});

test('the candidates cover the backend and the desktop layout', () => {
  const candidates = backendManifestCandidates(path.join(tmpRoot, 'backend', 'src', 'lib'));
  assert.ok(candidates.some((file) => file.endsWith(path.join('backend', 'package.json'))));
  assert.ok(candidates.some((file) => file.endsWith(path.join('desktop', 'package.json'))));
});

test('readBackendManifest reads the manifest of this backend', () => {
  resetBackendManifestCache();
  const manifest = readBackendManifest({ force: true });
  assert.strictEqual(manifest.name, 'hyperdistribute-backend');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});

test('readBackendManifest warns when no manifest can be read', () => {
  resetBackendManifestCache();
  const warnings = [];
  const original = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const manifest = readBackendManifest({
      force: true,
      dir: path.join(tmpRoot, 'nowhere', 'src', 'lib'),
    });
    assert.deepStrictEqual(manifest, {});
  } finally {
    console.warn = original;
  }
  assert.ok(warnings.length > 0, 'the reason is reported');
  assert.match(warnings.join('\n'), /could not be found/);
});
