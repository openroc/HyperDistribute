// desktop/test/ipc-validation.test.mjs
//
// The checks of the payloads that come over the IPC bridge.
//
// The file under test is the one the main process uses - ipc-validation.mjs
// is loaded directly, so a change of the rules cannot slip past the tests.

import test from 'node:test';
import assert from 'node:assert';

const moduleUrl = new URL('../src/electron/main/ipc-validation.mjs', import.meta.url);
const {
  MAX_FILE_CONTENT_BYTES,
  MAX_CHANNEL_DESCRIPTION_LENGTH,
  CLEAR_TYPES,
  isValidFileContent,
  validateChannelDescription,
  validateChannelVersion,
  validateClearType,
  validateChannelPayload,
} = await import(moduleUrl.href);

test('a file payload may be a text or a binary', () => {
  assert.strictEqual(isValidFileContent('hello'), true);
  assert.strictEqual(isValidFileContent(Buffer.from('hello')), true);
  assert.strictEqual(isValidFileContent(new Uint8Array([1, 2, 3])), true);
  // An object would be written as the literal string "{}".
  assert.strictEqual(isValidFileContent({ a: 1 }), false);
  assert.strictEqual(isValidFileContent(42), false);
  assert.strictEqual(isValidFileContent(null), false);
});

test('a file payload is capped', () => {
  assert.strictEqual(isValidFileContent('x'.repeat(MAX_FILE_CONTENT_BYTES)), true);
  assert.strictEqual(isValidFileContent('x'.repeat(MAX_FILE_CONTENT_BYTES + 1)), false);
  assert.strictEqual(
    isValidFileContent(Buffer.alloc(MAX_FILE_CONTENT_BYTES + 1)),
    false
  );
});

test('the description is optional but has to be a text', () => {
  assert.strictEqual(validateChannelDescription(undefined), null);
  assert.strictEqual(validateChannelDescription(null), null);
  assert.strictEqual(validateChannelDescription(''), null);
  assert.strictEqual(validateChannelDescription('hello'), null);
  assert.match(validateChannelDescription(42), /must be a string/);
  assert.match(
    validateChannelDescription('x'.repeat(MAX_CHANNEL_DESCRIPTION_LENGTH + 1)),
    /must not be longer/
  );
});

test('the version is a whole number of at least one', () => {
  assert.strictEqual(validateChannelVersion(1), null);
  assert.strictEqual(validateChannelVersion(42), null);
  assert.match(validateChannelVersion(0), /at least 1/);
  assert.match(validateChannelVersion(-1), /at least 1/);
  assert.match(validateChannelVersion(1.5), /whole number/);
  assert.match(validateChannelVersion('2'), /whole number/);
});

test('only the known clear types are allowed', () => {
  for (const type of CLEAR_TYPES) {
    assert.strictEqual(validateClearType(type), null);
  }
  assert.match(validateClearType('everything'), /must be one of/);
  assert.match(validateClearType(''), /must be one of/);
  assert.match(validateClearType(undefined), /must be one of/);
});

test('the required fields of a payload have to be there', () => {
  assert.strictEqual(validateChannelPayload({ name: 'x' }, ['name']), null);
  assert.match(validateChannelPayload(null, ['name']), /Invalid payload/);
  assert.match(validateChannelPayload({}, ['name']), /Missing required field: name/);
  assert.match(validateChannelPayload({ name: '' }, ['name']), /Missing required field: name/);
  // A very long field is refused as well.
  assert.match(
    validateChannelPayload({ name: 'x'.repeat(10001) }, ['name']),
    /exceeds maximum length/
  );
});
