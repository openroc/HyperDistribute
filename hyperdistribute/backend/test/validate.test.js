// backend/test/validate.test.js
//
// The checks of the values that the user gives: the name of a channel and
// its description.

const test = require('node:test');
const assert = require('node:assert');

const {
  validateChannelName,
  normalizeChannelDescription,
} = require('../src/lib/validate.js');

test('validateChannelName accepts an ordinary name', () => {
  assert.strictEqual(validateChannelName('my-channel'), null);
  assert.strictEqual(validateChannelName('My Channel 2026'), null);
});

test('validateChannelName refuses the names that would escape the folder', () => {
  assert.match(validateChannelName(''), /must not be empty/);
  assert.match(validateChannelName('   '), /must not be empty/);
  assert.match(validateChannelName('a/b'), /must not contain/);
  assert.match(validateChannelName('a\\b'), /must not contain/);
  assert.match(validateChannelName('a:b'), /must not contain/);
  assert.match(validateChannelName('..'), /must not be "\." or "\.\."/);
  assert.match(validateChannelName('.'), /must not be "\." or "\.\."/);
  // The name is trimmed - a space at the end does not make it invalid.
  assert.strictEqual(validateChannelName('name '), null);
  assert.match(validateChannelName('name.'), /must not end with a space/);
  assert.match(validateChannelName('CON'), /reserved device name/);
  assert.match(validateChannelName('x'.repeat(65)), /not be longer than 64/);
});

test('normalizeChannelDescription accepts an empty description', () => {
  assert.deepStrictEqual(normalizeChannelDescription(undefined), { ok: true, value: '' });
  assert.deepStrictEqual(normalizeChannelDescription(null), { ok: true, value: '' });
  assert.deepStrictEqual(normalizeChannelDescription('  hello  '), { ok: true, value: 'hello' });
});

test('normalizeChannelDescription refuses a value that is not a text', () => {
  const result = normalizeChannelDescription(42);
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /must be a string/);
});

test('normalizeChannelDescription caps the length', () => {
  const result = normalizeChannelDescription('x'.repeat(501));
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /not be longer than 500/);
});
