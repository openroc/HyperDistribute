// backend/test/format.test.js
//
// The formatting of the channels - the numbers, the table and the report of
// a channel. Everything in here is pure, so the text can be checked without
// a screen and without a channel.

const test = require('node:test');
const assert = require('node:assert');

const {
  EMPTY_VALUE,
  sanitizeForTable,
  fitTableLayout,
  formatSize,
  formatBytes,
  formatUptime,
  formatVersion,
  formatPeers,
  formatDiscovered,
  formatDiscovery,
  truncateText,
  summarizeChannels,
  formatSummary,
  buildChannelRow,
  buildChannelRows,
  formatFileEntry,
  formatChannelInfo,
  formatRuntimeInfo,
} = require('../src/lib/format.js');

test('sanitizeForTable removes the braces of the style tags', () => {
  assert.strictEqual(sanitizeForTable('a{b}c'), 'a·b·c');
  assert.strictEqual(sanitizeForTable(null), '');
});

test('fitTableLayout keeps the table inside the width of the terminal', () => {
  const narrow = fitTableLayout(40);
  const total = narrow.widths.reduce((sum, value) => sum + value, 0)
    + narrow.spacing * narrow.widths.length;
  assert.ok(total <= 40, `the table is ${total} wide`);

  const wide = fitTableLayout(200);
  assert.ok(wide.widths.reduce((sum, value) => sum + value, 0) > 40);
  // Every column keeps at least its minimum width.
  for (const value of wide.widths) assert.ok(value >= 1);
});

test('formatSize shows the size in MB', () => {
  assert.strictEqual(formatSize(0), '0 MB');
  assert.strictEqual(formatSize(1024 * 1024), '1.00 MB');
  assert.strictEqual(formatSize(undefined), '0 MB');
});

test('formatBytes shows the size of a single file', () => {
  assert.strictEqual(formatBytes(512), '512 B');
  assert.strictEqual(formatBytes(2048), '2.0 KB');
  assert.strictEqual(formatBytes(5 * 1024 * 1024), '5.00 MB');
  assert.strictEqual(formatBytes(null), '');
  assert.strictEqual(formatBytes(-1), '');
});

test('formatUptime shows the time the channel ran', () => {
  assert.strictEqual(formatUptime(0), EMPTY_VALUE);
  assert.strictEqual(formatUptime(30), '30 min');
  assert.strictEqual(formatUptime(90), '1 h 30 min');
  assert.strictEqual(formatUptime(60 * 30), '1 d 6 h');
});

test('the values of a channel that is not running are empty', () => {
  const stopped = { status: 'stopped', version: 3, peers: 2 };
  assert.strictEqual(formatVersion(stopped), EMPTY_VALUE);
  assert.strictEqual(formatPeers(stopped), EMPTY_VALUE);
  assert.strictEqual(formatDiscovered({ running: false, peersDiscovered: 4 }), EMPTY_VALUE);
  assert.strictEqual(formatDiscovery({ running: false }), EMPTY_VALUE);

  const running = { status: 'running', version: 3, peers: 2 };
  assert.strictEqual(formatVersion(running), '3');
  assert.strictEqual(formatPeers(running), '2');
  assert.strictEqual(formatDiscovered({ running: true, peersDiscovered: 4 }), '4');
  assert.strictEqual(formatDiscovery({ running: true, discovery: 'running' }), 'running');
});

test('truncateText cuts the text to the width of the column', () => {
  assert.strictEqual(truncateText('abcdef', 3), 'ab…');
  assert.strictEqual(truncateText('abc', 10), 'abc');
  assert.strictEqual(truncateText(null, 10), '');
});

test('summarizeChannels counts the channels of the summary bar', () => {
  const summary = summarizeChannels([
    { role: 'writer', status: 'running' },
    { role: 'reader', status: 'running' },
    { role: 'reader', status: 'stopped' },
    null,
  ]);
  assert.deepStrictEqual(summary, { channels: 3, running: 2, writers: 1, readers: 2 });
  assert.match(formatSummary([]), /Channels: 0/);
});

test('buildChannelRow fills every column of the table', () => {
  const row = buildChannelRow({
    name: 'my-channel', role: 'writer', status: 'running',
    size: 1024 * 1024, version: 2, peers: 1, time: 5, description: 'hello',
  });
  assert.strictEqual(row.length, 8);
  assert.strictEqual(row[0], 'my-channel');
  assert.strictEqual(row[1], 'writer');
  assert.strictEqual(row[7], 'hello');
});

test('buildChannelRows groups the channels by role', () => {
  const rows = buildChannelRows([
    { name: 'r', role: 'reader', status: 'running' },
    { name: 'w', role: 'writer', status: 'running' },
  ]);
  const heads = rows.filter((row) => /^\w+ \(\d+\)$/.test(row[0])).map((row) => row[0]);
  // The writers come first, every group starts with its head.
  assert.deepStrictEqual(heads, ['Writers (1)', 'Readers (1)']);
});

test('formatFileEntry marks the entries of the shared content', () => {
  assert.strictEqual(formatFileEntry({ name: 'a.txt', size: 10, shared: true }, true), '  a.txt (10 B) [shared]');
  assert.strictEqual(formatFileEntry({ name: 'a.txt', size: 10, shared: false }, true), '  a.txt (10 B) [local only]');
  // Without the flag there is no mark - the channel is stopped.
  assert.strictEqual(formatFileEntry({ name: 'a.txt', size: 10 }, true), '  a.txt (10 B)');
  assert.strictEqual(formatFileEntry({ name: 'a.txt', size: 10 }, false), '  a.txt (10 B)');
  // A folder has no size.
  assert.strictEqual(formatFileEntry({ name: 'sub', isDir: true }, true), '  sub');
});

// The regression of the review: the drive listing was cut off without the
// real number of the entries.
test('formatChannelInfo shows the real number of the entries of the drive', () => {
  const lines = formatChannelInfo({
    name: 'my-channel', id: 'abc', role: 'writer', status: 'running',
    files: [], fileCount: 0, driveFiles: [{ name: 'a.txt', size: 1 }],
    driveFileCount: 120, driveDirCount: 5, driveFileCountTruncated: true,
  });
  const truncation = lines.find((line) => line.includes('only the first'));
  assert.ok(truncation, 'the truncation is reported');
  assert.match(truncation, /only the first 1 of 125 entries are shown/);
});

test('formatChannelInfo reports the drive that cannot be read', () => {
  const lines = formatChannelInfo({ name: 'c', id: 'abc', role: 'writer', status: 'stopped' });
  assert.ok(lines.some((line) => line.includes('drive not available')));
});

test('formatRuntimeInfo shows the version of the application', () => {
  const lines = formatRuntimeInfo({
    version: '1.0.4', license: 'Apache-2.0', author: 'openroc',
    description: 'x', node: 'v24.0.0', platform: 'win32', arch: 'x64',
  });
  assert.ok(lines.some((line) => line.includes('version: 1.0.4')));
  // An application without a manifest must not show a wrong version.
  const empty = formatRuntimeInfo({});
  assert.ok(empty.some((line) => line.includes('version: ' + EMPTY_VALUE)));
});
