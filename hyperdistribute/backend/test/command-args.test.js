// backend/test/command-args.test.js
//
// The parsing of the commands of the TUI.
//
// These are the functions that decide what the user meant - a name that
// starts with "--" is a name and not an option, a description with spaces
// stays one description.

const test = require('node:test');
const assert = require('node:assert');

const {
  splitCommand,
  parseCommandArgs,
  splitNameFolderDescription,
  parseSetNameArgs,
} = require('../src/lib/command-args.js');

test('splitCommand splits on spaces and tabs', () => {
  assert.deepStrictEqual(splitCommand('create my channel'), ['create', 'my', 'channel']);
  assert.deepStrictEqual(splitCommand('  create   my  '), ['create', 'my']);
  assert.deepStrictEqual(splitCommand(''), []);
  assert.deepStrictEqual(splitCommand(null), []);
});

test('splitCommand keeps the spaces of a quoted part', () => {
  assert.deepStrictEqual(
    splitCommand('create "My Channel" --folder "C:\\My Data"'),
    ['create', 'My Channel', '--folder', 'C:\\My Data']
  );
});

test('parseCommandArgs reads the named options', () => {
  const { options, positional } = parseCommandArgs([
    'My Channel', '--folder', 'C:\\Data', '--desc', 'the weekly report',
  ]);
  assert.deepStrictEqual(positional, ['My Channel']);
  assert.strictEqual(options.folder, 'C:\\Data');
  assert.strictEqual(options.description, 'the weekly report');
});

test('parseCommandArgs understands the form --name=value', () => {
  const { options } = parseCommandArgs(['--desc=hello world']);
  assert.strictEqual(options.description, 'hello world');
});

test('parseCommandArgs does not swallow the next option as a value', () => {
  const { options, positional } = parseCommandArgs(['--desc', '--folder', 'C:\\Data']);
  assert.strictEqual(options.description, '');
  assert.strictEqual(options.folder, 'C:\\Data');
  assert.deepStrictEqual(positional, []);
});

test('parseCommandArgs keeps an unknown option as a flag', () => {
  const { options, positional } = parseCommandArgs(['--yes', 'abc']);
  assert.strictEqual(options.yes, true);
  assert.deepStrictEqual(positional, ['abc']);
});

test('parseCommandArgs copes with a list that is not an array', () => {
  assert.deepStrictEqual(parseCommandArgs(undefined), { options: {}, positional: [] });
});

test('splitNameFolderDescription takes one word as the folder', () => {
  const { folder, description } = splitNameFolderDescription(['my-channel', 'C:\\Data'], {});
  assert.strictEqual(folder, 'C:\\Data');
  assert.strictEqual(description, '');
});

test('splitNameFolderDescription takes more words as the description', () => {
  const { folder, description } = splitNameFolderDescription(
    ['my-channel', 'C:\\Data', 'the', 'weekly', 'report'],
    {}
  );
  assert.strictEqual(folder, undefined);
  assert.strictEqual(description, 'C:\\Data the weekly report');
});

test('splitNameFolderDescription prefers the named folder', () => {
  const { folder, description } = splitNameFolderDescription(
    ['my-channel', 'a', 'b'],
    { folder: 'C:\\Data' }
  );
  assert.strictEqual(folder, 'C:\\Data');
  assert.strictEqual(description, 'a b');
});

// The regression of the review: a name that starts with "--" was cut down
// to the part behind the dashes.
test('parseSetNameArgs keeps a name that starts with --', () => {
  const result = parseSetNameArgs(['set-name', 'abc123', '--dashed', 'name']);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.id, 'abc123');
  assert.strictEqual(result.name, '--dashed name');
});

test('parseSetNameArgs keeps a name with spaces', () => {
  const result = parseSetNameArgs(['set-name', 'abc123', 'My', 'Channel']);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.name, 'My Channel');
});

test('parseSetNameArgs drops the end marker of the options', () => {
  const result = parseSetNameArgs(['set-name', 'abc123', '--', '--dashed', 'name']);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.name, '--dashed name');
});

test('parseSetNameArgs reports a missing id or name', () => {
  assert.strictEqual(parseSetNameArgs(['set-name']).ok, false);
  assert.strictEqual(parseSetNameArgs(['set-name', 'abc123']).ok, false);
  assert.strictEqual(parseSetNameArgs(['set-name', 'abc123', '  ']).ok, false);
  assert.match(parseSetNameArgs(['set-name']).error, /Usage: set-name/);
});
