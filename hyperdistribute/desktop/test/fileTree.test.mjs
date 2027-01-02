// desktop/test/fileTree.test.mjs
//
// The tree of the files of a channel.
//
// The listings that the backend sends are flat - an entry of a sub folder is
// named "sub/photo.png". The tree has to show every folder exactly once and
// it must not point above the root of the channel.

import test from 'node:test';
import assert from 'node:assert';

// The file under test is a TypeScript file - Node reads it with the type
// stripping of the runtime.
const moduleUrl = new URL('../src/renderer/lib/fileTree.ts', import.meta.url);
const { buildFileTree, filterTreeEntries, countTree, resolveOwnership } = await import(moduleUrl.href);

test('a file of a sub folder keeps its folder', () => {
  const tree = buildFileTree([{ name: 'sub/photo.png', size: 10 }]);
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].name, 'sub');
  assert.strictEqual(tree[0].isDir, true);
  assert.strictEqual(tree[0].children.length, 1);
  assert.strictEqual(tree[0].children[0].name, 'photo.png');
  assert.strictEqual(tree[0].children[0].size, 10);
});

test('a folder that is mentioned twice appears once', () => {
  const tree = buildFileTree([
    { name: 'sub/', isDir: true },
    { name: 'sub/photo.png', size: 10 },
    { name: 'sub/other.png', size: 20 },
  ]);
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].children.length, 2);
  assert.strictEqual(tree[0].fileCount, 2);
});

test('a folder wins over a file with the same name', () => {
  // The listing is broken in that case - the tree must not lose the
  // entries below the folder.
  const tree = buildFileTree([
    { name: 'sub', size: 99 },
    { name: 'sub/photo.png', size: 10 },
  ]);
  assert.strictEqual(tree.length, 1);
  assert.strictEqual(tree[0].isDir, true);
  assert.strictEqual(tree[0].size, null);
  assert.strictEqual(tree[0].children.length, 1);
});

test('a file that was known as a folder stays a folder', () => {
  const tree = buildFileTree([
    { name: 'sub/photo.png', size: 10 },
    { name: 'sub', size: 99 },
  ]);
  assert.strictEqual(tree[0].isDir, true);
  assert.strictEqual(tree[0].children.length, 1);
});

test('nothing can point above the root of the channel', () => {
  const tree = buildFileTree([
    { name: '../escape.txt' },
    { name: 'a/../../b.txt' },
    { name: './ok.txt' },
  ]);
  // The ".." is dropped - the entry stays inside the root of the channel
  // instead of pointing above it.
  const paths = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      paths.push(node.path);
      walk(node.children);
    }
  };
  walk(tree);
  for (const value of paths) {
    assert.ok(!value.split('/').includes('..'), `${value} points above the root`);
  }
  assert.ok(paths.includes('escape.txt'));
  assert.ok(paths.includes('a/b.txt'));
  assert.ok(paths.includes('ok.txt'));
});

test('the folders come before the files', () => {
  const tree = buildFileTree([
    { name: 'b.txt' },
    { name: 'a' },
    { name: 'c.txt' },
  ]);
  assert.deepStrictEqual(tree.map((node) => node.name), ['a', 'b.txt', 'c.txt']);
});

test('the flag of the shared content belongs to the folder', () => {
  const tree = buildFileTree([
    { name: 'sub/', isDir: true, shared: true },
    { name: 'sub/photo.png', shared: true },
  ]);
  assert.strictEqual(tree[0].shared, true);
  assert.strictEqual(tree[0].ownership, 'shared');
});

test('a local file wins over a shared one', () => {
  const tree = buildFileTree([
    { name: 'sub/photo.png', shared: false },
  ]);
  assert.strictEqual(tree[0].ownership, 'local');
});

test('the filter keeps the folders of a matching file', () => {
  const entries = [
    { name: 'sub/photo.png' },
    { name: 'other.png' },
  ];
  const filtered = filterTreeEntries(entries, 'photo');
  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].name, 'sub/photo.png');
  // An empty filter keeps everything.
  assert.strictEqual(filterTreeEntries(entries, '').length, 2);
});

test('the counts of the tree add up', () => {
  const tree = buildFileTree([
    { name: 'a.txt', size: 10 },
    { name: 'sub/b.txt', size: 20 },
    { name: 'sub/deep/c.txt', size: 30 },
  ]);
  const counts = countTree(tree);
  assert.strictEqual(counts.fileCount, 3);
  assert.strictEqual(counts.dirCount, 2);
  assert.strictEqual(counts.totalSize, 60);
});

test('the ownership of a node that was not built here is calculated', () => {
  const node = {
    name: 'x', path: 'x', isDir: true, size: null, fileCount: 1, dirCount: 0, totalSize: 0,
    children: [{ name: 'y', path: 'x/y', isDir: false, size: 1, fileCount: 1, dirCount: 0, totalSize: 1, children: [] }],
  };
  assert.strictEqual(resolveOwnership(node), 'unknown');
});
