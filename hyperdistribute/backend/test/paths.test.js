// backend/test/paths.test.js
//
// The path safety of the channel folders.
//
// A peer must not be able to write outside of the folder of a channel -
// neither with "..", nor with an absolute path, nor with a link that points
// somewhere else.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  isPathInside,
  splitKeySegments,
  resolveKeyInside,
  resolveLinkInside,
  sanitizeRelativeFilePath,
  resolveSafeFilePath,
} = require('../src/lib/paths.js');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-paths-'));
// A link to a folder: Windows wants "junction" for that, POSIX wants "dir".
const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
test.after(() => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { }
});

test('isPathInside only accepts a path below the root', () => {
  const root = path.join(tmpRoot, 'root');
  assert.strictEqual(isPathInside(root, path.join(root, 'a', 'b')), true);
  assert.strictEqual(isPathInside(root, path.join(root, '..', 'other')), false);
  // A sibling with a common prefix is not inside.
  assert.strictEqual(isPathInside(root, path.join(root + '-other', 'x')), false);
  assert.strictEqual(isPathInside(root, root), false);
});

test('splitKeySegments removes "." and ".."', () => {
  assert.deepStrictEqual(splitKeySegments('a/b/c'), ['a', 'b', 'c']);
  assert.deepStrictEqual(splitKeySegments('a\\b'), ['a', 'b']);
  assert.deepStrictEqual(splitKeySegments('a/./b'), ['a', 'b']);
  assert.deepStrictEqual(splitKeySegments('a/b/../c'), ['a', 'c']);
  // A key that walks above the root is refused.
  assert.strictEqual(splitKeySegments('../a'), null);
  assert.strictEqual(splitKeySegments('a/../../b'), null);
});

test('resolveKeyInside stays inside the root', () => {
  const root = path.join(tmpRoot, 'keys');
  assert.strictEqual(
    resolveKeyInside(root, 'a/b.txt'),
    path.join(root, 'a', 'b.txt')
  );
  assert.strictEqual(resolveKeyInside(root, '../escape'), null);
  assert.strictEqual(resolveKeyInside(root, ''), null);
});

test('resolveLinkInside only accepts a link that stays in the root', () => {
  assert.strictEqual(resolveLinkInside('/root', '/a/b'), '/a/b');
  assert.strictEqual(resolveLinkInside('/root', '../a'), null);
  assert.strictEqual(resolveLinkInside('/root', 'C:\\Windows'), null);
  assert.strictEqual(resolveLinkInside('/root', ''), null);
});

test('sanitizeRelativeFilePath refuses the dangerous names', () => {
  assert.strictEqual(sanitizeRelativeFilePath('a/b.txt').ok, true);
  assert.strictEqual(sanitizeRelativeFilePath('..').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('a/../../b').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('/absolute').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('C:\\Windows\\x').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('a\0b').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('a<b').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('trailing ').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('trailing.').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('CON').ok, false);
  assert.strictEqual(sanitizeRelativeFilePath('con.txt').ok, false);
});

test('resolveSafeFilePath refuses a link on the way to the file', () => {
  const root = path.join(tmpRoot, 'safe');
  fs.mkdirSync(path.join(root, 'real'), { recursive: true });

  let linkCreated = false;
  try {
    fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), dirLinkType);
    linkCreated = true;
  } catch (_) {
    // Windows without the privilege for links - the check cannot be shown
    // here, the other cases still count.
  }

  const throughLink = resolveSafeFilePath(root, 'link/file.txt');
  if (linkCreated) {
    assert.strictEqual(throughLink.ok, false);
    assert.match(throughLink.error, /link/);
  }

  const plain = resolveSafeFilePath(root, 'real/file.txt');
  assert.strictEqual(plain.ok, true);
  assert.strictEqual(plain.path, path.join(root, 'real', 'file.txt'));

  // A folder in the place of the file is refused.
  assert.strictEqual(resolveSafeFilePath(root, 'real').ok, false);
});

test('resolveSafeFilePath refuses a file that is a link', () => {
  const root = path.join(tmpRoot, 'safe-link');
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(tmpRoot, 'outside.txt');
  fs.writeFileSync(target, 'x');

  let linkCreated = false;
  try {
    fs.symlinkSync(target, path.join(root, 'link.txt'), 'file');
    linkCreated = true;
  } catch (_) {
    // No privilege for links on this machine.
  }

  const result = resolveSafeFilePath(root, 'link.txt');
  if (linkCreated) {
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /link/);
  }
});
